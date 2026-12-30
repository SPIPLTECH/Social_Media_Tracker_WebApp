/**
 * Central account import, from the command line (the scheduled sync does the same every 30 minutes):
 * reads every Page the central account can access, links the ones that match an ALC, and lists the rest
 * (also shown in the dashboard under "Facebook Pages").
 *
 *   npm run fb:import-central                                   # read Pages now and link matches
 *   npm run fb:import-central -- --map 14210047=1517931108073436  # also link a waiting Page to an ALC
 *
 * Needs FB_APP_ID, FB_APP_SECRET and FB_CENTRAL_USER_TOKEN (Graph API Explorer token of the central account
 * with pages_show_list + pages_read_engagement). It is stored encrypted as a 60-day token.
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import { connectDB, disconnectDB } from "../src/lib/db";
import { ALC } from "../src/models/ALC";
import { centralStatus, linkInboxPage, syncCentralPages } from "../src/services/facebook-central";

async function main() {
  const { values } = parseArgs({ options: { map: { type: "string", multiple: true, default: [] } } });
  await connectDB();
  const r = await syncCentralPages({ force: true });
  console.log(`Sync: ${r.status}${r.message ? ` - ${r.message}` : ""}${r.status === "OK" ? ` · ${r.pages} Pages · ${r.linked} newly linked` : ""}`);

  for (const m of values.map ?? []) {
    const [code, pageId] = m.split("=").map((x) => x.trim());
    const alc = await ALC.findOne({ alcCode: code }, { _id: 1 }).lean();
    if (!alc) {
      console.log(`  ✗ ${code}: ALC not found`);
      continue;
    }
    const l = await linkInboxPage(pageId, String(alc._id), {}, { email: "cli" } as never);
    console.log(l.ok ? `  ✓ ${code} ← ${l.pageName} (${pageId})` : `  ✗ ${code}: ${l.message}`);
  }

  const s = await centralStatus();
  console.log(`Central account: ${s.accountName ?? "-"} · token ${s.tokenExpiresAt ? `valid until ${s.tokenExpiresAt.toISOString()}` : "does not expire"}`);
  if (s.pending.length) {
    console.log(`Waiting for an ALC (${s.pending.length}) - link here with --map ALCCODE=PAGEID or in the dashboard (Facebook Pages):`);
    for (const p of s.pending) console.log(`  ? ${p.pageName} (${p.pageId})`);
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
