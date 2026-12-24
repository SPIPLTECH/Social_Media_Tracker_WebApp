import { NextResponse, type NextRequest } from "next/server";
import { connectDB } from "@/lib/db";
import { verifySignedValue } from "@/lib/secret-box";
import { connectAlcPage, getConnectConfig, OAUTH_COOKIE } from "@/services/facebook-connect";

export const runtime = "nodejs";

/** Facebook redirects here after the centre approves (or cancels) the Page connection. */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const back = (q: Record<string, string>) => {
    const res = NextResponse.redirect(new URL(`/connect?${new URLSearchParams(q)}`, url.origin));
    res.cookies.set(OAUTH_COOKIE, "", { path: "/api/facebook", maxAge: 0 });
    return res;
  };
  const cfg = getConnectConfig();
  if (!cfg) return back({ error: "not_configured" });
  if (url.searchParams.get("error")) return back({ error: "cancelled" });

  const [state, alcId, expires] = (verifySignedValue(req.cookies.get(OAUTH_COOKIE)?.value) ?? "").split(":");
  const code = url.searchParams.get("code");
  if (!state || !alcId || !code || url.searchParams.get("state") !== state || Number(expires) < Date.now()) return back({ error: "expired" });

  try {
    await connectDB();
    const r = await connectAlcPage(alcId, code, cfg);
    if (r.ok) return back({ status: "connected", page: r.pageName, alc: r.alcCode });
    return back({ error: r.reason === "NO_PAGES" ? "no_pages" : r.reason === "NO_MATCH" ? "no_match" : "alc", alc: r.alcCode ?? "", pages: (r.pages ?? []).join(", ") });
  } catch (err) {
    console.error("[facebook-connect] callback failed", err instanceof Error ? err.message : err);
    return back({ error: "failed" });
  }
}
