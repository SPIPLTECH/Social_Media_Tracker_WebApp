/**
 * Run the public-data (Apify) check now and wait for the results.
 *
 *   npm run public:sync                       # Instagram personal accounts + Facebook, respecting APIFY_SYNC_EVERY_HOURS
 *   npm run public:sync -- --force            # ignore the interval
 *   npm run public:sync -- --only facebook    # one platform
 *   npm run public:sync -- --force --mode recent   # cheap check: only posts since yesterday
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import { connectDB, disconnectDB } from "../src/lib/db";
import { getApifyConfig } from "../src/lib/apify";
import { PublicSyncRun } from "../src/models/PublicSyncRun";
import { collectPublicSyncs, startPublicSync } from "../src/services/public-sync";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const { values } = parseArgs({ options: { force: { type: "boolean", default: false }, only: { type: "string" }, mode: { type: "string" } } });
  const mode = values.mode?.toUpperCase() === "RECENT" ? "RECENT" : values.mode?.toUpperCase() === "FULL" ? "FULL" : undefined;
  if (!getApifyConfig()) throw new Error("APIFY_TOKEN is empty in .env (README → Public-data provider).");
  await connectDB();

  const platforms = (values.only ? [values.only.toUpperCase()] : ["INSTAGRAM", "FACEBOOK"]) as ("INSTAGRAM" | "FACEBOOK")[];
  for (const p of platforms) {
    const r = await startPublicSync(p, { trigger: "MANUAL", minIntervalHours: values.force ? 0 : undefined, mode });
    console.log(`${p}: ${r.started ? `started (${(r as { profiles: number }).profiles} profiles)` : `not started - ${(r as { reason: string }).reason}`}`);
  }

  const deadline = Date.now() + 15 * 60_000;
  while ((await PublicSyncRun.exists({ status: "RUNNING" })) && Date.now() < deadline) {
    process.stdout.write(".");
    await sleep(15_000);
    for (const c of await collectPublicSyncs()) {
      console.log(`\n${c.platform}: ${c.status} · new posts ${c.newPosts} · profiles with posts ${c.withPosts} · no public data ${c.withoutData}`);
    }
  }
  const runs = await PublicSyncRun.find().sort({ startedAt: -1 }).limit(platforms.length).lean();
  for (const r of runs) console.log(`${r.platform}: ${r.status}${typeof r.costUsd === "number" ? ` · cost $${r.costUsd.toFixed(3)}` : ""}${r.error ? ` · ${r.error}` : ""}`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
