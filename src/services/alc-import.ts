import { invalidateCache } from "@/lib/memo-cache";
import { Types } from "mongoose";
import { ALC } from "@/models/ALC";
import { ImportBatch, type ImportRowOutcome } from "@/models/ImportBatch";
import { describeIssue, isUsableLink, normalizeFacebookLink, normalizeInstagramLink, normalizeLink, type NormalizedLink } from "@/lib/social-links";
import { detectSpreadsheetType, parseSpreadsheet, type ParsedSheet, type SpreadsheetType } from "./spreadsheet";
import { profileFromLink } from "./alc-helpers";
import { logAudit, type AuditActor } from "./audit";

/* ───────────────────────── Column mapping ───────────────────────── */

export const IMPORT_FIELDS = ["originalExcelId", "alcCode", "alcName", "district", "memberName", "email", "facebookPageId", "facebook", "instagram", "youtube"] as const;

/** Link columns: the ALC field, the platform and how it is labelled in messages. */
const LINK_COLUMNS = [
  { field: "facebook", platform: "FACEBOOK", label: "Facebook" },
  { field: "instagram", platform: "INSTAGRAM", label: "Instagram" },
  { field: "youtube", platform: "YOUTUBE", label: "YouTube" },
] as const;
type LinkField = (typeof LINK_COLUMNS)[number]["field"];
export type ImportField = (typeof IMPORT_FIELDS)[number];

const HEADER_ALIASES: Record<ImportField, string[]> = {
  originalExcelId: ["id", "srno", "serialno", "sno", "recordid"],
  alcCode: ["alccode", "code", "centrecode", "centercode", "alcno"],
  alcName: ["alcname", "centrename", "centername", "nameofalc", "institutename", "alcnamecentrename"],
  district: ["district", "districtname"],
  memberName: ["name", "membername", "ownername", "contactname", "coordinatorname"],
  email: ["email", "emailid", "emailaddress", "mail"],
  // "Fackbook Link" is misspelled in the original source file.
  facebook: ["facebooklink", "fackbooklink", "facebook", "fb", "fblink", "facebookprofile", "facebookurl", "facebookpagelink", "facebookid"],
  instagram: ["instagramlink", "instagram", "insta", "ig", "instalink", "instagramprofile", "instagramurl", "instagramid"],
  facebookPageId: ["facebookpageid", "fbpageid", "pageid", "facebookpageno", "pageidfacebook"],
  youtube: ["youtube", "youtubelink", "youtubechannel", "youtubechannellink", "youtubeurl", "yt", "ytlink", "ytchannel"],
};

const normHeader = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Facebook Page ID cell: digits only (Excel may show it as 1.35E+15 - then it cannot be trusted). */
function pageIdCell(v: string | null): string | null {
  if (!v || /e\+/i.test(v)) return null;
  const digits = v.replace(/\D/g, "");
  return /^\d{6,25}$/.test(digits) ? digits : null;
}

export function mapColumns(headers: string[]): { mapping: Partial<Record<ImportField, string>>; unmapped: string[] } {
  const mapping: Partial<Record<ImportField, string>> = {};
  const used = new Set<string>();
  for (const field of IMPORT_FIELDS) {
    const hit = headers.find((h) => !used.has(h) && HEADER_ALIASES[field].includes(normHeader(h)));
    if (hit) {
      mapping[field] = hit;
      used.add(hit);
    }
  }
  // Fuzzy fallback for social columns with unusual headers.
  if (!mapping.facebook) {
    const h = headers.find((x) => !used.has(x) && /f[a-z]*c?k?book|^fb/.test(normHeader(x)));
    if (h) (mapping.facebook = h), used.add(h);
  }
  if (!mapping.instagram) {
    const h = headers.find((x) => !used.has(x) && /insta/.test(normHeader(x)));
    if (h) (mapping.instagram = h), used.add(h);
  }
  if (!mapping.youtube) {
    const h = headers.find((x) => !used.has(x) && /youtube|^yt/.test(normHeader(x)));
    if (h) (mapping.youtube = h), used.add(h);
  }
  return { mapping, unmapped: headers.filter((h) => !used.has(h)) };
}

/* ───────────────────────── Row analysis ───────────────────────── */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALC_CODE_RE = /^[A-Za-z0-9-]{3,20}$/;

export function normalizeAlcCode(v: string | null): string | null {
  if (!v) return null;
  let s = v.replace(/\s+/g, "").trim();
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, ""); // numeric cells exported as 14210833.0
  return s || null;
}

const cleanText = (v: string | null) => {
  const s = v?.replace(/\s+/g, " ").trim();
  return s ? s : null;
};

export interface AnalyzedRow {
  rowNumber: number;
  values: Record<string, string | null>;
  originalExcelId: string | null;
  alcCode: string | null;
  alcName: string | null;
  district: string | null;
  memberName: string | null;
  email: string | null;
  facebook: NormalizedLink;
  instagram: NormalizedLink;
  youtube: NormalizedLink;
  facebookPageId: string | null;
  outcome: ImportRowOutcome;
  existingId: Types.ObjectId | null;
  /** Skip mode: existing ALC had no district and receives this row's district. */
  assignDistrict: boolean;
  messages: string[];
  requiresReview: boolean;
}

export interface SharedProfileGroup {
  platform: "FACEBOOK" | "INSTAGRAM";
  dedupeKey: string;
  url: string | null;
  alcCodes: string[];
}

export interface ImportAnalysis {
  fileName: string;
  fileType: SpreadsheetType;
  sheetName: string | null;
  mode: ImportMode;
  district: string | null;
  columnMapping: Partial<Record<ImportField, string>>;
  unmappedColumns: string[];
  rows: AnalyzedRow[];
  sharedProfiles: SharedProfileGroup[];
  summary: ReturnType<typeof summarize>;
}

export type ImportMode = "skip" | "update";

export interface ImportOptions {
  /** District applied to imported rows. */
  district?: string | null;
  /** true: district overrides any District column (district-admin imports). false: fills blanks only. */
  forceDistrict?: boolean;
  /** Districts the importer manages; null = all (super admin). Existing ALCs elsewhere are left untouched. */
  allowedDistricts?: string[] | null;
}

interface ExistingAlc {
  _id: Types.ObjectId;
  alcCode: string;
  district?: string | null;
  facebook?: { dedupeKey?: string | null; url?: string | null } | null;
  instagram?: { dedupeKey?: string | null; url?: string | null } | null;
}

/** Pure analysis of parsed rows against the ALCs already in the database. */
export function analyzeRows(
  parsed: ParsedSheet,
  existing: ExistingAlc[],
  mode: ImportMode,
  options: ImportOptions = {},
): Pick<ImportAnalysis, "columnMapping" | "unmappedColumns" | "rows" | "sharedProfiles"> {
  const allowed = options.allowedDistricts ? new Set(options.allowedDistricts.map((d) => d.toLowerCase())) : null;
  const { mapping, unmapped } = mapColumns(parsed.headers);
  if (!mapping.alcCode) throw new ImportError(`Could not find an "ALC Code" column. Found columns: ${parsed.headers.join(", ")}`);
  if (!mapping.alcName) throw new ImportError(`Could not find an "ALC Name" column. Found columns: ${parsed.headers.join(", ")}`);

  const get = (values: Record<string, string | null>, f: ImportField) => (mapping[f] ? values[mapping[f]!] ?? null : null);
  const existingByCode = new Map(existing.map((e) => [e.alcCode.toUpperCase(), e]));
  const seenCodes = new Map<string, number>();

  const rows: AnalyzedRow[] = parsed.rows.map(({ rowNumber, values }) => {
    const messages: string[] = [];
    const alcCode = normalizeAlcCode(get(values, "alcCode"));
    const alcName = cleanText(get(values, "alcName"));
    const rawEmail = cleanText(get(values, "email"));
    let email: string | null = null;
    if (rawEmail && EMAIL_RE.test(rawEmail)) email = rawEmail.toLowerCase();
    else if (rawEmail && rawEmail.toLowerCase() !== "anonymous") messages.push(`Email "${rawEmail}" is not a valid address - not stored`);

    const links = {
      facebook: normalizeFacebookLink(get(values, "facebook")),
      instagram: normalizeInstagramLink(get(values, "instagram")),
      youtube: normalizeLink("YOUTUBE", get(values, "youtube")),
    } satisfies Record<LinkField, NormalizedLink>;
    // A platform left empty is fine (it can be added later); only report problems with values that were given.
    for (const { field, label } of LINK_COLUMNS) {
      for (const i of links[field].issues) if (i !== "TRACKING_PARAMS_REMOVED" && i !== "MISSING") messages.push(`${label}: ${describeIssue(i)}`);
    }
    const hasLink = LINK_COLUMNS.some(({ field }) => isUsableLink(links[field]));

    const fileDistrict = cleanText(get(values, "district"));
    const district = options.forceDistrict ? options.district ?? null : fileDistrict ?? options.district ?? null;
    let assignDistrict = false;

    let outcome: ImportRowOutcome;
    let existingId: Types.ObjectId | null = null;
    if (!alcCode) {
      outcome = "INVALID_ROW";
      messages.unshift("Missing ALC code - row not imported");
    } else if (!ALC_CODE_RE.test(alcCode)) {
      outcome = "INVALID_ROW";
      messages.unshift(`ALC code "${alcCode}" has an invalid format - row not imported`);
    } else if (!alcName) {
      outcome = "INVALID_ROW";
      messages.unshift("Missing ALC name - row not imported");
    } else if (seenCodes.has(alcCode.toUpperCase())) {
      outcome = "DUPLICATE_IN_FILE";
      messages.unshift(`Duplicate ALC code - first seen on row ${seenCodes.get(alcCode.toUpperCase())}; this row was not imported`);
    } else {
      seenCodes.set(alcCode.toUpperCase(), rowNumber);
      const ex = existingByCode.get(alcCode.toUpperCase());
      if (ex && allowed && ex.district && !allowed.has(ex.district.toLowerCase())) {
        outcome = "OTHER_DISTRICT";
        messages.unshift(`ALC code is registered under ${ex.district} district - not changed`);
      } else if (ex) {
        existingId = ex._id;
        outcome = mode === "update" ? "UPDATED" : "SKIPPED_EXISTING";
        if (mode === "skip") {
          assignDistrict = !ex.district && !!district;
          messages.unshift(
            assignDistrict ? `ALC code already exists - district set to ${district}, other data unchanged` : "ALC code already exists - skipped (existing record unchanged)",
          );
        }
      } else {
        outcome = "CREATED";
      }
    }
    // New or updated centres need at least one usable social link.
    if ((outcome === "CREATED" || outcome === "UPDATED") && !hasLink) {
      outcome = "INVALID_ROW";
      messages.unshift("No usable social media link (Facebook, Instagram or YouTube) - row not imported");
    }

    return {
      rowNumber,
      values,
      originalExcelId: cleanText(get(values, "originalExcelId")),
      alcCode,
      alcName,
      district,
      assignDistrict,
      memberName: cleanText(get(values, "memberName")),
      email,
      ...links,
      facebookPageId: pageIdCell(get(values, "facebookPageId")),
      outcome,
      existingId,
      messages,
      requiresReview: false,
    };
  });

  // Duplicate codes (e.g. a member re-submitted the form): the first row is kept, but each link is
  // taken from whichever submission has the best one, preferring the later row on a tie.
  const linkScore = (l: AnalyzedRow["facebook"]) => (l.status === "VALID" ? 3 : l.status === "NEEDS_REVIEW" ? 2 : l.url ? 1 : 0);
  const keptByCode = new Map(rows.filter((r) => r.alcCode && r.outcome !== "INVALID_ROW" && r.outcome !== "DUPLICATE_IN_FILE").map((r) => [r.alcCode!.toUpperCase(), r]));
  for (const dup of rows) {
    if (dup.outcome !== "DUPLICATE_IN_FILE") continue;
    const kept = keptByCode.get(dup.alcCode!.toUpperCase());
    if (!kept) continue;
    for (const { field, label } of LINK_COLUMNS) {
      if (linkScore(dup[field]) < linkScore(kept[field])) continue;
      kept[field] = dup[field];
      kept.messages = kept.messages.filter((m) => !m.startsWith(`${label}: `));
      for (const i of dup[field].issues) if (i !== "TRACKING_PARAMS_REMOVED" && i !== "MISSING") kept.messages.push(`${label}: ${describeIssue(i)}`);
    }
    dup.messages[0] = `Duplicate ALC code - merged into row ${kept.rowNumber} (best links kept)`;
  }

  // Shared-profile detection across the file and the existing database.
  const accepted = rows.filter((r) => r.outcome === "CREATED" || r.outcome === "UPDATED" || r.outcome === "SKIPPED_EXISTING");
  const acceptedCodes = new Set(accepted.map((r) => r.alcCode!.toUpperCase()));
  const sharedProfiles: SharedProfileGroup[] = [];
  for (const [platform, field] of [["FACEBOOK", "facebook"], ["INSTAGRAM", "instagram"]] as const) {
    const groups = new Map<string, { url: string | null; codes: Set<string> }>();
    const add = (key: string | null | undefined, url: string | null | undefined, code: string) => {
      if (!key) return;
      const g = groups.get(key) ?? { url: url ?? null, codes: new Set<string>() };
      g.codes.add(code);
      groups.set(key, g);
    };
    // Rows in "skip" mode keep their existing DB links; use the DB values for those.
    for (const r of accepted) {
      if (r.outcome === "SKIPPED_EXISTING") continue;
      add(r[field].dedupeKey, r[field].url, r.alcCode!);
    }
    for (const e of existing) {
      const isUpdatedNow = acceptedCodes.has(e.alcCode.toUpperCase()) && mode === "update";
      if (!isUpdatedNow) add(e[field]?.dedupeKey, e[field]?.url, e.alcCode);
    }
    for (const [key, g] of groups) {
      if (g.codes.size > 1) sharedProfiles.push({ platform, dedupeKey: key, url: g.url, alcCodes: [...g.codes].sort() });
    }
  }

  const sharedByCode = new Map<string, string[]>();
  for (const g of sharedProfiles) {
    for (const code of g.alcCodes) {
      const others = g.alcCodes.filter((c) => c !== code);
      const label = g.platform === "FACEBOOK" ? "Facebook" : "Instagram";
      sharedByCode.set(code, [...(sharedByCode.get(code) ?? []), `${label} profile is shared with ALC ${others.join(", ")}`]);
    }
  }

  for (const r of rows) {
    const shared = r.alcCode && r.outcome !== "SKIPPED_EXISTING" ? sharedByCode.get(r.alcCode) ?? [] : [];
    r.messages.push(...shared);
    r.requiresReview =
      r.outcome === "INVALID_ROW" ||
      r.outcome === "OTHER_DISTRICT" ||
      // Empty platforms are allowed; a link that was given but cannot be used needs a look.
      (r.outcome !== "SKIPPED_EXISTING" && (LINK_COLUMNS.some(({ field }) => r[field].status === "NEEDS_REVIEW" || r[field].status === "INVALID") || shared.length > 0));
  }

  return { columnMapping: mapping, unmappedColumns: unmapped, rows, sharedProfiles };
}

export function summarize(rows: AnalyzedRow[], sharedProfiles: SharedProfileGroup[]) {
  const applied = rows.filter((r) => r.outcome === "CREATED" || r.outcome === "UPDATED");
  const count = (list: AnalyzedRow[], pred: (r: AnalyzedRow) => boolean) => list.filter(pred).length;
  const sharedCodes = new Set(sharedProfiles.flatMap((g) => g.alcCodes));
  return {
    totalRows: rows.length,
    created: count(rows, (r) => r.outcome === "CREATED"),
    updated: count(rows, (r) => r.outcome === "UPDATED"),
    skippedExisting: count(rows, (r) => r.outcome === "SKIPPED_EXISTING"),
    duplicateCodesInFile: count(rows, (r) => r.outcome === "DUPLICATE_IN_FILE"),
    invalidRows: count(rows, (r) => r.outcome === "INVALID_ROW"),
    otherDistrict: count(rows, (r) => r.outcome === "OTHER_DISTRICT"),
    districtAssigned: count(rows, (r) => r.assignDistrict),
    invalidFacebook: count(applied, (r) => r.facebook.status === "INVALID"),
    invalidInstagram: count(applied, (r) => r.instagram.status === "INVALID"),
    facebookNeedsReview: count(applied, (r) => r.facebook.status === "NEEDS_REVIEW"),
    instagramNeedsReview: count(applied, (r) => r.instagram.status === "NEEDS_REVIEW"),
    missingFacebook: count(applied, (r) => r.facebook.status === "MISSING"),
    missingInstagram: count(applied, (r) => r.instagram.status === "MISSING"),
    missingMemberName: count(applied, (r) => !r.memberName),
    missingEmail: count(applied, (r) => !r.email),
    missingDistrict: count(applied, (r) => !r.district),
    sharedProfileRecords: count(applied, (r) => !!r.alcCode && sharedCodes.has(r.alcCode)),
    youtubeLinks: count(applied, (r) => isUsableLink(r.youtube)),
    requiresReview: count(rows, (r) => r.requiresReview),
  };
}

/* ───────────────────────── Orchestration ───────────────────────── */

export class ImportError extends Error {}

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 10000;

export async function analyzeImportFile(fileName: string, buffer: Buffer, mode: ImportMode, options: ImportOptions = {}): Promise<ImportAnalysis> {
  if (buffer.length === 0) throw new ImportError("The uploaded file is empty");
  if (buffer.length > MAX_IMPORT_BYTES) throw new ImportError("File is larger than 5 MB");
  let fileType: SpreadsheetType;
  let parsed: ParsedSheet;
  try {
    fileType = detectSpreadsheetType(fileName, buffer);
    parsed = parseSpreadsheet(buffer, fileType);
  } catch (err) {
    throw new ImportError(err instanceof Error ? err.message : "Could not read the file");
  }
  if (parsed.rows.length === 0) throw new ImportError("The file has a header row but no data rows");
  if (parsed.rows.length > MAX_IMPORT_ROWS) throw new ImportError(`The file has more than ${MAX_IMPORT_ROWS} rows`);

  const existing = await ALC.find({}, { alcCode: 1, district: 1, "facebook.dedupeKey": 1, "facebook.url": 1, "instagram.dedupeKey": 1, "instagram.url": 1 }).lean<ExistingAlc[]>();
  const result = analyzeRows(parsed, existing, mode, options);
  return { fileName, fileType, sheetName: parsed.sheetName, mode, district: options.district ?? null, ...result, summary: summarize(result.rows, result.sharedProfiles) };
}

/** Persist an analysed import. Every source row is recorded in the ImportBatch, imported or not. */
export async function commitImport(analysis: ImportAnalysis, actor: AuditActor | null, request?: Request | null) {
  invalidateCache();
  const batchId = new Types.ObjectId();
  const now = new Date();
  const actorId = actor ? new Types.ObjectId(String(actor._id)) : null;

  // Creates
  const toCreate = analysis.rows.filter((r) => r.outcome === "CREATED");
  if (toCreate.length) {
    const docs = toCreate.map((r) => ({
      _id: new Types.ObjectId(),
      originalExcelId: r.originalExcelId,
      alcCode: r.alcCode!,
      alcName: r.alcName!,
      district: r.district,
      memberName: r.memberName,
      email: r.email,
      facebook: profileFromLink(r.facebook, "IMPORT"),
      instagram: profileFromLink(r.instagram, "IMPORT"),
      youtube: profileFromLink(r.youtube, "IMPORT"),
      facebookPageId: r.facebookPageId,
      isActive: true,
      originalImport: { batchId, fileName: analysis.fileName, rowNumber: r.rowNumber, importedAt: now, values: r.values },
      lastImportBatchId: batchId,
      createdBy: actorId,
      updatedBy: actorId,
    }));
    docs.forEach((d, i) => ((toCreate[i] as AnalyzedRow & { createdId?: Types.ObjectId }).createdId = d._id));
    try {
      await ALC.insertMany(docs, { ordered: false });
    } catch (err) {
      // A concurrent import may have inserted the same code; report those rows instead of failing the batch.
      const writeErrors: { index: number; errmsg?: string }[] = (err as { writeErrors?: { index: number; errmsg?: string }[] }).writeErrors ?? [];
      if (!writeErrors.length) throw err;
      for (const we of writeErrors) {
        const row = toCreate[we.index];
        row.outcome = "INVALID_ROW";
        row.requiresReview = true;
        row.messages.unshift(`Could not be saved: ${we.errmsg?.includes("E11000") ? "ALC code already exists" : we.errmsg ?? "write error"}`);
        (row as AnalyzedRow & { createdId?: Types.ObjectId }).createdId = undefined;
      }
    }
  }

  // Skip mode: fill in the district on existing ALCs that had none.
  for (const r of analysis.rows.filter((x) => x.assignDistrict && x.existingId)) {
    const res = await ALC.updateOne({ _id: r.existingId, district: null }, { $set: { district: r.district, lastImportBatchId: batchId, updatedBy: actorId } });
    if (res.modifiedCount) {
      await logAudit({ action: "ALC_UPDATED", actor, entityType: "ALC", entityId: r.existingId, changes: [{ field: "district", from: null, to: r.district }], metadata: { importBatchId: String(batchId) }, request });
    }
  }

  // Updates (mode = "update"): refresh imported data but never overwrite admin-edited links.
  for (const r of analysis.rows.filter((x) => x.outcome === "UPDATED" && x.existingId)) {
    const current = await ALC.findById(r.existingId).lean();
    if (!current) continue;
    const set: Record<string, unknown> = { alcName: r.alcName, lastImportBatchId: batchId, updatedBy: actorId };
    if (r.originalExcelId) set.originalExcelId = r.originalExcelId;
    if (r.district) set.district = r.district;
    if (r.memberName) set.memberName = r.memberName;
    if (r.email) set.email = r.email;
    if (r.facebookPageId) set.facebookPageId = r.facebookPageId;
    for (const { field, label } of LINK_COLUMNS) {
      // An empty cell never wipes a link that is already there.
      if (r[field].status === "MISSING") continue;
      if (current[field]?.source === "ADMIN") {
        r.messages.push(`${label} link kept - it was edited by an admin`);
      } else if (current[field]?.raw !== r[field].raw) {
        set[field] = profileFromLink(r[field], "IMPORT");
        if (field === "instagram") set.instagramSync = { status: "PENDING" };
        if (field === "youtube") set.youtubeSync = { status: "PENDING" };
      }
    }
    const changes = Object.entries(set)
      .filter(([k]) => !["lastImportBatchId", "updatedBy", "instagramSync", "youtubeSync"].includes(k))
      .map(([k, v]) => ({ field: k, from: (current as Record<string, unknown>)[k] ?? null, to: v }))
      .filter((c) => JSON.stringify(c.from) !== JSON.stringify(c.to));
    await ALC.updateOne({ _id: r.existingId }, { $set: set });
    if (changes.length) {
      await logAudit({ action: "ALC_UPDATED", actor, entityType: "ALC", entityId: r.existingId, changes, metadata: { importBatchId: String(batchId) }, request });
    }
  }

  const summary = summarize(analysis.rows, analysis.sharedProfiles);
  const batch = await ImportBatch.create({
    _id: batchId,
    fileName: analysis.fileName,
    fileType: analysis.fileType,
    sheetName: analysis.sheetName,
    mode: analysis.mode,
    district: analysis.district,
    status: "COMPLETED",
    columnMapping: analysis.columnMapping,
    unmappedColumns: analysis.unmappedColumns,
    summary,
    sharedProfiles: analysis.sharedProfiles,
    rows: analysis.rows.map((r) => ({
      rowNumber: r.rowNumber,
      originalExcelId: r.originalExcelId,
      alcCode: r.alcCode,
      alcName: r.alcName,
      outcome: r.outcome,
      alcId: (r as AnalyzedRow & { createdId?: Types.ObjectId }).createdId ?? r.existingId ?? null,
      facebookStatus: r.facebook.status,
      instagramStatus: r.instagram.status,
      youtubeStatus: r.youtube.status,
      messages: r.messages,
      requiresReview: r.requiresReview,
      values: r.values,
    })),
    importedBy: actorId,
    importedByEmail: actor?.email ?? null,
  });

  await logAudit({
    action: "ALC_IMPORT",
    actor,
    entityType: "ImportBatch",
    entityId: batchId,
    metadata: { fileName: analysis.fileName, mode: analysis.mode, summary },
    request,
  });

  return { batchId: String(batch._id), summary };
}

/** Serialisable view of an analysis for API responses and previews. */
export function analysisToResponse(a: ImportAnalysis) {
  return {
    fileName: a.fileName,
    fileType: a.fileType,
    sheetName: a.sheetName,
    mode: a.mode,
    district: a.district,
    columnMapping: a.columnMapping,
    unmappedColumns: a.unmappedColumns,
    summary: a.summary,
    sharedProfiles: a.sharedProfiles,
    rows: a.rows.map((r) => ({
      rowNumber: r.rowNumber,
      originalExcelId: r.originalExcelId,
      alcCode: r.alcCode,
      alcName: r.alcName,
      outcome: r.outcome,
      facebookStatus: r.facebook.status,
      facebookUrl: r.facebook.url,
      instagramStatus: r.instagram.status,
      instagramUrl: r.instagram.url,
      youtubeUrl: r.youtube.url,
      messages: r.messages,
      requiresReview: r.requiresReview,
    })),
  };
}
