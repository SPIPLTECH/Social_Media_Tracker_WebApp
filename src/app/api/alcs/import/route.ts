import { connectDB } from "@/lib/db";
import { ApiError, assertSameOrigin, handle, ok } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/server";
import { analysisToResponse, analyzeImportFile, commitImport, ImportError, MAX_IMPORT_BYTES } from "@/services/alc-import";

export const runtime = "nodejs";

/**
 * Multipart form fields:
 *   file     - .xlsx or .csv (max 5 MB), or
 *   sheetUrl - link to a Google Sheet shared as "Anyone with the link can view" (first tab, or the tab in the link)
 *   mode     - "skip" (default; existing ALC codes are left unchanged) or "update"
 *   district - district for the imported ALCs. Required for district admins (one of their assigned
 *              districts; applied to every row). Optional for super admins (fills rows without a District column value).
 *   dryRun   - "true" to preview the analysis without writing anything
 */
export const POST = handle(async (req) => {
  assertSameOrigin(req);
  const admin = await requireAdmin(["SUPER_ADMIN", "DISTRICT_ADMIN"]);

  const form = await req.formData().catch(() => null);
  if (!form) throw new ApiError(400, "Send the file (or a Google Sheets link) as multipart form data", "VALIDATION_ERROR");
  const file = form.get("file");
  const sheetUrl = String(form.get("sheetUrl") ?? "").trim();
  let source: { name: string; buffer: Buffer };
  if (file instanceof File) {
    if (file.size > MAX_IMPORT_BYTES) throw new ApiError(413, "File is larger than 5 MB", "FILE_TOO_LARGE");
    source = { name: file.name, buffer: Buffer.from(await file.arrayBuffer()) };
  } else if (sheetUrl) {
    source = await fetchGoogleSheet(sheetUrl);
  } else {
    throw new ApiError(400, "Attach an .xlsx or .csv file, or paste a Google Sheets link", "VALIDATION_ERROR");
  }
  const mode = form.get("mode") === "update" ? "update" : "skip";
  const dryRun = form.get("dryRun") === "true";
  const rawDistrict = String(form.get("district") ?? "").replace(/\s+/g, " ").trim();

  let district: string | null = null;
  let forceDistrict = false;
  let allowedDistricts: string[] | null = null;
  if (admin.role === "DISTRICT_ADMIN") {
    allowedDistricts = admin.assignedDistricts;
    if (!allowedDistricts.length) throw new ApiError(403, "No district is assigned to your account. Ask the super admin to assign one.", "FORBIDDEN");
    const chosen = rawDistrict || (allowedDistricts.length === 1 ? allowedDistricts[0] : "");
    district = allowedDistricts.find((d) => d.toLowerCase() === chosen.toLowerCase()) ?? null;
    if (!district) throw new ApiError(400, `Choose one of your districts: ${allowedDistricts.join(", ")}`, "VALIDATION_ERROR");
    forceDistrict = true;
  } else if (rawDistrict) {
    if (rawDistrict.length > 80) throw new ApiError(400, "District name is too long", "VALIDATION_ERROR");
    district = rawDistrict;
  }

  await connectDB();
  try {
    const analysis = await analyzeImportFile(source.name, source.buffer, mode, { district, forceDistrict, allowedDistricts });
    if (dryRun) return ok({ dryRun: true, batchId: null, ...analysisToResponse(analysis) });
    const { batchId } = await commitImport(analysis, admin, req);
    return ok({ dryRun: false, batchId, ...analysisToResponse(analysis) }, { status: 201 });
  } catch (err) {
    if (err instanceof ImportError) throw new ApiError(422, err.message, "IMPORT_ERROR");
    throw err;
  }
});

const SHEET_RE = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/;

/** Download a publicly shared Google Sheet as CSV. Only docs.google.com links are accepted. */
async function fetchGoogleSheet(url: string): Promise<{ name: string; buffer: Buffer }> {
  const id = url.match(SHEET_RE)?.[1];
  if (!id) throw new ApiError(400, "Paste a Google Sheets link like https://docs.google.com/spreadsheets/d/...", "VALIDATION_ERROR");
  const gid = url.match(/[#&?]gid=(\d+)/)?.[1];
  const exportUrl = `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ""}`;
  let res: Response;
  try {
    res = await fetch(exportUrl, { redirect: "follow", signal: AbortSignal.timeout(20_000), cache: "no-store" });
  } catch {
    throw new ApiError(502, "Could not reach Google Sheets. Try again.", "SHEET_FETCH_FAILED");
  }
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || type.includes("text/html")) {
    throw new ApiError(422, 'Could not read the sheet. Set sharing to "Anyone with the link can view" and try again.', "SHEET_NOT_SHARED");
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_IMPORT_BYTES) throw new ApiError(413, "The sheet is larger than 5 MB", "FILE_TOO_LARGE");
  return { name: `Google Sheet ${id.slice(0, 8)}.csv`, buffer };
}
