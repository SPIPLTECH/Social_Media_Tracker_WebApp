import { Types } from "mongoose";
import { ALC } from "@/models/ALC";
import { SocialPost } from "@/models/SocialPost";
import { SyncRun } from "@/models/SyncRun";
import { istDay } from "@/lib/dates";
import { campaignPostFilter, isCampaignPost } from "@/lib/campaign";
import { fetchBusinessDiscovery, getMetaConfig, usagePercent, type AppUsage, type MetaConfig } from "@/lib/meta";

export interface SyncOptions {
  trigger: "CRON" | "MANUAL";
  triggeredBy?: string | null;
  /** Restrict to these ALCs (e.g. a district admin's scope). */
  scope?: Record<string, unknown>;
  /** Max distinct Instagram accounts to query in this run. */
  maxAccounts?: number;
  /** Accounts checked more recently than this are skipped. */
  minIntervalMinutes?: number;
  /** Stop starting new requests after this long (keeps serverless runs inside their time limit). */
  timeBudgetMs?: number;
  concurrency?: number;
  /** Pause after each request per worker (ms). */
  pauseMs?: number;
  /** Stop when Meta reports app usage above this percentage. */
  usageCeiling?: number;
  config?: MetaConfig | null;
  fetchImpl?: typeof fetch;
}

const NOT_TRACKABLE_MESSAGE = "Not an Instagram Business/Creator account, or the username does not exist";

export async function runInstagramSync(opts: SyncOptions) {
  const cfg = opts.config === undefined ? getMetaConfig() : opts.config;
  const startedAt = new Date();
  if (!cfg) {
    const run = await SyncRun.create({ trigger: opts.trigger, triggeredBy: opts.triggeredBy ?? null, status: "NOT_CONFIGURED", startedAt, finishedAt: startedAt, error: "META_ACCESS_TOKEN / META_IG_BUSINESS_ACCOUNT_ID are not set" });
    return run.toObject();
  }

  const scope = opts.scope ?? {};
  const maxAccounts = opts.maxAccounts ?? 120;
  const timeBudgetMs = opts.timeBudgetMs ?? 45_000;
  // Gentle pacing: a new app making bursts of automated calls is what Meta's integrity checks flag.
  const concurrency = opts.concurrency ?? 2;
  const pauseMs = opts.pauseMs ?? (process.env.NODE_ENV === "test" ? 0 : 1500);
  const usageCeiling = opts.usageCeiling ?? 85;
  // Adaptive schedule: accounts that have not posted today are re-checked every INSTAGRAM_PENDING_RECHECK_MINUTES
  // (45) so a new post shows up quickly; accounts that already posted only every INSTAGRAM_RECHECK_MINUTES (120)
  // to refresh counts. An explicit minIntervalMinutes (manual/forced runs, tests) applies to every account.
  const recheckMinutes = opts.minIntervalMinutes ?? (Number(process.env.INSTAGRAM_RECHECK_MINUTES) || 120);
  const pendingMinutes = opts.minIntervalMinutes ?? Math.min(recheckMinutes, Number(process.env.INSTAGRAM_PENDING_RECHECK_MINUTES) || 45);
  const cutoff = new Date(Date.now() - recheckMinutes * 60_000);
  const pendingCutoff = new Date(Date.now() - pendingMinutes * 60_000);
  const postedToday = await SocialPost.distinct("alcId", { platform: "INSTAGRAM", publishedDate: istDay(), ...campaignPostFilter() });
  // Personal (non-professional) accounts cannot be read by Meta; re-checking them once a day is enough
  // (a forced run, interval 0, re-checks everything).
  const personalCutoff = new Date(Date.now() - (recheckMinutes > 0 ? 20 * 3600_000 : 0));

  // ALCs without a usable Instagram handle cannot be tracked automatically.
  await ALC.updateMany(
    { ...scope, isActive: true, $or: [{ "instagram.handle": null }, { "instagram.handle": { $exists: false } }], "instagramSync.status": { $ne: "NO_HANDLE" } },
    { $set: { "instagramSync.status": "NO_HANDLE", "instagramSync.error": "No valid Instagram username on record", "instagramSync.lastCheckedAt": startedAt } },
  );

  const due = await ALC.find(
    {
      ...scope,
      isActive: true,
      "instagram.handle": { $type: "string" },
      $or: [
        { "instagramSync.lastCheckedAt": null },
        { "instagramSync.lastCheckedAt": { $exists: false } },
        { "instagramSync.lastCheckedAt": { $lt: cutoff } },
        { "instagramSync.lastCheckedAt": { $lt: pendingCutoff }, _id: { $nin: postedToday } },
      ],
      $nor: [{ "instagramSync.status": "NOT_PROFESSIONAL", "instagramSync.lastCheckedAt": { $gt: personalCutoff } }],
    },
    { "instagram.handle": 1, "instagramSync.lastCheckedAt": 1 },
  )
    .sort({ "instagramSync.lastCheckedAt": 1, _id: 1 })
    .lean();

  // One API call per Instagram account, even if several ALCs registered the same account.
  const byHandle = new Map<string, Types.ObjectId[]>();
  for (const a of due) {
    const h = a.instagram!.handle!.toLowerCase();
    byHandle.set(h, [...(byHandle.get(h) ?? []), a._id]);
  }
  const queue = [...byHandle.entries()].slice(0, maxAccounts);

  const run = await SyncRun.create({ trigger: opts.trigger, triggeredBy: opts.triggeredBy ?? null, status: "RUNNING", startedAt });
  const stats = { accountsChecked: 0, accountsOk: 0, accountsNotTrackable: 0, accountsFailed: 0, newPosts: 0 };
  const failures: { handle: string; message: string }[] = [];
  // Assigned inside worker closures, so widen explicitly to stop TS narrowing it to null.
  let stopReason = null as string | null;
  let lastUsage: AppUsage | null = null;
  let next = 0;

  async function processAccount(handle: string, alcIds: Types.ObjectId[]) {
    const result = await fetchBusinessDiscovery(cfg!, handle, { fetchImpl: opts.fetchImpl });
    if (result.usage) lastUsage = result.usage;
    const now = new Date();
    stats.accountsChecked++;

    if (result.ok) {
      const ops = alcIds.flatMap((alcId) =>
        result.account.media
          .filter((m) => m.id && m.timestamp)
          .map((m) => {
            const publishedAt = new Date(m.timestamp);
            return {
              updateOne: {
                filter: { platform: "INSTAGRAM" as const, alcId, externalId: m.id },
                update: {
                  $set: {
                    accountHandle: result.account.username,
                    permalink: m.permalink ?? null,
                    publishedAt,
                    publishedDate: istDay(publishedAt),
                    mediaType: m.media_type ?? null,
                    productType: m.media_product_type ?? null,
                    caption: m.caption ? m.caption.slice(0, 2200) : null,
                    campaign: isCampaignPost(m.caption),
                    likeCount: typeof m.like_count === "number" ? m.like_count : null,
                    commentsCount: typeof m.comments_count === "number" ? m.comments_count : null,
                    viewCount: typeof m.view_count === "number" ? m.view_count : null,
                    source: "META_API",
                    lastSeenAt: now,
                  },
                  $setOnInsert: { firstSeenAt: now },
                },
                upsert: true,
              },
            };
          }),
      );
      if (ops.length) {
        // Await first: `stats.newPosts += await …` would read the counter before the await and lose concurrent updates.
        const written = await SocialPost.bulkWrite(ops, { ordered: false });
        stats.newPosts += written.upsertedCount;
      }
      await ALC.updateMany(
        { _id: { $in: alcIds } },
        {
          $set: {
            "instagramSync.status": "OK",
            "instagramSync.lastCheckedAt": now,
            "instagramSync.lastSuccessAt": now,
            "instagramSync.error": null,
            "instagramSync.accountName": result.account.name ?? null,
            "instagramSync.followersCount": result.account.followers_count ?? null,
            "instagramSync.mediaCount": result.account.media_count ?? null,
          },
        },
      );
      stats.accountsOk++;
      return;
    }

    if (result.kind === "RATE_LIMIT" || result.kind === "AUTH") {
      // Don't mark the account as checked; it will be retried on the next run.
      stats.accountsChecked--;
      stopReason ??= result.kind === "RATE_LIMIT" ? `Meta rate limit reached: ${result.message}` : `Meta access token problem: ${result.message}`;
      return;
    }
    const status = result.kind === "NOT_PROFESSIONAL" ? "NOT_PROFESSIONAL" : "ERROR";
    await ALC.updateMany(
      { _id: { $in: alcIds } },
      { $set: { "instagramSync.status": status, "instagramSync.lastCheckedAt": now, "instagramSync.error": status === "NOT_PROFESSIONAL" ? NOT_TRACKABLE_MESSAGE : result.message.slice(0, 300) } },
    );
    if (status === "NOT_PROFESSIONAL") stats.accountsNotTrackable++;
    else {
      stats.accountsFailed++;
      if (failures.length < 20) failures.push({ handle, message: result.message.slice(0, 300) });
    }
  }

  async function worker() {
    while (next < queue.length && !stopReason) {
      if (Date.now() - startedAt.getTime() > timeBudgetMs) {
        stopReason ??= "Time budget reached; the next run continues";
        return;
      }
      if (usagePercent(lastUsage) >= usageCeiling) {
        stopReason ??= `Meta app usage at ${usagePercent(lastUsage)}%; pausing until the next run`;
        return;
      }
      const [handle, ids] = queue[next++];
      try {
        await processAccount(handle, ids);
        if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
      } catch (err) {
        stats.accountsFailed++;
        if (failures.length < 20) failures.push({ handle, message: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  let fatal: string | null = null;
  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  } catch (err) {
    fatal = err instanceof Error ? err.message : String(err);
  }

  const remaining = Math.max(0, byHandle.size - stats.accountsChecked);
  const finished = await SyncRun.findByIdAndUpdate(
    run._id,
    {
      $set: {
        ...stats,
        status: fatal ? "FAILED" : stopReason && !stopReason.startsWith("Time budget") ? "STOPPED" : "COMPLETED",
        stopReason,
        error: fatal,
        failures,
        remaining,
        appUsage: lastUsage,
        finishedAt: new Date(),
      },
    },
    { returnDocument: "after" },
  ).lean();
  return finished!;
}

/** Overview for the UI: configuration state, last runs and per-status ALC counts. */
export async function instagramSyncOverview(scope: Record<string, unknown>) {
  const [lastRun, lastSuccessRun, statusCounts] = await Promise.all([
    SyncRun.findOne({ status: { $ne: "NOT_CONFIGURED" } }).sort({ startedAt: -1 }).lean(),
    SyncRun.findOne({ status: { $in: ["COMPLETED", "STOPPED"] }, accountsOk: { $gt: 0 } }).sort({ startedAt: -1 }).lean(),
    ALC.aggregate<{ _id: string | null; n: number }>([{ $match: { ...scope, isActive: true } }, { $group: { _id: "$instagramSync.status", n: { $sum: 1 } } }]),
  ]);
  return {
    configured: !!getMetaConfig(),
    lastRun: lastRun ? { ...lastRun, _id: String(lastRun._id) } : null,
    lastSuccessfulRunAt: lastSuccessRun?.finishedAt ?? null,
    statusCounts: Object.fromEntries(statusCounts.map((s) => [s._id ?? "PENDING", s.n])),
  };
}
