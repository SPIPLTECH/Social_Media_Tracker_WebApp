import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session";

/**
 * First-line gate: requests without a valid signed session never reach admin pages or APIs.
 * Route handlers and the admin layout still re-validate the admin against MongoDB.
 */
// The cron endpoint authenticates with CRON_SECRET instead of a session.
const PUBLIC_PATHS = ["/", "/about", "/login", "/privacy", "/terms", "/data-deletion", "/connect", "/partner", "/api/facebook/partner", "/api/facebook/connect", "/api/facebook/callback", "/api/auth/login", "/api/auth/logout", "/api/cron/instagram-sync"];

export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC_PATHS.includes(pathname)) return NextResponse.next();

  const session = await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);
  if (session) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ success: false, error: { code: "UNAUTHORIZED", message: "Please sign in" } }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt|.*\\.(?:png|jpg|jpeg|svg|ico|webp)$).*)"],
};
