import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { linkPartnerPage, requestPartnerAccess } from "@/services/facebook-partner";

export const runtime = "nodejs";

/** "I've shared my Page": check that the centre's Page was shared with our business and link it. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = (url.searchParams.get("alc") ?? "").trim();
  const back = (q: Record<string, string>) => NextResponse.redirect(new URL(`/partner?${new URLSearchParams({ alc: code, ...q })}`, url.origin));
  if (!/^[A-Za-z0-9-]{3,20}$/.test(code)) return back({ result: "ALC_NOT_FOUND" });
  await connectDB();
  const pageId = url.searchParams.get("pageId");
  if (pageId) {
    const r = await requestPartnerAccess(code, pageId);
    return back({ result: r.status, ...("pageName" in r ? { page: r.pageName } : {}) });
  }
  const chosen = url.searchParams.get("page");
  const r = await linkPartnerPage(code, { chosenPageId: chosen && /^\d{5,25}$/.test(chosen) ? chosen : null });
  if (r.status === "CHOOSE") return back({ result: r.status, choices: JSON.stringify(r.pages.slice(0, 20)) });
  return back({ result: r.status, ...("pageName" in r ? { page: r.pageName } : {}) });
}
