import { createHmac } from "node:crypto";

/**
 * Minimal client for Meta's official Graph API: Instagram Business Discovery.
 * Reads public posts of *other* Instagram Business/Creator accounts by username, using our own
 * Instagram professional account's token. Personal accounts are not available through the API.
 */

export interface MetaConfig {
  token: string;
  igUserId: string;
  version: string;
  appSecret: string | null;
}

export function getMetaConfig(): MetaConfig | null {
  const token = process.env.META_ACCESS_TOKEN?.trim();
  const igUserId = process.env.META_IG_BUSINESS_ACCOUNT_ID?.trim();
  if (!token || !igUserId) return null;
  return {
    token,
    igUserId,
    version: process.env.META_GRAPH_API_VERSION?.trim() || "v23.0",
    appSecret: process.env.META_APP_SECRET?.trim() || null,
  };
}

export interface DiscoveredMedia {
  id: string;
  timestamp: string;
  media_type?: string;
  media_product_type?: string;
  permalink?: string;
  caption?: string;
  like_count?: number;
  comments_count?: number;
  view_count?: number;
}

export interface DiscoveredAccount {
  username: string;
  name?: string;
  followers_count?: number;
  media_count?: number;
  media: DiscoveredMedia[];
}

export type MetaErrorKind = "NOT_PROFESSIONAL" | "RATE_LIMIT" | "AUTH" | "ERROR";

export type DiscoveryResult =
  | { ok: true; account: DiscoveredAccount; usage: AppUsage | null }
  | { ok: false; kind: MetaErrorKind; message: string; code?: number; subcode?: number; usage: AppUsage | null };

export interface AppUsage {
  call_count?: number;
  total_cputime?: number;
  total_time?: number;
}

// view_count: Reels only (organic + paid), Business Discovery only - Meta changelog, June 2025.
const MEDIA_FIELDS = "id,timestamp,media_type,media_product_type,permalink,caption,like_count,comments_count,view_count";

export function buildDiscoveryUrl(cfg: MetaConfig, username: string, mediaLimit = 25): string {
  const fields = `business_discovery.username(${username}){username,name,followers_count,media_count,media.limit(${mediaLimit}){${MEDIA_FIELDS}}}`;
  const params = new URLSearchParams({ fields, access_token: cfg.token });
  if (cfg.appSecret) params.set("appsecret_proof", createHmac("sha256", cfg.appSecret).update(cfg.token).digest("hex"));
  return `https://graph.facebook.com/${cfg.version}/${encodeURIComponent(cfg.igUserId)}?${params.toString()}`;
}

function parseUsage(res: Response): AppUsage | null {
  const raw = res.headers.get("x-app-usage");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AppUsage;
  } catch {
    return null;
  }
}

/** Highest usage percentage reported by Meta (0-100+). */
export function usagePercent(u: AppUsage | null): number {
  if (!u) return 0;
  return Math.max(u.call_count ?? 0, u.total_cputime ?? 0, u.total_time ?? 0);
}

function classifyError(code: number | undefined, subcode: number | undefined, message: string): MetaErrorKind {
  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80002) return "RATE_LIMIT";
  if (code === 190 || code === 102 || code === 10 || (code !== undefined && code >= 200 && code < 300)) return "AUTH";
  // Business Discovery reports personal accounts and unknown usernames the same way (#110 / 2207013).
  if (code === 110 || subcode === 2207013 || /cannot find user|business or creator/i.test(message)) return "NOT_PROFESSIONAL";
  return "ERROR";
}

export async function fetchBusinessDiscovery(
  cfg: MetaConfig,
  username: string,
  opts: { mediaLimit?: number; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<DiscoveryResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(buildDiscoveryUrl(cfg, username, opts.mediaLimit ?? 25), { signal: AbortSignal.timeout(opts.timeoutMs ?? 15000), cache: "no-store" });
  } catch (err) {
    return { ok: false, kind: "ERROR", message: err instanceof Error ? `Network error: ${err.message}` : "Network error", usage: null };
  }
  const usage = parseUsage(res);
  const body = (await res.json().catch(() => null)) as
    | { business_discovery?: { username: string; name?: string; followers_count?: number; media_count?: number; media?: { data?: DiscoveredMedia[] } }; error?: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string } }
    | null;

  if (!res.ok || body?.error || !body?.business_discovery) {
    const e = body?.error;
    const message = e?.error_user_msg || e?.message || `Meta API returned HTTP ${res.status}`;
    return { ok: false, kind: classifyError(e?.code, e?.error_subcode, message), message, code: e?.code, subcode: e?.error_subcode, usage };
  }
  const bd = body.business_discovery;
  return {
    ok: true,
    usage,
    account: { username: bd.username, name: bd.name, followers_count: bd.followers_count, media_count: bd.media_count, media: bd.media?.data ?? [] },
  };
}
