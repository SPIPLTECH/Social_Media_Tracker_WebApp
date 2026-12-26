import { invalidateCache } from "@/lib/memo-cache";
import { Types } from "mongoose";
import { ALC } from "@/models/ALC";
import { encryptSecret } from "@/lib/secret-box";
import { pageRef } from "./facebook-graph-sync";
import { logAudit } from "./audit";

/**
 * "Connect Facebook Page": the centre signs in with Facebook (official OAuth) and grants
 * pages_show_list + pages_read_engagement for its Page. We keep only that Page's long-lived Page
 * access token (encrypted) and use it to read the Page's own posts - no scraping, no PPCA needed.
 *
 * Settings: FB_APP_ID, FB_APP_SECRET, optional FB_LOGIN_CONFIG_ID (Facebook Login for Business
 * configuration) and FB_REDIRECT_URI (defaults to NEXT_PUBLIC_APP_URL + /api/facebook/callback).
 */

export const CONNECT_SCOPES = ["pages_show_list", "pages_read_engagement"];

/** Short-lived signed cookie holding the OAuth state while the centre is on Facebook. */
export const OAUTH_COOKIE = "fb_connect";

export interface ConnectConfig {
  appId: string;
  appSecret: string;
  configId: string | null;
  redirectUri: string;
  version: string;
}

export function getConnectConfig(): ConnectConfig | null {
  const appId = process.env.FB_APP_ID?.trim();
  const appSecret = process.env.FB_APP_SECRET?.trim();
  if (!appId || !appSecret) return null;
  const base = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
  return {
    appId,
    appSecret,
    configId: process.env.FB_LOGIN_CONFIG_ID?.trim() || null,
    redirectUri: process.env.FB_REDIRECT_URI?.trim() || `${base}/api/facebook/callback`,
    version: process.env.META_GRAPH_API_VERSION?.trim() || "v23.0",
  };
}

/** Facebook's OAuth dialog. Business apps use a Login for Business configuration; others pass scopes. */
export function dialogUrl(cfg: ConnectConfig, state: string): string {
  const params = new URLSearchParams({ client_id: cfg.appId, redirect_uri: cfg.redirectUri, state, response_type: "code" });
  if (cfg.configId) params.set("config_id", cfg.configId);
  else params.set("scope", CONNECT_SCOPES.join(","));
  return `https://www.facebook.com/${cfg.version}/dialog/oauth?${params.toString()}`;
}

async function graph<T>(cfg: ConnectConfig, path: string, params: Record<string, string>, fetchImpl: typeof fetch): Promise<T> {
  const res = await fetchImpl(`https://graph.facebook.com/${cfg.version}/${path}?${new URLSearchParams(params).toString()}`, { signal: AbortSignal.timeout(15000), cache: "no-store" });
  const body = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!res.ok || !body || body.error) throw new Error(body?.error?.message ?? `Facebook returned HTTP ${res.status}`);
  return body;
}

export interface ConnectedPage {
  id: string;
  name: string;
  username?: string;
  access_token: string;
}

/** code -> short-lived user token -> long-lived user token -> the user's Pages with long-lived Page tokens. */
export async function pagesFromCode(cfg: ConnectConfig, code: string, fetchImpl: typeof fetch = fetch): Promise<ConnectedPage[]> {
  const short = await graph<{ access_token: string }>(cfg, "oauth/access_token", { client_id: cfg.appId, client_secret: cfg.appSecret, redirect_uri: cfg.redirectUri, code }, fetchImpl);
  const long = await graph<{ access_token: string }>(
    cfg,
    "oauth/access_token",
    { grant_type: "fb_exchange_token", client_id: cfg.appId, client_secret: cfg.appSecret, fb_exchange_token: short.access_token },
    fetchImpl,
  );
  const pages = await graph<{ data?: ConnectedPage[] }>(cfg, "me/accounts", { fields: "id,name,username,access_token", limit: "100", access_token: long.access_token }, fetchImpl);
  const listed = (pages.data ?? []).filter((p) => p.id && p.access_token);
  if (listed.length) return listed;

  // Pages managed through a Business portfolio (not a direct Page role) are not listed by me/accounts.
  // The token itself says which Pages were chosen in the dialog (granular scopes); fetch those directly.
  const debug = await graph<{ data?: { granular_scopes?: { scope: string; target_ids?: string[] }[] } }>(
    cfg,
    "debug_token",
    { input_token: long.access_token, access_token: `${cfg.appId}|${cfg.appSecret}` },
    fetchImpl,
  );
  const ids = new Set((debug.data?.granular_scopes ?? []).filter((g) => g.scope === "pages_show_list" || g.scope === "pages_read_engagement").flatMap((g) => g.target_ids ?? []));
  const found: ConnectedPage[] = [];
  for (const id of ids) {
    try {
      const p = await graph<ConnectedPage>(cfg, id, { fields: "id,name,username,access_token", access_token: long.access_token }, fetchImpl);
      if (p.id && p.access_token) found.push(p);
    } catch {
      // the user can see this Page but cannot get its token; skip it
    }
  }
  return found;
}

/** The Page that matches the ALC's registered Facebook link (by Page id or username), or null. */
export function matchPage(pages: ConnectedPage[], links: (string | null | undefined)[]): ConnectedPage | null {
  const refs = new Set(links.map((l) => pageRef(l)?.toLowerCase()).filter((r): r is string => !!r));
  return pages.find((p) => refs.has(p.id) || (p.username && refs.has(p.username.toLowerCase()))) ?? null;
}

export type ConnectResult =
  | { ok: true; pageName: string; alcCode: string }
  | { ok: false; reason: "NO_PAGES" | "NO_MATCH" | "ALC_NOT_FOUND"; pages?: string[]; alcCode?: string };

/** Finish the OAuth flow for one ALC: store the matching Page's token (encrypted). */
export async function connectAlcPage(alcId: string, code: string, cfg: ConnectConfig, fetchImpl: typeof fetch = fetch): Promise<ConnectResult> {
  invalidateCache();
  const alc = await ALC.findById(alcId, { alcCode: 1, "facebook.url": 1, "facebook.resolvedUrl": 1 }).lean();
  if (!alc) return { ok: false, reason: "ALC_NOT_FOUND" };
  const pages = await pagesFromCode(cfg, code, fetchImpl);
  if (!pages.length) return { ok: false, reason: "NO_PAGES", alcCode: alc.alcCode };
  // New-style Pages show a profile id in their link (profile.php?id=...) that differs from the Page id Meta
  // returns, so a link match is not always possible. If the centre chose exactly one Page in Facebook's
  // dialog, that Page is used; with several Pages one must match the registered link.
  const matched = matchPage(pages, [alc.facebook?.url, alc.facebook?.resolvedUrl]);
  const page = matched ?? (pages.length === 1 ? pages[0] : null);
  if (!page) return { ok: false, reason: "NO_MATCH", pages: pages.map((p) => p.name), alcCode: alc.alcCode };

  await ALC.updateOne(
    { _id: alc._id },
    {
      $set: {
        facebookConnection: { pageId: page.id, pageName: page.name, tokenEnc: encryptSecret(page.access_token), status: "CONNECTED", connectedAt: new Date(), error: null },
        // Re-check soon with the new access.
        facebookSync: { status: "PENDING" },
      },
    },
  );
  await logAudit({ action: "ALC_UPDATED", actorEmail: "facebook-connect", entityType: "ALC", entityId: new Types.ObjectId(alcId), metadata: { alcCode: alc.alcCode, facebookPage: page.name, facebookPageId: page.id, matchedRegisteredLink: !!matched } });
  return { ok: true, pageName: page.name, alcCode: alc.alcCode };
}
