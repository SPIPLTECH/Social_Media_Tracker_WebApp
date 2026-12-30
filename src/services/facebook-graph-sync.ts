import { createHmac } from "node:crypto";
import { Types } from "mongoose";
import { ALC } from "@/models/ALC";
import { SocialPost } from "@/models/SocialPost";
import { istDay } from "@/lib/dates";
import { campaignPostFilter, isCampaignPost } from "@/lib/campaign";
import { usagePercent, type AppUsage } from "@/lib/meta";
import { decryptSecret } from "@/lib/secret-box";

/**
 * Facebook Pages through Meta's official Graph API (no scraping).
 *  - Pages our token manages (our own, or ALCs that added our business as a partner) are read with a
 *    Page access token - works today.
 *  - Every other public Page needs the "Page Public Content Access" (PPCA) feature. Until Meta approves
 *    it, those Pages are marked "waiting for Meta approval"; after approval they are read automatically.
 * Token: META_PAGES_ACCESS_TOKEN (app approved for PPCA), falling back to META_ACCESS_TOKEN.
 */

export const WAITING_FOR_PPCA = "Waiting for Meta approval (Page Public Content Access)";

export interface FacebookGraphConfig {
  token: string;
  version: string;
  appSecret: string | null;
}

export function getFacebookGraphConfig(): FacebookGraphConfig | null {
  const token = (process.env.META_PAGES_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN)?.trim();
  if (!token) return null;
  return {
    token,
    version: process.env.META_GRAPH_API_VERSION?.trim() || "v23.0",
    appSecret: (process.env.META_PAGES_APP_SECRET || process.env.META_APP_SECRET)?.trim() || null,
  };
}

/**
 * The Graph API node for a Facebook link: numeric id (profile.php?id=, /people/…/id, /p/Name-id) or the
 * Page username. Share links and single-post links cannot be resolved without opening them.
 */
export function pageRef(url: string | null | undefined): string | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/(^|\.)facebook\.com$/i.test(u.hostname)) return null;
  const id = u.searchParams.get("id");
  if (/^profile\.php$/i.test(u.pathname.replace(/^\/+|\/+$/g, ""))) return id && /^\d+$/.test(id) ? id : null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (!parts.length) return null;
  const first = parts[0].toLowerCase();
  if (first === "people" && parts[2] && /^\d+$/.test(parts[2])) return parts[2];
  if (first === "p" && parts[1]) return parts[1].match(/(\d{6,})$/)?.[1] ?? null;
  if (["share", "groups", "watch", "reel", "photo", "photos", "story.php", "permalink.php", "events", "login", "pages"].includes(first)) return null;
  if (parts.length > 1 && ["posts", "videos", "photos", "reels"].includes(parts[1].toLowerCase())) return parts[0].replace(/^@/, "");
  if (parts.length > 1) return null;
  const name = parts[0].replace(/^@/, "");
  return /^[A-Za-z0-9.\-_]{2,}$/.test(name) ? name : null;
}

/**
 * Facebook share links (facebook.com/share/…) answer with a redirect to the real Page address.
 * Reads only that redirect (no page content) and returns the Page URL, or null.
 */
export async function resolveShareLink(url: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  if (!/facebook\.com\/share\//i.test(url)) return null;
  try {
    const res = await fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(10000), headers: { "user-agent": "Mozilla/5.0" } });
    const loc = res.headers.get("location");
    if (!loc) return null;
    const u = new URL(loc, url);
    if (/^\/?profile\.php$/i.test(u.pathname.replace(/^\/+/, ""))) {
      const id = u.searchParams.get("id");
      return id ? `https://www.facebook.com/profile.php?id=${id}` : null;
    }
    return `https://www.facebook.com${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

interface GraphError {
  message?: string;
  code?: number;
  error_subcode?: number;
  error_user_msg?: string;
}

async function graphGet<T>(cfg: FacebookGraphConfig, path: string, token: string, fetchImpl: typeof fetch) {
  const params = new URLSearchParams({ access_token: token });
  if (cfg.appSecret) params.set("appsecret_proof", createHmac("sha256", cfg.appSecret).update(token).digest("hex"));
  const sep = path.includes("?") ? "&" : "?";
  let res: Response;
  try {
    res = await fetchImpl(`https://graph.facebook.com/${cfg.version}/${path}${sep}${params.toString()}`, { signal: AbortSignal.timeout(15000), cache: "no-store" });
  } catch (err) {
    return { ok: false as const, error: { message: err instanceof Error ? `Network error: ${err.message}` : "Network error" } as GraphError, usage: null };
  }
  let usage: AppUsage | null = null;
  try {
    usage = JSON.parse(res.headers.get("x-app-usage") ?? "null");
  } catch {
    usage = null;
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: GraphError }) | null;
  if (!res.ok || !body || body.error) return { ok: false as const, error: body?.error ?? { message: `HTTP ${res.status}` }, usage };
  return { ok: true as const, data: body as T, usage };
}

interface GraphPost {
  id: string;
  created_time: string;
  permalink_url?: string;
  status_type?: string;
  message?: string;
  shares?: { count?: number };
  reactions?: { summary?: { total_count?: number } };
  comments?: { summary?: { total_count?: number } };
}

const BASIC_FIELDS = "id,created_time,permalink_url,status_type,message";
const COUNT_FIELDS = `${BASIC_FIELDS},shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)`;
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80001, 80002]);

export interface FacebookGraphSyncOptions {
  scope?: Record<string, unknown>;
  config?: FacebookGraphConfig | null;
  fetchImpl?: typeof fetch;
  /** Re-check each Page at most this often (minutes). 0 = everything. Default FACEBOOK_RECHECK_MINUTES or 120. */
  minIntervalMinutes?: number;
  maxPages?: number;
  timeBudgetMs?: number;
  pauseMs?: number;
  usageCeiling?: number;
}

export async function runFacebookGraphSync(opts: FacebookGraphSyncOptions = {}) {
  const cfg = opts.config === undefined ? getFacebookGraphConfig() : opts.config;
  const stats = { status: "COMPLETED" as "COMPLETED" | "STOPPED" | "NOT_CONFIGURED", pagesChecked: 0, pagesOk: 0, waitingForApproval: 0, notFound: 0, newPosts: 0, stopReason: null as string | null };
  if (!cfg) return { ...stats, status: "NOT_CONFIGURED" as const };
  const fetchImpl = opts.fetchImpl ?? fetch;
  const started = Date.now();
  const timeBudget = opts.timeBudgetMs ?? 45_000;
  const pauseMs = opts.pauseMs ?? (process.env.NODE_ENV === "test" ? 0 : 1200);
  const usageCeiling = opts.usageCeiling ?? 85;
  // Adaptive: Pages without a post today every FACEBOOK_PENDING_RECHECK_MINUTES (60), others every
  // FACEBOOK_RECHECK_MINUTES (180). An explicit minIntervalMinutes applies to every Page.
  const recheck = opts.minIntervalMinutes ?? (Number(process.env.FACEBOOK_RECHECK_MINUTES) || 180);
  const pending = opts.minIntervalMinutes ?? Math.min(recheck, Number(process.env.FACEBOOK_PENDING_RECHECK_MINUTES) || 60);
  const cutoff = new Date(Date.now() - recheck * 60_000);
  const pendingCutoff = new Date(Date.now() - pending * 60_000);
  const postedToday = await SocialPost.distinct("alcId", { platform: "FACEBOOK", publishedDate: istDay(), ...campaignPostFilter() });
  // Pages we cannot read yet (waiting for Meta approval, or not a Page link) answer the same way every time:
  // re-check them only every 12 hours so Meta calls and time go to Pages we can read.
  const accessCutoff = new Date(Date.now() - (opts.minIntervalMinutes === 0 ? 0 : 12 * 3600_000));

  const alcs = await ALC.find(
    {
      ...(opts.scope ?? {}),
      isActive: true,
      "facebook.url": { $type: "string" },
      $or: [
        { "facebookSync.lastCheckedAt": null },
        { "facebookSync.lastCheckedAt": { $exists: false } },
        { "facebookSync.lastCheckedAt": { $lt: cutoff } },
        { "facebookSync.lastCheckedAt": { $lt: pendingCutoff }, _id: { $nin: postedToday } },
      ],
      $nor: [
        {
          "facebookSync.status": "ERROR",
          "facebookSync.error": { $in: [WAITING_FOR_PPCA, "Not a Facebook Page link (share/post link) - add the Page link"] },
          "facebookSync.lastCheckedAt": { $gt: accessCutoff },
          "facebookConnection.status": { $ne: "CONNECTED" },
        },
      ],
    },
    // tokenEnc is select:false; naming it in the projection includes it here only.
    { "facebook.url": 1, "facebook.resolvedUrl": 1, "facebookConnection.pageId": 1, "facebookConnection.status": 1, "facebookConnection.tokenEnc": 1 },
  )
    .sort({ "facebookSync.lastCheckedAt": 1, _id: 1 })
    .lean();

  // Pages the centre connected itself ("Connect Facebook Page"): read with that Page's own token.
  const connectedTokens = new Map<string, string>();
  for (const a of alcs) {
    const c = a.facebookConnection;
    if (c?.status !== "CONNECTED" || !c.pageId || !c.tokenEnc) continue;
    try {
      connectedTokens.set(c.pageId, decryptSecret(c.tokenEnc));
    } catch {
      // unreadable (e.g. AUTH_SECRET changed): treat as not connected
    }
  }

  // Group ALCs that share a Page; links we cannot turn into a Page are marked for the DCU to fix.
  const groups = new Map<string, Types.ObjectId[]>();
  const unresolved: Types.ObjectId[] = [];
  for (const a of alcs) {
    const connectedId = a.facebookConnection?.pageId && connectedTokens.has(a.facebookConnection.pageId) ? a.facebookConnection.pageId : null;
    let ref = connectedId ?? pageRef(a.facebook?.resolvedUrl || a.facebook?.url);
    // Share links are resolved once to the Page they point at and remembered.
    if (!ref && !a.facebook?.resolvedUrl && a.facebook?.url) {
      const resolved = await resolveShareLink(a.facebook.url, fetchImpl);
      if (resolved && pageRef(resolved)) {
        await ALC.updateOne({ _id: a._id }, { $set: { "facebook.resolvedUrl": resolved } });
        ref = pageRef(resolved);
      }
    }
    if (!ref) unresolved.push(a._id);
    else groups.set(ref.toLowerCase(), [...(groups.get(ref.toLowerCase()) ?? []), a._id]);
  }
  if (unresolved.length) {
    await ALC.updateMany(
      { _id: { $in: unresolved } },
      { $set: { "facebookSync.status": "ERROR", "facebookSync.lastCheckedAt": new Date(), "facebookSync.error": "Not a Facebook Page link (share/post link) - add the Page link" } },
    );
  }

  // Page tokens for Pages our token manages (own Pages and partner Pages).
  const pageTokens = new Map<string, string>();
  // Follow paging: an account can manage hundreds of Pages (100 per page of results).
  let after: string | null = null;
  for (let i = 0; i < 20; i++) {
    const accounts: Awaited<ReturnType<typeof graphGet<{ data?: { id: string; username?: string; access_token?: string }[]; paging?: { cursors?: { after?: string }; next?: string } }>>> = await graphGet(
      cfg,
      `me/accounts?fields=id,username,access_token&limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`,
      cfg.token,
      fetchImpl,
    );
    if (!accounts.ok) break;
    for (const p of accounts.data.data ?? []) {
      if (!p.access_token) continue;
      pageTokens.set(p.id, p.access_token);
      if (p.username) pageTokens.set(p.username.toLowerCase(), p.access_token);
    }
    after = accounts.data.paging?.next ? (accounts.data.paging.cursors?.after ?? null) : null;
    if (!after) break;
  }

  for (const [ref, alcIds] of groups) {
    if (stats.pagesChecked >= (opts.maxPages ?? 150) || Date.now() - started > timeBudget) {
      stats.status = "STOPPED";
      stats.stopReason = "Time budget reached; continuing next run";
      break;
    }
    const connectedToken = connectedTokens.get(ref);
    const token = connectedToken ?? pageTokens.get(ref) ?? cfg.token;
    let res = await graphGet<{ data?: GraphPost[] }>(cfg, `${encodeURIComponent(ref)}/posts?fields=${COUNT_FIELDS}&limit=5`, token, fetchImpl);
    // Counts need extra access on Pages we manage without pages_read_user_content: retry with basic fields.
    if (!res.ok && res.error.code === 10 && /pages_read_user_content/.test(res.error.message ?? "")) {
      res = await graphGet<{ data?: GraphPost[] }>(cfg, `${encodeURIComponent(ref)}/posts?fields=${BASIC_FIELDS}&limit=5`, token, fetchImpl);
    }
    stats.pagesChecked++;
    const now = new Date();

    if (!res.ok) {
      const e = res.error;
      if (e.code !== undefined && RATE_LIMIT_CODES.has(e.code)) {
        stats.status = "STOPPED";
        stats.stopReason = "Meta rate limit reached; continuing next run";
        break;
      }
      // Without PPCA Meta also answers "does not exist, cannot be loaded due to missing permissions" (#100).
      // A connected Page's token stopped working (password change, access removed): ask to reconnect.
      if (connectedToken && e.code === 190) {
        await ALC.updateMany(
          { _id: { $in: alcIds } },
          {
            $set: {
              "facebookConnection.status": "EXPIRED",
              "facebookConnection.error": "Facebook access expired - reconnect the Page",
              "facebookSync.status": "ERROR",
              "facebookSync.lastCheckedAt": now,
              "facebookSync.error": "Facebook connection expired - reconnect the Page at /connect",
            },
          },
        );
        if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
        continue;
      }
      const ppca = e.code === 10 || /Page Public Content Access|missing permissions/i.test(e.message ?? "");
      const missing = !ppca && (e.code === 100 || e.code === 803);
      if (ppca) stats.waitingForApproval++;
      else if (missing) stats.notFound++;
      await ALC.updateMany(
        { _id: { $in: alcIds } },
        {
          $set: {
            "facebookSync.status": missing ? "NO_DATA" : "ERROR",
            "facebookSync.lastCheckedAt": now,
            "facebookSync.error": ppca ? WAITING_FOR_PPCA : missing ? "Page not found or not public (personal profile?)" : (e.error_user_msg || e.message || "Meta API error").slice(0, 300),
          },
        },
      );
    } else {
      stats.pagesOk++;
      const posts = res.data.data ?? [];
      for (const alcId of alcIds) {
        // Posts recorded earlier by another source (same time or link) are not counted twice.
        const existing = await SocialPost.find({ platform: "FACEBOOK", alcId, publishedDate: { $gte: istDay(new Date(Date.now() - 10 * 86400_000)) } }, { externalId: 1, permalink: 1, publishedAt: 1 }).lean();
        const ops = [];
        for (const p of posts) {
          const at = new Date(p.created_time);
          const dup = existing.find((x) => x.externalId !== p.id && ((p.permalink_url && x.permalink === p.permalink_url) || Math.abs(x.publishedAt.getTime() - at.getTime()) < 120_000));
          if (dup) continue;
          ops.push({
            updateOne: {
              filter: { platform: "FACEBOOK" as const, alcId, externalId: p.id },
              update: {
                $set: {
                  accountHandle: ref,
                  permalink: p.permalink_url ?? null,
                  publishedAt: at,
                  publishedDate: istDay(at),
                  productType: p.status_type ?? null,
                  caption: p.message ? p.message.slice(0, 2200) : null,
                  campaign: isCampaignPost(p.message),
                  likeCount: p.reactions?.summary?.total_count ?? null,
                  commentsCount: p.comments?.summary?.total_count ?? null,
                  source: "META_API" as const,
                  lastSeenAt: now,
                },
                $setOnInsert: { firstSeenAt: now },
              },
              upsert: true,
            },
          });
        }
        if (ops.length) stats.newPosts += (await SocialPost.bulkWrite(ops)).upsertedCount;
      }
      await ALC.updateMany(
        { _id: { $in: alcIds } },
        { $set: { "facebookSync.status": "OK", "facebookSync.lastCheckedAt": now, "facebookSync.lastSuccessAt": now, "facebookSync.lastFullCheckAt": now, "facebookSync.error": null } },
      );
    }
    if (usagePercent(res.usage) >= usageCeiling) {
      stats.status = "STOPPED";
      stats.stopReason = `Meta app usage at ${usagePercent(res.usage)}%; pausing until the next run`;
      break;
    }
    if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
  }
  return stats;
}
