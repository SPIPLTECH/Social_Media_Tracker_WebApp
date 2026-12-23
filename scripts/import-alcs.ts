/**
 * Import ALCs from an .xlsx or .csv file using the same service as the admin UI.
 *
 *   npm run alcs:import -- "data/Instagram & Facebook Link(1-46).xlsx" [--mode skip|update] [--district Nagpur] [--dry-run]
 *
 * --district fills the district for rows without one in the file (and for existing ALCs with no district).
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { connectDB, disconnectDB } from "../src/lib/db";
import { analyzeImportFile, commitImport } from "../src/services/alc-import";

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { mode: { type: "string", default: "skip" }, district: { type: "string" }, "dry-run": { type: "boolean", default: false } },
  });
  const file = positionals[0];
  if (!file) throw new Error('Usage: npm run alcs:import -- "<file.xlsx>" [--mode skip|update] [--dry-run]');
  const mode = values.mode === "update" ? "update" : "skip";

  await connectDB();
  const district = values.district?.trim() || null;
  const analysis = await analyzeImportFile(basename(file), readFileSync(file), mode, { district });

  console.log(`\nFile: ${analysis.fileName}  Sheet: ${analysis.sheetName ?? "-"}  Mode: ${mode}${values["dry-run"] ? "  (DRY RUN)" : ""}`);
  console.log("Column mapping:", analysis.columnMapping);
  if (analysis.unmappedColumns.length) console.log("Kept in original data only:", analysis.unmappedColumns.join(", "));
  console.log("\nSummary:");
  console.table(analysis.summary);
  if (analysis.sharedProfiles.length) {
    console.log("Profile links shared by more than one ALC:");
    for (const g of analysis.sharedProfiles) console.log(`  ${g.platform}  ${g.url}  →  ${g.alcCodes.join(", ")}`);
  }
  const review = analysis.rows.filter((r) => r.requiresReview);
  if (review.length) {
    console.log(`\nRows requiring admin review (${review.length}):`);
    for (const r of review) console.log(`  Row ${r.rowNumber}  ${r.alcCode ?? "?"}  ${r.alcName ?? ""}\n    - ${r.messages.join("\n    - ")}`);
  }

  if (values["dry-run"]) {
    console.log("\nDry run - nothing was written.");
    return;
  }
  const { batchId } = await commitImport(analysis, null);
  console.log(`\nImport committed. Batch ID: ${batchId}`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
