/**
 * Always-on background worker: keeps the dashboard up to date with no manual steps.
 *
 *   npm run worker
 *
 * Every WORKER_INTERVAL_MINUTES (default 10):
 *   1. Meta API check of Instagram Business/Creator accounts (free) during INSTAGRAM_ACTIVE_HOURS,
 *      a few accounts per tick so the calls are spread across the day
 *   2. Facebook Pages via Meta's Graph API (FACEBOOK_ACTIVE_HOURS; each Page every FACEBOOK_RECHECK_MINUTES)
 *   3. Collect finished public-data (Apify) checks, if Apify is enabled
 *   3. Start Facebook checks at the APIFY_RUN_AT_HOURS slots (IST), skipping ALCs that already
 *      posted today and recently-hidden profiles, and stopping at APIFY_MONTHLY_BUDGET_USD.
 * Everything is idempotent, so restarting the worker (or running it twice) is safe.
 */
import "dotenv/config";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { connectDB } from "../src/lib/db";
import { getMetaConfig } from "../src/lib/meta";
import { runInstagramSync } from "../src/services/instagram-sync";
import { getFacebookGraphConfig, runFacebookGraphSync } from "../src/services/facebook-graph-sync";
import { getYoutubeConfig, runYoutubeSync } from "../src/services/youtube-sync";
import { collectPublicSyncs, startPublicSync, withinActiveHours } from "../src/services/public-sync";

const INTERVAL_MS = Math.max(2, Number(process.env.WORKER_INTERVAL_MINUTES) || 10) * 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

let metaBlockedUntil = 0;

/** Newest modification time of the app code and settings, so the worker can pick up changes by itself. */
function codeVersion(): number {
  const root = join(__dirname, "..");
  let newest = 0;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name)) newest = Math.max(newest, st.mtimeMs);
    }
  };
  for (const d of ["src", "scripts"]) walk(join(root, d));
  try {
    newest = Math.max(newest, statSync(join(root, ".env")).mtimeMs);
  } catch {
    // no .env file (settings come from the environment)
  }
  return newest;
}

async function tick() {
  const parts: string[] = [];
  // Meta checks run through the day (INSTAGRAM_ACTIVE_HOURS, IST); each account at most every INSTAGRAM_RECHECK_MINUTES.
  if (getMetaConfig() && Date.now() > metaBlockedUntil && withinActiveHours(process.env.INSTAGRAM_ACTIVE_HOURS ?? "7-23")) {
    const r = await runInstagramSync({ trigger: "CRON", triggeredBy: "worker", timeBudgetMs: 120_000 });
    parts.push(`meta: ${r.accountsChecked} checked, ${r.newPosts} new${r.stopReason ? ` (${r.stopReason})` : ""}`);
    // If Meta rejects the token/app, back off for an hour instead of retrying every tick.
    if (r.stopReason?.includes("access token problem")) metaBlockedUntil = Date.now() + 3600_000;
  }
  // Facebook Pages via Meta's Graph API (own/partner Pages now; all public Pages once PPCA is approved).
  if (getFacebookGraphConfig() && Date.now() > metaBlockedUntil && withinActiveHours(process.env.FACEBOOK_ACTIVE_HOURS ?? "7-23")) {
    const f = await runFacebookGraphSync({ timeBudgetMs: 120_000 });
    parts.push(`facebook api: ${f.pagesOk}/${f.pagesChecked} read, ${f.newPosts} new${f.waitingForApproval ? `, ${f.waitingForApproval} waiting for Meta approval` : ""}${f.stopReason ? ` (${f.stopReason})` : ""}`);
  }
  // YouTube channels via the YouTube Data API (free daily quota).
  if (getYoutubeConfig() && withinActiveHours(process.env.YOUTUBE_ACTIVE_HOURS ?? "7-23")) {
    const y = await runYoutubeSync({ timeBudgetMs: 120_000 });
    parts.push(`youtube: ${y.channelsOk}/${y.channelsChecked} read, ${y.newVideos} new${y.stopReason ? ` (${y.stopReason})` : ""}`);
  }
  for (const c of await collectPublicSyncs()) parts.push(`${c.platform.toLowerCase()}: +${c.newPosts} posts (${c.withPosts} profiles)`);
  for (const p of ["INSTAGRAM", "FACEBOOK"] as const) {
    const s = await startPublicSync(p, { trigger: "CRON" });
    if (s.started) parts.push(`${p.toLowerCase()} check started (${(s as { profiles: number }).profiles} profiles)`);
    else if (s.reason && !/not enabled|Next scheduled check/.test(s.reason)) parts.push(`${p.toLowerCase()}: ${s.reason}`);
  }
  console.log(`[${stamp()}] ${parts.length ? parts.join(" | ") : "nothing due"}`);
}

async function main() {
  await connectDB();
  console.log(`[${stamp()}] Worker started - checking every ${INTERVAL_MS / 60_000} min. Leave this window running.`);
  const startedVersion = codeVersion();
  for (;;) {
    // Code or .env changed: exit so the scheduled task restarts the worker with the new version.
    if (codeVersion() > startedVersion) {
      console.log(`[${stamp()}] Code or settings changed - restarting to load them.`);
      process.exit(75);
    }
    try {
      await tick();
    } catch (err) {
      console.error(`[${stamp()}] tick failed:`, err instanceof Error ? err.message : err);
    }
    await sleep(INTERVAL_MS);
  }
}

main();
