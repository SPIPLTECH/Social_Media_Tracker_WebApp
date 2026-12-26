import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "@/lib/db";
import { ALC } from "@/models/ALC";
import { ImportBatch } from "@/models/ImportBatch";
import { AuditLog } from "@/models/AuditLog";
import { analyzeImportFile, commitImport } from "@/services/alc-import";
import { getSharedKeys } from "@/services/alc-helpers";

// Uses a dedicated database that is wiped before each test. Never point this at production.
const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://127.0.0.1:27017/alc_tracking_test";
const REAL_FILE = path.resolve(__dirname, "../data/Instagram & Facebook Link(1-46).xlsx");

const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n"));
const HEADER = ["ID", "Email", "Name", "ALC Code", "ALC Name", "Fackbook Link", "Instagram Link"];

beforeAll(async () => {
  if (!/test/i.test(TEST_URI)) throw new Error("Refusing to run: test database name must contain 'test'");
  await connectDB(TEST_URI);
  await Promise.all([ALC.syncIndexes(), ImportBatch.syncIndexes()]);
});

beforeEach(async () => {
  await Promise.all([ALC.deleteMany({}), ImportBatch.deleteMany({}), AuditLog.deleteMany({})]);
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await disconnectDB();
});

describe("ALC import", () => {
  it.runIf(existsSync(REAL_FILE))("imports all 46 records from the supplied Excel file", async () => {
    const analysis = await analyzeImportFile(path.basename(REAL_FILE), readFileSync(REAL_FILE), "skip");
    expect(analysis.sheetName).toBe("Sheet1");
    expect(analysis.columnMapping).toMatchObject({ alcCode: "ALC Code", alcName: "ALC Name", facebook: "Fackbook Link", instagram: "Instagram Link" });
    expect(analysis.summary.totalRows).toBe(46);

    const { batchId, summary } = await commitImport(analysis, null);
    expect(summary).toMatchObject({ created: 45, invalidRows: 1, duplicateCodesInFile: 0, missingMemberName: 45, missingEmail: 45 });
    expect(await ALC.countDocuments()).toBe(45);
    const noLink = (await ImportBatch.findById(batchId).lean())?.rows.find((r) => r.outcome === "INVALID_ROW");
    expect(noLink?.messages[0]).toMatch(/No usable social media link/);

    // Original values are preserved verbatim, including the misspelled column and trailing spaces.
    const rk = await ALC.findOne({ alcCode: "14210833" }).lean();
    expect(rk?.originalExcelId).toBe("1");
    expect(rk?.alcName).toBe("R K COMPUTER EDUCATION");
    expect((rk?.originalImport?.values as Record<string, string>)["ALC Name"]).toBe("R K COMPUTER EDUCATION ");
    expect((rk?.originalImport?.values as Record<string, string>)["Fackbook Link"]).toBe("https://www.facebook.com/share/1AQeswuVaW/");
    expect(String(rk?.originalImport?.batchId)).toBe(batchId);
    expect(rk?.email).toBeNull(); // "anonymous" is not stored as an email

    // PLANET i.T. and Sai Technical pairs share profile links.
    const shared = await getSharedKeys();
    expect(shared.facebook.length).toBe(2);
    expect(shared.instagram.length).toBe(2);

    const batch = await ImportBatch.findById(batchId).lean();
    expect(batch?.rows.length).toBe(46);
    expect(await AuditLog.countDocuments({ action: "ALC_IMPORT" })).toBe(1);
  });

  it("reports invalid rows and in-file duplicates without discarding them", async () => {
    const file = csv([
      HEADER,
      ["1", "anonymous", "", "1001", "Alpha", "https://www.facebook.com/alpha", "alpha_ig"],
      ["2", "anonymous", "", "", "No Code Centre", "", ""],
      ["3", "anonymous", "", "1001", "Alpha Again", "", ""],
      ["4", "anonymous", "", "1002", "", "", ""],
      ["5", "bad-email", "", "1003", "Gamma", "No", "gamma@example.com"],
    ]);
    const analysis = await analyzeImportFile("test.csv", file, "skip");
    const { batchId, summary } = await commitImport(analysis, null);

    // Row 5 has neither a usable Facebook nor Instagram link, so it is not imported.
    expect(summary).toMatchObject({ totalRows: 5, created: 1, invalidRows: 3, duplicateCodesInFile: 1 });
    const batch = await ImportBatch.findById(batchId).lean();
    expect(batch?.rows.map((r) => r.outcome)).toEqual(["CREATED", "INVALID_ROW", "DUPLICATE_IN_FILE", "INVALID_ROW", "INVALID_ROW"]);
    expect(batch?.rows[4].messages[0]).toMatch(/No usable social media link/);
    expect(batch?.rows[1].values).toMatchObject({ "ALC Name": "No Code Centre" });
    expect(batch?.rows[4].messages.join(" ")).toMatch(/not a valid address/);
    expect(await ALC.countDocuments()).toBe(1);
  });

  it("merges a re-submitted ALC code, keeping the best link from each submission", async () => {
    const file = csv([
      HEADER,
      ["1", "anonymous", "", "2001", "Delta", "pawan@example.com", "https://www.instagram.com/delta_ig/"],
      ["2", "anonymous", "", "2001", "Delta", "https://www.facebook.com/deltacentre", "https://www.instagram.com/invites/contact/?utm_source=ig_contact_invite"],
    ]);
    const analysis = await analyzeImportFile("test.csv", file, "skip");
    await commitImport(analysis, null);

    const doc = await ALC.findOne({ alcCode: "2001" }).lean();
    expect(doc?.facebook?.url).toBe("https://www.facebook.com/deltacentre");
    expect(doc?.instagram?.handle).toBe("delta_ig");
    expect(analysis.rows[1].messages[0]).toMatch(/merged into row/);
    expect(analysis.rows[0].messages.some((m) => m.startsWith("Facebook:"))).toBe(false);
  });

  it("keeps CSV codes as text (no numeric coercion)", async () => {
    const analysis = await analyzeImportFile("codes.csv", csv([HEADER, ["7", "", "", "00123", "Leading Zero", "", "lz_ig"]]), "skip");
    await commitImport(analysis, null);
    expect(await ALC.exists({ alcCode: "00123" })).toBeTruthy();
  });

  it("skips existing ALC codes on re-import by default", async () => {
    const first = csv([HEADER, ["1", "", "", "2001", "Original Name", "https://facebook.com/one", "one"]]);
    await commitImport(await analyzeImportFile("a.csv", first, "skip"), null);
    const second = csv([HEADER, ["1", "", "", "2001", "Changed Name", "https://facebook.com/two", "two"], ["2", "", "", "2002", "New", "", "new_ig"]]);
    const { summary } = await commitImport(await analyzeImportFile("b.csv", second, "skip"), null);

    expect(summary).toMatchObject({ created: 1, skippedExisting: 1 });
    const alc = await ALC.findOne({ alcCode: "2001" }).lean();
    expect(alc?.alcName).toBe("Original Name");
    expect(alc?.facebook?.url).toBe("https://www.facebook.com/one");
  });

  it("update mode refreshes imported data but never overwrites admin-edited links", async () => {
    await commitImport(await analyzeImportFile("a.csv", csv([HEADER, ["1", "", "", "3001", "Old", "https://facebook.com/old", "old_ig"]]), "skip"), null);
    await ALC.updateOne({ alcCode: "3001" }, { $set: { "facebook.url": "https://www.facebook.com/fixed", "facebook.raw": "https://www.facebook.com/fixed", "facebook.source": "ADMIN" } });

    const update = csv([HEADER, ["1", "", "", "3001", "New Name", "https://facebook.com/from_file", "new_ig"]]);
    const analysis = await analyzeImportFile("b.csv", update, "update");
    const { batchId, summary } = await commitImport(analysis, null);

    expect(summary.updated).toBe(1);
    const alc = await ALC.findOne({ alcCode: "3001" }).lean();
    expect(alc?.alcName).toBe("New Name");
    expect(alc?.facebook?.url).toBe("https://www.facebook.com/fixed");
    expect(alc?.instagram?.url).toBe("https://www.instagram.com/new_ig/");
    // The original import snapshot is never replaced.
    expect((alc?.originalImport?.values as Record<string, string>)["ALC Name"]).toBe("Old");
    const batch = await ImportBatch.findById(batchId).lean();
    expect(batch?.rows[0].messages.join(" ")).toMatch(/edited by an admin/);
    expect(await AuditLog.countDocuments({ action: "ALC_UPDATED" })).toBe(1);
  });

  it("detects profile links shared with ALCs already in the database", async () => {
    await commitImport(await analyzeImportFile("a.csv", csv([HEADER, ["1", "", "", "4001", "First", "https://facebook.com/samepage", ""]]), "skip"), null);
    const analysis = await analyzeImportFile("b.csv", csv([HEADER, ["2", "", "", "4002", "Second", "https://www.facebook.com/SamePage/", ""]]), "skip");
    expect(analysis.sharedProfiles).toEqual([expect.objectContaining({ platform: "FACEBOOK", alcCodes: ["4001", "4002"] })]);
    expect(analysis.rows[0].requiresReview).toBe(true);
  });

  describe("district admin (DCU) uploads", () => {
    const dcu = { district: "Nagpur", forceDistrict: true, allowedDistricts: ["Nagpur"] };

    it("assigns the DCU's district to every row, overriding the file", async () => {
      const file = csv([[...HEADER, "District"], ["1", "", "", "7001", "A", "", "a_ig", "Wardha"], ["2", "", "", "7002", "B", "", "b_ig", ""]]);
      const { summary } = await commitImport(await analyzeImportFile("dcu.csv", file, "skip", dcu), null);
      expect(summary.created).toBe(2);
      expect((await ALC.find().lean()).map((a) => a.district)).toEqual(["Nagpur", "Nagpur"]);
      expect((await ImportBatch.findOne().lean())?.district).toBe("Nagpur");
    });

    it("fills the district on existing unassigned ALCs in skip mode without changing other data", async () => {
      await commitImport(await analyzeImportFile("a.csv", csv([HEADER, ["1", "", "", "7101", "Original", "https://facebook.com/orig", ""]]), "skip"), null);
      const file = csv([HEADER, ["1", "", "", "7101", "Renamed In File", "https://facebook.com/other", ""]]);
      const { summary } = await commitImport(await analyzeImportFile("dcu.csv", file, "skip", dcu), null);
      expect(summary).toMatchObject({ skippedExisting: 1, districtAssigned: 1 });
      const alc = await ALC.findOne({ alcCode: "7101" }).lean();
      expect(alc).toMatchObject({ district: "Nagpur", alcName: "Original" });
      expect(alc?.facebook?.url).toBe("https://www.facebook.com/orig");
    });

    it("never modifies ALCs registered under another district", async () => {
      await commitImport(await analyzeImportFile("a.csv", csv([HEADER, ["1", "", "", "7201", "Wardha Centre", "", "wardha_ig"]]), "skip", { district: "Wardha" }), null);
      const file = csv([HEADER, ["1", "", "", "7201", "Hijacked", "", "hijack_ig"]]);
      const analysis = await analyzeImportFile("dcu.csv", file, "update", dcu);
      expect(analysis.rows[0].outcome).toBe("OTHER_DISTRICT");
      const { summary } = await commitImport(analysis, null);
      expect(summary).toMatchObject({ otherDistrict: 1, updated: 0 });
      expect(await ALC.findOne({ alcCode: "7201" }).lean()).toMatchObject({ district: "Wardha", alcName: "Wardha Centre" });
    });

    it("super admin district only fills rows without one in the file", async () => {
      const file = csv([[...HEADER, "District"], ["1", "", "", "7301", "A", "", "a_ig", "Wardha"], ["2", "", "", "7302", "B", "", "b_ig", ""]]);
      await commitImport(await analyzeImportFile("s.csv", file, "skip", { district: "Nagpur" }), null);
      expect(Object.fromEntries((await ALC.find().lean()).map((a) => [a.alcCode, a.district]))).toEqual({ "7301": "Wardha", "7302": "Nagpur" });
    });
  });

  it("imports centres with only some platforms and reads the YouTube column", async () => {
    const header = ["ALC Code", "ALC Name", "Facebook Link", "Instagram Link", "YouTube Channel"];
    const file = csv([
      header,
      ["8101", "Only YouTube", "", "", "https://youtube.com/@padmavati_infotech?si=lp5haicjjKURQMAv"],
      ["8102", "Only Instagram", "", "only_ig", ""],
      ["8103", "No links", "", "", ""],
    ]);
    const analysis = await analyzeImportFile("partial.csv", file, "skip");
    expect(analysis.columnMapping).toMatchObject({ youtube: "YouTube Channel" });
    const { summary } = await commitImport(analysis, null);
    expect(summary).toMatchObject({ created: 2, invalidRows: 1, youtubeLinks: 1 });
    expect(analysis.rows[0].requiresReview).toBe(false);
    const yt = await ALC.findOne({ alcCode: "8101" }).lean();
    expect(yt?.youtube).toMatchObject({ url: "https://www.youtube.com/@padmavati_infotech", handle: "padmavati_infotech", status: "VALID" });
    expect(yt?.facebook?.status).toBe("MISSING");
    expect((await ALC.findOne({ alcCode: "8102" }).lean())?.instagram?.handle).toBe("only_ig");

    // Update mode: an empty YouTube cell keeps the existing link, a new Instagram value is added.
    const again = csv([header, ["8101", "Only YouTube", "", "new_handle", ""]]);
    await commitImport(await analyzeImportFile("again.csv", again, "update"), null);
    const after = await ALC.findOne({ alcCode: "8101" }).lean();
    expect(after?.youtube?.url).toBe("https://www.youtube.com/@padmavati_infotech");
    expect(after?.instagram?.handle).toBe("new_handle");
  });

  it("rejects files without the required columns or with the wrong type", async () => {
    await expect(analyzeImportFile("x.csv", csv([["Foo", "Bar"], ["1", "2"]]), "skip")).rejects.toThrow(/ALC Code/);
    await expect(analyzeImportFile("x.xlsx", Buffer.from("not a zip"), "skip")).rejects.toThrow(/not a valid Excel/);
    await expect(analyzeImportFile("x.pdf", Buffer.from("%PDF"), "skip")).rejects.toThrow(/Unsupported/);
    await expect(analyzeImportFile("x.csv", csv([HEADER]), "skip")).rejects.toThrow(/no data rows/);
  });
});
