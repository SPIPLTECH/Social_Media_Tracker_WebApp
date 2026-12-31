import { connectDB } from "@/lib/db";
import { handle } from "@/lib/api";
import { alcScope, requireAdmin } from "@/lib/auth/server";
import { formatDay } from "@/lib/dates";
import { trackingQuerySchema } from "@/lib/validation/tracking";
import { getDailyTracking, type DayStatus, type RowStatus } from "@/services/tracking";
import { buildSpreadsheet } from "@/services/spreadsheet";

export const runtime = "nodejs";

const LABEL: Record<DayStatus, string> = {
  POSTED: "Posted",
  NO_HASHTAG: "Posted without campaign hashtag",
  NO_POST_YET: "No post yet",
  NOT_POSTED: "Not posted",
  NOT_TRACKABLE: "Can't see profile (private / not found)",
  NOT_CONNECTED: "Facebook Page not connected",
  NOT_CHECKED: "No post yet",
  UNAVAILABLE: "Profile unavailable",
  NO_ACCOUNT: "No account",
  FUTURE: "-",
};
const SHORT: Record<DayStatus, string> = { POSTED: "Y", NO_HASHTAG: "#", NO_POST_YET: "N", NOT_POSTED: "N", NOT_TRACKABLE: "?", NOT_CONNECTED: "?", NOT_CHECKED: "N", UNAVAILABLE: "U", NO_ACCOUNT: "-", FUTURE: "" };
const ROW: Record<RowStatus, string> = { POSTED: "Posted", NOT_POSTED: "Not posted", TO_CHECK: "To check", NO_DATA: "-" };

export const GET = handle(async (req) => {
  const admin = await requireAdmin();
  const params = new URL(req.url).searchParams;
  const format = params.get("format") === "csv" ? "csv" : "xlsx";
  const query = trackingQuerySchema.parse({ ...Object.fromEntries(params), page: 1, pageSize: 100 });
  await connectDB();
  const data = await getDailyTracking(query, alcScope(admin));

  const source = (s: "API" | "MANUAL" | null, by?: string | null) => (s === "API" ? "Automatic" : s === "MANUAL" ? `Checked by ${by ?? ""}` : "");
  const rows = data.allItems.map((r) => {
    const row: Record<string, string | number | null> = {
      "ALC Code": r.alcCode,
      "ALC Name": r.alcName,
      District: r.district ?? "",
      [`Overall ${formatDay(data.date)}`]: ROW[r.status],
      "Instagram Username": r.instagram.handle ?? "",
      Instagram: LABEL[r.instagram.status],
      "Instagram Source": source(r.instagram.source, r.instagram.manual?.checkedByEmail),
      "Instagram Posts": r.instagram.posts.length || (r.instagram.status === "POSTED" ? 1 : 0),
      Reels: r.instagram.posts.filter((p) => p.productType === "REELS").length,
      Likes: r.instagram.posts.reduce((n, p) => n + (p.likeCount ?? 0), 0),
      Comments: r.instagram.posts.reduce((n, p) => n + (p.commentsCount ?? 0), 0),
      "Instagram Post Links": [...r.instagram.posts.map((p) => p.permalink), r.instagram.manual?.postUrl].filter(Boolean).join(" "),
      Facebook: LABEL[r.facebook.status],
      "Facebook Source": source(r.facebook.source, r.facebook.manual?.checkedByEmail),
      "Facebook Posts": r.facebook.posts.length || (r.facebook.status === "POSTED" ? 1 : 0),
      "Facebook Likes": r.facebook.posts.reduce((n, p) => n + (p.likeCount ?? 0), 0),
      "Facebook Post Links": [...r.facebook.posts.map((p) => p.permalink), r.facebook.manual?.postUrl].filter(Boolean).join(" "),
    };
    // Last 7 days as "IG/FB" with Y = posted, N = not posted, ? = not connected / personal account, U = unavailable.
    for (const d of r.week) row[formatDay(d.day, { day: "numeric", month: "short" })] = `${SHORT[d.instagram]}/${SHORT[d.facebook]}`;
    return row;
  });

  const body = buildSpreadsheet(rows.length ? rows : [{ "ALC Code": "", "ALC Name": "" }], format, "Daily tracking");
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="daily-tracking-${data.date}.${format}"`,
      "Cache-Control": "no-store",
    },
  });
});
