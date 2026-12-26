import { timingSafeEqual } from "node:crypto";
import { connectDB } from "@/lib/db";
import { ApiError, handle, ok } from "@/lib/api";
import { SyncRun } from "@/models/SyncRun";
import { runInstagramSync } from "@/services/instagram-sync";
import { getFacebookGraphConfig, runFacebookGraphSync } from "@/services/facebook-graph-sync";
import { getYoutubeConfig, runYoutubeSync } from "@/services/youtube-sync";
import { collectPublicSyncs, startPublicSync, withinActiveHours } from "@/services/public-sync";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Scheduled sync - call every 10-15 minutes with `Authorization: Bearer <CRON_SECRET>`.
 *  1. Meta API check of a batch of Instagram Business/Creator accounts (free; INSTAGRAM_ACTIVE_HOURS).
 *  2. Facebook Pages via Meta's Graph API (official; all public Pages once PPCA is approved).
 *  3. YouTube channels via the YouTube Data API.
 *  4. Collect finished public-data (Apify) runs, if Apify is enabled.
 *  3. Start Facebook checks at the APIFY_RUN_AT_HOURS slots, within APIFY_MONTHLY_BUDGET_USD.
 * Every step is idempotent, so repeated or overlapping calls are safe.
 */
/** Settings the scheduled sync needs. Only names are ever reported, never values. */
const REQUIRED_ENV = [
  "MONGODB_URI",
  "AUTH_SECRET",
  "CRON_SECRET",
  "META_ACCESS_TOKEN",
  "META_IG_BUSINESS_ACCOUNT_ID",
  "CAMPAIGN_START_DATE",
  "INSTAGRAM_ACTIVE_HOURS",
  "INSTAGRAM_RECHECK_MINUTES",
  "YOUTUBE_API_KEY",
] as const;

async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) throw new ApiError(503, "CRON_SECRET is not configured", "NOT_CONFIGURED");
  const given = Buffer.from(req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "");
  const expected = Buffer.from(secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new ApiError(401, "Unauthorized", "UNAUTHORIZED");

  await connectDB();
  const missing = REQUIRED_ENV.filter((k) => !process.env[k]?.trim());
  const result: Record<string, unknown> = { config: missing.length ? { ok: false, missing } : { ok: true } };

  if (!withinActiveHours(process.env.INSTAGRAM_ACTIVE_HOURS ?? "7-23")) {
    result.instagramApi = { skipped: true, reason: "Outside INSTAGRAM_ACTIVE_HOURS" };
  } else if (await SyncRun.exists({ status: "RUNNING", startedAt: { $gt: new Date(Date.now() - 2 * 60_000) } })) {
    result.instagramApi = { skipped: true, reason: "Another sync is running" };
  } else {
    const r = await runInstagramSync({ trigger: "CRON", triggeredBy: "scheduler", timeBudgetMs: 25_000 });
    result.instagramApi = { status: r.status, stopReason: r.stopReason, accountsChecked: r.accountsChecked, accountsOk: r.accountsOk, newPosts: r.newPosts, remaining: r.remaining };
  }

  if (getFacebookGraphConfig() && withinActiveHours(process.env.FACEBOOK_ACTIVE_HOURS ?? "7-23")) {
    try {
      result.facebookApi = await runFacebookGraphSync({ timeBudgetMs: 12_000 });
    } catch (err) {
      result.facebookApiError = err instanceof Error ? err.message : String(err);
    }
  }

  if (getYoutubeConfig() && withinActiveHours(process.env.YOUTUBE_ACTIVE_HOURS ?? "7-23")) {
    try {
      result.youtubeApi = await runYoutubeSync({ timeBudgetMs: 10_000 });
    } catch (err) {
      result.youtubeApiError = err instanceof Error ? err.message : String(err);
    }
  }

  try {
    result.publicCollected = await collectPublicSyncs();
    result.publicStarted = {
      instagram: await startPublicSync("INSTAGRAM", { trigger: "CRON" }),
      facebook: await startPublicSync("FACEBOOK", { trigger: "CRON" }),
    };
  } catch (err) {
    result.publicError = err instanceof Error ? err.message : String(err);
  }
  return ok(result);
}

export const GET = handle(run);
export const POST = handle(run);
