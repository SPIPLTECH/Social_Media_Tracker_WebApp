import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { signValue } from "@/lib/secret-box";
import { ALC } from "@/models/ALC";
import { dialogUrl, getConnectConfig, OAUTH_COOKIE } from "@/services/facebook-connect";

export const runtime = "nodejs";

/** Start "Connect Facebook Page" for one ALC: remember who is connecting, then go to Facebook's dialog. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = (q: Record<string, string>) => NextResponse.redirect(new URL(`/connect?${new URLSearchParams(q)}`, url.origin));
  const cfg = getConnectConfig();
  if (!cfg) return back({ error: "not_configured" });

  const code = (url.searchParams.get("alc") ?? "").trim();
  if (!/^[A-Za-z0-9-]{3,20}$/.test(code)) return back({ error: "alc", alc: code });
  await connectDB();
  const alc = await ALC.findOne({ alcCode: new RegExp(`^${code}$`, "i"), isActive: true }, { _id: 1 }).lean();
  if (!alc) return back({ error: "alc", alc: code });

  const state = randomBytes(16).toString("base64url");
  const res = NextResponse.redirect(dialogUrl(cfg, state));
  res.cookies.set(OAUTH_COOKIE, signValue(`${state}:${alc._id}:${Date.now() + 10 * 60_000}`), {
    httpOnly: true,
    secure: url.protocol === "https:",
    sameSite: "lax",
    path: "/api/facebook",
    maxAge: 600,
  });
  return res;
}
