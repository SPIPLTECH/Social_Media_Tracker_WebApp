import { Types } from "mongoose";
import { ALC } from "@/models/ALC";
import { SocialPost } from "@/models/SocialPost";
import { PublicSyncRun } from "@/models/PublicSyncRun";
import { ManualCheck } from "@/models/ManualCheck";
import { addDays, istDay } from "@/lib/dates";
import { campaignPostFilter, isCampaignPost } from "@/lib/campaign";
import { getApifyConfig, getDatasetItems, getRun, RUN_FINISHED, startActorRun, type ApifyConfig } from "@/lib/apify";
import type { Platform } from "@/lib/social-links";

/* ───────────────────────── Normalising provider output ─────────────────────────
 * Field names differ slightly between Apify actors and versions, so parsing is tolerant. */

export interface PublicPost {
  key: string | null; // which requested profile this belongs to
  externalId: string;
  permalink: string | null;
  publishedAt: Date;
  mediaType: string | null;
  productType: string | null;
  caption: string | null;
  likeCount: number | null;
  commentsCount: number | null;
  viewCount: number | null;
  accountHandle: string;
}

type Item = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null);

function toDate(v: unknown): Date | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return new Date(v < 1e12 ? v * 1000 : v); // seconds or ms
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Normalise a Facebook / Instagram profile URL for matching results back to the request. */
export function urlKey(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`);
    const host = url.hostname.toLowerCase().replace(/^(www|m|web|mbasic)\./, "");
    const id = url.pathname.startsWith("/profile.php") ? `?id=${url.searchParams.get("id") ?? ""}` : "";
    return `${host}${url.pathname.replace(/\/+$/, "").toLowerCase()}${id}`;
  } catch {
    return null;
  }
}

export function parseInstagramItem(item: Item): PublicPost | { key: string | null; error: string } | null {
  const owner = str(item.ownerUsername) ?? str((item.owner as Item | undefined)?.username) ?? str(item.username) ?? str(item.inputUrl)?.split("/").filter(Boolean).pop() ?? null;
  const key = owner ? owner.toLowerCase() : null;
  if (item.error || item.errorDescription) return { key, error: String(item.errorDescription ?? item.error) };
  const shortCode = str(item.shortCode) ?? str(item.code);
  const id = str(item.id) ?? (num(item.id) !== null ? String(item.id) : null) ?? shortCode;
  const publishedAt = toDate(item.timestamp ?? item.takenAt ?? item.taken_at_timestamp);
  if (!id || !publishedAt || !owner) return null;
  const type = str(item.type); // Image | Video | Sidecar
  const product = str(item.productType); // clips | feed | igtv
  return {
    key,
    externalId: shortCode ? `sc:${shortCode}` : id,
    permalink: str(item.url) ?? (shortCode ? `https://www.instagram.com/p/${shortCode}/` : null),
    publishedAt,
    mediaType: type === "Sidecar" ? "CAROUSEL_ALBUM" : type === "Video" ? "VIDEO" : type === "Image" ? "IMAGE" : type,
    productType: product === "clips" || item.isReel === true ? "REELS" : product ? product.toUpperCase() : null,
    caption: str(item.caption)?.slice(0, 2200) ?? null,
    likeCount: num(item.likesCount),
    commentsCount: num(item.commentsCount),
    viewCount: num(item.videoPlayCount) ?? num(item.videoViewCount) ?? num(item.playsCount),
    accountHandle: owner,
  };
}

export function parseFacebookItem(item: Item): PublicPost | { key: string | null; error: string } | null {
  const key = urlKey(str(item.facebookUrl) ?? str(item.inputUrl) ?? str(item.pageUrl) ?? str((item.user as Item | undefined)?.profileUrl));
  if (item.error || item.errorDescription) return { key, error: String(item.errorDescription ?? item.error) };
  const id = str(item.postId) ?? str(item.id) ?? (num(item.postId) !== null ? String(item.postId) : null);
  const publishedAt = toDate(item.time ?? item.timestamp ?? item.date);
  if (!id || !publishedAt) return null;
  const reactions = item.reactions as Item | undefined;
  const isVideo = !!(item.isVideo || item.video || item.videoViewCount || item.viewsCount);
  return {
    key,
    externalId: id,
    permalink: str(item.url) ?? str(item.topLevelUrl) ?? str(item.postUrl),
    publishedAt,
    mediaType: isVideo ? "VIDEO" : item.media || item.photos ? "IMAGE" : null,
    productType: /\/reel\//i.test(String(item.url ?? "")) ? "REELS" : null,
    caption: str(item.text) ?? str(item.message),
    likeCount: num(item.likes) ?? num(item.reactionsCount) ?? num(reactions?.total) ?? num(item.likesCount),
    commentsCount: num(item.comments) ?? num(item.commentsCount),
    viewCount: num(item.viewsCount) ?? num(item.videoViewCount),
    accountHandle: str(item.pageName) ?? str((item.user as Item | undefined)?.name) ?? "facebook",
  };
}

/* ───────────────────────── Start / collect ───────────────────────── */

/** A Meta check older than this counts as stale, and the public check takes over for that account. */
export const META_STALE_HOURS = 26;
/** Profiles that returned nothing (private / blocked) are re-checked at most this often. */
export const NO_DATA_RECHECK_HOURS = 20;
/** Visible profiles get a FULL (visibility) refresh at most this often; in between only cheap RECENT checks. */
export const FULL_REFRESH_DAYS = 7;

export type SyncMode = "FULL" | "RECENT";

/** Platforms the paid provider may be used for (APIFY_PLATFORMS, e.g. "FACEBOOK"). Unset = both. */
export function apifyPlatforms(): Platform[] {
  const raw = process.env.APIFY_PLATFORMS?.trim();
  if (!raw) return ["INSTAGRAM", "FACEBOOK"];
  return raw
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((s): s is Platform => s === "INSTAGRAM" || s === "FACEBOOK");
}

/** IST hours at which scheduled checks run (APIFY_RUN_AT_HOURS, e.g. "14,22"). Empty = interval mode. */
export function runAtHours(): number[] {
  return (process.env.APIFY_RUN_AT_HOURS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number)
    .filter((h) => Number.isInteger(h) && h >= 0 && h <= 23);
}

/** ALCs that already have a post today on this platform (detected or DCU-confirmed) - no need to check again today. */
async function postedToday(platform: Platform, alcIds: Types.ObjectId[]): Promise<Set<string>> {
  const today = istDay();
  const [auto, manual] = await Promise.all([
    SocialPost.distinct("alcId", { platform, publishedDate: today, alcId: { $in: alcIds }, ...campaignPostFilter() }),
    ManualCheck.distinct("alcId", { platform, date: today, status: "POSTED", alcId: { $in: alcIds } }),
  ]);
  return new Set([...auto, ...manual].map(String));
}

/** Current IST hour (0-23). */
function istHour(now = new Date()): number {
  return new Date(now.getTime() + 5.5 * 3600_000).getUTCHours();
}

/** "7-23" -> checks allowed from 07:00 to 22:59 IST. Empty/invalid = always. */
export function withinActiveHours(spec = process.env.APIFY_ACTIVE_HOURS ?? "7-23", now = new Date()): boolean {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(spec.trim());
  if (!m) return true;
  const [from, to] = [Number(m[1]), Number(m[2])];
  const h = istHour(now);
  return from <= to ? h >= from && h < to : h >= from || h < to;
}

interface Target {
  key: string;
  input: string;
  alcIds: Types.ObjectId[];
  /** Facebook only: which scraper to use for this profile. */
  scraper?: "CHEAP" | "OFFICIAL";
}

async function buildTargets(platform: Platform, scope: Record<string, unknown>, mode: SyncMode = "FULL", forced = true): Promise<Target[]> {
  const map = new Map<string, Target>();
  const field = platform === "INSTAGRAM" ? "instagramPublicSync" : "facebookSync";
  // Hidden/empty profiles are re-checked once a day, so a new Page's first post shows up the same day.
  const recheckBefore = new Date(Date.now() - NO_DATA_RECHECK_HOURS * 3600_000);
  const fullBefore = new Date(Date.now() - FULL_REFRESH_DAYS * 24 * 3600_000);
  const modeFilter =
    mode === "RECENT"
      ? // Cheap check: only profiles known to be visible.
        { [`${field}.status`]: "OK" }
      : {};
  void fullBefore;
  // Skip hidden profiles that were checked recently; they rarely change and every check costs money.
  const notRecentlyHidden = { $nor: [{ [`${field}.status`]: "NO_DATA", [`${field}.lastCheckedAt`]: { $gt: recheckBefore } }] };
  if (platform === "INSTAGRAM") {
    // Accounts Meta's free API cannot see, plus any whose Meta check has not succeeded recently
    // (e.g. the Meta app is blocked or the token expired) so tracking never silently stops.
    const staleBefore = new Date(Date.now() - META_STALE_HOURS * 3600_000);
    const alcs = await ALC.find(
      {
        ...scope,
        isActive: true,
        "instagram.handle": { $type: "string" },
        $and: [notRecentlyHidden, modeFilter],
        $or: [
          { "instagramSync.status": { $in: ["NOT_PROFESSIONAL", "ERROR"] } },
          { "instagramSync.lastSuccessAt": null },
          { "instagramSync.lastSuccessAt": { $exists: false } },
          { "instagramSync.lastSuccessAt": { $lt: staleBefore } },
        ],
      },
      { "instagram.handle": 1 },
    ).lean();
    const done = await postedToday(platform, alcs.map((a) => a._id));
    for (const a of alcs) {
      if (done.has(String(a._id))) continue;
      const key = a.instagram!.handle!.toLowerCase();
      const t = map.get(key) ?? { key, input: a.instagram!.handle!, alcIds: [] };
      t.alcIds.push(a._id);
      map.set(key, t);
    }
  } else {
    // Facebook profile/page links, excluding links that point at a single post or reel.
    const alcs = await ALC.find(
      { ...scope, isActive: true, "facebook.url": { $type: "string" }, "facebook.status": { $ne: "INVALID" }, "facebook.issues": { $ne: "POST_OR_REEL_LINK" }, $and: [notRecentlyHidden, modeFilter] },
      { "facebook.url": 1, "facebook.resolvedUrl": 1, "facebook.scraper": 1 },
    ).lean();
    const done = await postedToday(platform, alcs.map((a) => a._id));
    for (const a of alcs) {
      if (done.has(String(a._id))) continue;
      // Share links (facebook.com/share/...) are resolved once to the real profile address; use that when known.
      const input = a.facebook!.resolvedUrl || a.facebook!.url!;
      const key = urlKey(input);
      if (!key) continue;
      const scraper = a.facebook!.scraper === "OFFICIAL" ? "OFFICIAL" : "CHEAP";
      const t = map.get(key) ?? { key, input, alcIds: [], scraper };
      t.alcIds.push(a._id);
      map.set(key, t);
    }
  }
  return [...map.values()];
}

export interface StartOptions {
  trigger: "CRON" | "MANUAL";
  scope?: Record<string, unknown>;
  /** Skip if a run for this platform started more recently than this. 0 = always start (forced). */
  minIntervalHours?: number;
  /** FULL (default) or RECENT. Scheduled runs pick automatically when APIFY_RUN_AT_HOURS is set. */
  mode?: SyncMode;
  config?: ApifyConfig | null;
  fetchImpl?: typeof fetch;
}

/** Apify spend (USD) of runs started this calendar month (IST). Runs still in progress are not counted yet. */
export async function monthSpendUsd(now = new Date()) {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  const monthStart = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 5.5 * 3600_000);
  const [r] = await PublicSyncRun.aggregate<{ total: number }>([{ $match: { startedAt: { $gte: monthStart } } }, { $group: { _id: null, total: { $sum: { $ifNull: ["$costUsd", 0] } } } }]);
  return r?.total ?? 0;
}

/** APIFY_MONTHLY_BUDGET_USD: scheduled runs stop once this month's spend reaches it. Unset/0 = no cap. */
export function monthlyBudgetUsd(): number {
  return Math.max(0, Number(process.env.APIFY_MONTHLY_BUDGET_USD) || 0);
}

export async function startPublicSync(platform: Platform, opts: StartOptions) {
  const cfg = opts.config === undefined ? getApifyConfig() : opts.config;
  if (!cfg) return { started: false, reason: "APIFY_TOKEN is not set" };
  if (!apifyPlatforms().includes(platform)) return { started: false, reason: `${platform} is not enabled in APIFY_PLATFORMS` };
  const forced = opts.minIntervalHours === 0;
  const budget = monthlyBudgetUsd();
  if (!forced && budget > 0) {
    const spent = await monthSpendUsd();
    if (spent >= budget) return { started: false, reason: `Monthly Apify budget reached ($${spent.toFixed(2)} of $${budget})` };
  }
  const slots = runAtHours();

  // Fixed IST slots: one check per slot of the latest post(s) of every profile that has not posted today.
  // (Per-result pricing makes "latest N posts" cheaper than date filters, which add a fee.)
  if (!forced && slots.length && !opts.mode) {
    const ist = new Date(Date.now() + 5.5 * 3600_000);
    const hour = ist.getUTCHours();
    if (!slots.includes(hour)) return { started: false, reason: `Next scheduled check at ${slots.join(", ")}:00 IST` };
    // One run per slot: anything started since the top of this IST hour counts.
    const slotStart = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), hour) - 5.5 * 3600_000);
    if (await PublicSyncRun.exists({ platform, $or: [{ status: "RUNNING" }, { startedAt: { $gte: slotStart } }] })) {
      return { started: false, reason: "Already checked in this slot" };
    }
    return launch(platform, "FULL", cfg, opts, false);
  }

  const mode = opts.mode ?? "FULL";
  if (await PublicSyncRun.exists({ platform, mode, status: "RUNNING" })) return { started: false, reason: "A run is already in progress" };
  const minHours = opts.minIntervalHours ?? Number(process.env.APIFY_SYNC_EVERY_HOURS ?? 2);
  if (minHours > 0 && !withinActiveHours()) return { started: false, reason: "Outside active hours (APIFY_ACTIVE_HOURS)" };
  if (minHours > 0 && (await PublicSyncRun.exists({ platform, startedAt: { $gt: new Date(Date.now() - minHours * 3600_000) } }))) {
    return { started: false, reason: `Last run was less than ${minHours}h ago` };
  }
  return launch(platform, mode, cfg, opts, forced);
}

async function launch(
  platform: Platform,
  mode: SyncMode,
  cfg: ApifyConfig,
  opts: StartOptions,
  forced: boolean,
): Promise<{ started: boolean; runId?: string; profiles?: number; reason?: string }> {
  const targets = await buildTargets(platform, opts.scope ?? {}, mode, forced);
  if (!targets.length) return { started: false, reason: "No profiles need a public check" };
  // RECENT: only posts since yesterday (IST). FULL: latest N posts per profile (per-post pricing).
  const since = addDays(istDay(), -1);
  const limit = cfg.postsPerProfile;
  const recentFilter = mode === "RECENT" ? { onlyPostsNewerThan: since } : {};
  const groups: { actor: string; targets: Target[] }[] =
    platform === "INSTAGRAM"
      ? [{ actor: cfg.instagramActor, targets }]
      : cfg.facebookFallbackActor === cfg.facebookActor
        ? [{ actor: cfg.facebookActor, targets }]
        : [
            { actor: cfg.facebookActor, targets: targets.filter((t) => t.scraper !== "OFFICIAL") },
            { actor: cfg.facebookFallbackActor, targets: targets.filter((t) => t.scraper === "OFFICIAL") },
          ];
  const runIds: string[] = [];
  for (const g of groups) {
    if (!g.targets.length) continue;
    const input =
      platform === "INSTAGRAM"
        ? { username: g.targets.map((t) => t.input), resultsLimit: limit, ...recentFilter }
        : { startUrls: g.targets.map((t) => ({ url: t.input })), resultsLimit: limit, captionText: false, ...recentFilter };
    const run = await startActorRun(cfg, g.actor, input, opts.fetchImpl);
    await PublicSyncRun.create({ platform, mode, actor: g.actor, apifyRunId: run.id, datasetId: run.defaultDatasetId, status: "RUNNING", trigger: opts.trigger, targets: g.targets, startedAt: new Date() });
    runIds.push(run.id);
  }
  return { started: true, runId: runIds.join(","), profiles: targets.length };
}

/** Collect every finished run: store posts and update each ALC's public-check status. */
export async function collectPublicSyncs(opts: { config?: ApifyConfig | null; fetchImpl?: typeof fetch } = {}) {
  const cfg = opts.config === undefined ? getApifyConfig() : opts.config;
  if (!cfg) return [];
  const results: { platform: string; status: string; newPosts: number; withPosts: number; withoutData: number }[] = [];

  for (const run of await PublicSyncRun.find({ status: "RUNNING" }).lean()) {
    const apifyRun = await getRun(cfg, run.apifyRunId, opts.fetchImpl).catch((e: Error) => ({ status: "ERROR", error: e.message }) as const);
    if (apifyRun.status === "ERROR") continue; // network hiccup: try again next call
    if (!RUN_FINISHED.has(apifyRun.status)) {
      if (Date.now() - run.startedAt.getTime() > 2 * 3600_000) {
        await PublicSyncRun.updateOne({ _id: run._id }, { $set: { status: "FAILED", finishedAt: new Date(), error: `Still ${apifyRun.status} after 2 hours` } });
      }
      continue;
    }
    if (apifyRun.status !== "SUCCEEDED") {
      await PublicSyncRun.updateOne({ _id: run._id }, { $set: { status: "FAILED", finishedAt: new Date(), error: `Apify run ${apifyRun.status}`, costUsd: apifyRun.usageTotalUsd ?? null } });
      results.push({ platform: run.platform, status: "FAILED", newPosts: 0, withPosts: 0, withoutData: 0 });
      continue;
    }

    const items = await getDatasetItems(cfg, run.datasetId, opts.fetchImpl);
    const parse = run.platform === "INSTAGRAM" ? parseInstagramItem : parseFacebookItem;
    const targets = (run.targets ?? []) as { key: string; input: string; alcIds: Types.ObjectId[] }[];
    const byKey = new Map(targets.map((t) => [t.key, t]));
    const posts = new Map<string, PublicPost[]>();
    const errors = new Map<string, string>();
    for (const raw of items) {
      const p = parse(raw as Item);
      if (!p || !p.key || !byKey.has(p.key)) continue;
      if ("error" in p) errors.set(p.key, p.error);
      else posts.set(p.key, [...(posts.get(p.key) ?? []), p]);
    }

    const now = new Date();
    const field = run.platform === "INSTAGRAM" ? "instagramPublicSync" : "facebookSync";
    const isFull = (run.mode ?? "FULL") === "FULL";
    let newPosts = 0;
    let withPosts = 0;
    let withoutData = 0;
    for (const t of targets) {
      const list = posts.get(t.key) ?? [];
      if (list.length) {
        withPosts++;
        if (run.platform === "FACEBOOK" && run.actor === cfg.facebookActor) await ALC.updateMany({ _id: { $in: t.alcIds } }, { $set: { "facebook.scraper": "CHEAP" } });
        const ops = t.alcIds.flatMap((alcId) =>
          list.map((p) => ({
            updateOne: {
              filter: { platform: run.platform as Platform, alcId, externalId: p.externalId },
              update: {
                $set: {
                  accountHandle: p.accountHandle,
                  permalink: p.permalink,
                  publishedAt: p.publishedAt,
                  publishedDate: istDay(p.publishedAt),
                  mediaType: p.mediaType,
                  productType: p.productType,
                  caption: p.caption?.slice(0, 2200) ?? null,
                  campaign: isCampaignPost(p.caption),
                  likeCount: p.likeCount,
                  commentsCount: p.commentsCount,
                  viewCount: p.viewCount,
                  source: "APIFY",
                  lastSeenAt: now,
                },
                $setOnInsert: { firstSeenAt: now },
              },
              upsert: true,
            },
          })),
        );
        const written = await SocialPost.bulkWrite(ops, { ordered: false });
        newPosts += written.upsertedCount;
        await ALC.updateMany(
          { _id: { $in: t.alcIds } },
          { $set: { [`${field}.status`]: "OK", [`${field}.lastCheckedAt`]: now, [`${field}.lastSuccessAt`]: now, [`${field}.error`]: null, ...(isFull ? { [`${field}.lastFullCheckAt`]: now } : {}) } },
        );
      } else if (run.platform === "FACEBOOK" && cfg.facebookFallbackActor !== cfg.facebookActor && run.actor === cfg.facebookActor) {
        // The cheap scraper could not read this profile (often share links): use the official one next time.
        await ALC.updateMany(
          { _id: { $in: t.alcIds } },
          { $set: { "facebook.scraper": "OFFICIAL", [`${field}.status`]: "PENDING", [`${field}.lastCheckedAt`]: now, [`${field}.error`]: null } },
        );
        withoutData++;
      } else if (!isFull) {
        // RECENT check (only known-visible profiles): an empty result or an "empty data" item just means
        // no post since yesterday - never "hidden". Visibility is decided by FULL checks only.
        await ALC.updateMany({ _id: { $in: t.alcIds } }, { $set: { [`${field}.lastCheckedAt`]: now, [`${field}.lastSuccessAt`]: now } });
      } else {
        withoutData++;
        await ALC.updateMany(
          { _id: { $in: t.alcIds } },
          { $set: { [`${field}.status`]: "NO_DATA", [`${field}.lastCheckedAt`]: now, [`${field}.lastFullCheckAt`]: now, [`${field}.error`]: errors.get(t.key) ?? "No public posts visible (private, empty or not found)" } },
        );
      }
    }

    await PublicSyncRun.updateOne(
      { _id: run._id },
      { $set: { status: "COLLECTED", finishedAt: now, itemsReceived: items.length, newPosts, profilesWithPosts: withPosts, profilesWithoutData: withoutData, costUsd: apifyRun.usageTotalUsd ?? null } },
    );
    results.push({ platform: run.platform, status: "COLLECTED", newPosts, withPosts, withoutData });
  }
  return results;
}
