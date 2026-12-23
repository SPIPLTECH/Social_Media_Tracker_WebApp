/**
 * Run one Instagram sync batch from the command line (same service as "Check now" and the cron endpoint).
 *
 *   npm run instagram:sync            # accounts not checked in the last 50 minutes
 *   npm run instagram:sync -- --all   # re-check every account now
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import { connectDB, disconnectDB } from "../src/lib/db";
import { runInstagramSync } from "../src/services/instagram-sync";

async function main() {
  const { values } = parseArgs({ options: { all: { type: "boolean", default: false } } });
  await connectDB();
  const run = await runInstagramSync({ trigger: "MANUAL", triggeredBy: "cli", minIntervalMinutes: values.all ? 0 : undefined, timeBudgetMs: 240_000 });
  console.log(`Status: ${run.status}${run.stopReason ? ` (${run.stopReason})` : ""}`);
  console.log(`Accounts checked: ${run.accountsChecked} · tracked OK: ${run.accountsOk} · personal/not found: ${run.accountsNotTrackable} · failed: ${run.accountsFailed}`);
  console.log(`New posts recorded: ${run.newPosts} · remaining for next run: ${run.remaining}`);
  for (const f of run.failures ?? []) console.log(`  ✗ @${f.handle}: ${f.message}`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
