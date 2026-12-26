import { connectDB } from "@/lib/db";
import { handle } from "@/lib/api";
import { alcScope, requireAdmin } from "@/lib/auth/server";
import { describeIssue, type LinkIssue } from "@/lib/social-links";
import { listAlcQuerySchema } from "@/lib/validation/alc";
import { ALC } from "@/models/ALC";
import { buildAlcFilter } from "@/services/alc-query";
import { profileNeedsReview } from "@/services/alc-helpers";
import { buildSpreadsheet } from "@/services/spreadsheet";

export const runtime = "nodejs";

/** Export the ALC list (respecting the same filters as the list view) as .xlsx or .csv. */
export const GET = handle(async (req) => {
  const admin = await requireAdmin();
  const params = new URL(req.url).searchParams;
  const format = params.get("format") === "csv" ? "csv" : "xlsx";
  const query = listAlcQuerySchema.parse({ ...Object.fromEntries(params), page: 1, pageSize: 100 });
  await connectDB();

  const { filter, shared } = await buildAlcFilter(query, alcScope(admin));
  const fb = new Set(shared.facebook);
  const ig = new Set(shared.instagram);
  const docs = await ALC.find(filter).sort({ [query.sort]: query.order === "asc" ? 1 : -1, _id: 1 }).collation({ locale: "en", strength: 2 }).lean();

  const issues = (list: string[] | undefined) =>
    (list ?? []).filter((i) => i !== "TRACKING_PARAMS_REMOVED").map((i) => describeIssue(i as LinkIssue)).join("; ");
  const originalValue = (values: unknown, ...keys: string[]) => {
    const v = (values ?? {}) as Record<string, string | null>;
    const key = Object.keys(v).find((k) => keys.includes(k.toLowerCase().replace(/[^a-z]/g, "")));
    return key ? v[key] ?? "" : "";
  };

  const rows = docs.map((d) => ({
    "ALC Code": d.alcCode,
    "ALC Name": d.alcName,
    District: d.district ?? "",
    "Facebook URL": d.facebook?.url ?? "",
    "Facebook Status": d.facebook?.status ?? "MISSING",
    "Facebook Issues": issues(d.facebook?.issues),
    "Facebook Shared With Another ALC": d.facebook?.dedupeKey && fb.has(d.facebook.dedupeKey) ? "Yes" : "No",
    "Instagram URL": d.instagram?.url ?? "",
    "Instagram Status": d.instagram?.status ?? "MISSING",
    "Instagram Issues": issues(d.instagram?.issues),
    "Instagram Shared With Another ALC": d.instagram?.dedupeKey && ig.has(d.instagram.dedupeKey) ? "Yes" : "No",
    "YouTube URL": d.youtube?.url ?? "",
    "YouTube Status": d.youtube?.status ?? "MISSING",
    "Requires Review": profileNeedsReview(d.facebook, fb) || profileNeedsReview(d.instagram, ig) ? "Yes" : "No",
    Active: d.isActive ? "Yes" : "No",
    "Original Excel ID": d.originalExcelId ?? "",
    "Original Facebook Value": originalValue(d.originalImport?.values, "fackbooklink", "facebooklink", "facebook"),
    "Original Instagram Value": originalValue(d.originalImport?.values, "instagramlink", "instagram"),
    "Original YouTube Value": originalValue(d.originalImport?.values, "youtubelink", "youtubechannel", "youtube"),
  }));

  const body = buildSpreadsheet(rows.length ? rows : [{ "ALC Code": "", "ALC Name": "" }], format, "ALCs");
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="alcs-${stamp}.${format}"`,
      "Cache-Control": "no-store",
    },
  });
});
