/**
 * Delete every ALC and everything tracked for them (posts, checks, imports, sync runs).
 * Admin logins and the audit log are kept.
 *
 *   npm run alcs:reset -- --yes
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "../src/lib/db";
import { Admin } from "../src/models/Admin";
import { logAudit } from "../src/services/audit";

const COLLECTIONS = ["alcs", "socialposts", "postmetrics", "manualchecks", "dailytrackings", "importbatches", "publicsyncruns", "syncruns", "submissions", "verifications"];

async function main() {
  const { values } = parseArgs({ options: { yes: { type: "boolean", default: false }, "list-admins": { type: "boolean", default: false } } });
  await connectDB();
  const db = mongoose.connection.db!;
  if (values["list-admins"]) {
    for (const a of await Admin.find().select("email role assignedDistricts isActive").lean()) console.log(a.email, a.role, (a.assignedDistricts ?? []).join(","), a.isActive);
    return;
  }
  const existing = new Set((await db.listCollections().toArray()).map((c) => c.name));
  for (const name of COLLECTIONS) {
    if (!existing.has(name)) continue;
    const count = await db.collection(name).countDocuments();
    if (values.yes) await db.collection(name).deleteMany({});
    console.log(`${values.yes ? "Deleted" : "Would delete"} ${count} from ${name}`);
  }
  if (!values.yes) console.log("\nNothing deleted. Re-run with --yes.");
  else await logAudit({ action: "ALC_DATA_RESET", actorEmail: "cli", entityType: "ALC", entityId: null, metadata: {} });
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
