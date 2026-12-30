import { createHash, createHmac } from "node:crypto";
import { Types } from "mongoose";
import { ALC } from "@/models/ALC";
import { FacebookCentral, FacebookPageInbox } from "@/models/FacebookCentral";
import { decryptSecret, encryptSecret } from "@/lib/secret-box";
import { invalidateCache } from "@/lib/memo-cache";
import { pageRef } from "./facebook-graph-sync";
import { logAudit, type AuditActor } from "./audit";

/**
 * Central account flow: each centre gives the campaign's central Facebook account Facebook access to its
 * Page (Page settings → Page access → Add New, full control off). The central account's long-lived token
 * lists every such Page with a Page token (never expires). Pages that match an ALC (Page ID or Page link)
 * are linked automatically; the rest wait under "Facebook Pages" until an admin picks the ALC.
 *
 * Settings: FB_APP_ID + FB_APP_SECRET (the app the token was made with) and FB_CENTRAL_USER_TOKEN (any
 * token of the central account from Graph API Explorer, with pages_show_list + pages_read_engagement).
 * It is exchanged once for a 60-day token and stored encrypted; put a new one in the settings before expiry.
 */

const VERSION = () => process.env.META_GRAPH_API_VERSION?.trim() || "v23.0";
const SYNC_EVERY_MS = 30 * 60_000;

interface Page {
  id: string;
  name?: string;
  username?: string;
  access_token?: string;
}

type Fetch = typeof fetch;

async function graph<T>(path: string, token: string | null, fetchImpl: Fetch, appSecret: string | null = null): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  const q = new URLSearchParams(token ? { access_token: token } : {});
  if (token && appSecret) q.set("appsecret_proof", createHmac("sha256", appSecret).update(token).digest("hex"));
  try {
    const res = await fetchImpl(`https://graph.facebook.com/${VERSION()}/${path}${path.includes("?") ? "&" : "?"}${q}`, { signal: AbortSignal.timeout(15000), cache: "no-store" });
    const body = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
    if (!res.ok || !body || body.error) return { ok: false, message: body?.error?.message ?? `HTTP ${res.status}` };
    return { ok: true, data: body as T };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Network error" };
  }
}

const app = () => ({ id: process.env.FB_APP_ID?.trim() || null, secret: process.env.FB_APP_SECRET?.trim() || null });

/**
 * The central account's long-lived token: from the stored copy, or made from FB_CENTRAL_USER_TOKEN when that
 * setting is new or changed. Returns null when none is configured or it has expired.
 */
export async function centralToken(fetchImpl: Fetch = fetch): Promise<string | null> {
  const doc = await FacebookCentral.findOne({ key: "central" }).select("+tokenEnc").lean();
  const source = process.env.FB_CENTRAL_USER_TOKEN?.trim() || null;
  const hash = source ? createHash("sha256").update(source).digest("hex") : null;

  if (source && hash !== doc?.sourceHash) {
    const { id, secret } = app();
    let token = source;
    if (id && secret) {
      const ex = await graph<{ access_token?: string }>(`oauth/access_token?grant_type=fb_exchange_token&client_id=${id}&client_secret=${encodeURIComponent(secret)}&fb_exchange_token=${encodeURIComponent(source)}`, null, fetchImpl);
      if (ex.ok && ex.data.access_token) token = ex.data.access_token;
    }
    const me = await graph<{ name?: string }>("me?fields=name", token, fetchImpl);
    if (!me.ok) {
      await FacebookCentral.updateOne({ key: "central" }, { $set: { lastError: `Central token not accepted: ${me.message}`.slice(0, 300) } }, { upsert: true });
      return doc?.tokenEnc && (!doc.tokenExpiresAt || doc.tokenExpiresAt > new Date()) ? decryptSecret(doc.tokenEnc) : null;
    }
    let expiresAt: Date | null = null;
    if (id && secret) {
      const dbg = await graph<{ data?: { expires_at?: number } }>(`debug_token?input_token=${encodeURIComponent(token)}`, `${id}|${secret}`, fetchImpl);
      const at = dbg.ok ? dbg.data.data?.expires_at : undefined;
      expiresAt = at ? new Date(at * 1000) : null;
    }
    await FacebookCentral.updateOne(
      { key: "central" },
      { $set: { tokenEnc: encryptSecret(token), tokenExpiresAt: expiresAt, sourceHash: hash, accountName: me.data.name ?? null, lastError: null } },
      { upsert: true },
    );
    return token;
  }
  if (!doc?.tokenEnc) return null;
  if (doc.tokenExpiresAt && doc.tokenExpiresAt <= new Date()) return null;
  try {
    return decryptSecret(doc.tokenEnc);
  } catch {
    return null;
  }
}

const connection = (page: Page, token: string) => ({
  pageId: page.id,
  pageName: page.name ?? null,
  tokenEnc: encryptSecret(token),
  status: "CONNECTED" as const,
  connectedAt: new Date(),
  error: null,
});

export interface CentralSyncResult {
  status: "OK" | "SKIPPED" | "NOT_CONFIGURED" | "ERROR";
  pages?: number;
  linked?: number;
  pending?: number;
  message?: string;
}

/** Read the central account's Pages: link new matches, refresh expired Page tokens, list the rest. */
export async function syncCentralPages(opts: { force?: boolean; fetchImpl?: Fetch } = {}): Promise<CentralSyncResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const doc = await FacebookCentral.findOne({ key: "central" }, { lastSyncAt: 1, sourceHash: 1 }).lean();
  const source = process.env.FB_CENTRAL_USER_TOKEN?.trim();
  const changed = !!source && createHash("sha256").update(source).digest("hex") !== doc?.sourceHash;
  if (!opts.force && !changed && doc?.lastSyncAt && Date.now() - doc.lastSyncAt.getTime() < SYNC_EVERY_MS) return { status: "SKIPPED" };

  const token = await centralToken(fetchImpl);
  if (!token) return { status: "NOT_CONFIGURED" };

  const pages: Page[] = [];
  let after: string | null = null;
  for (let i = 0; i < 20; i++) {
    type AccountsPage = { data?: Page[]; paging?: { next?: string; cursors?: { after?: string } } };
    const r: { ok: true; data: AccountsPage } | { ok: false; message: string } = await graph<AccountsPage>(
      `me/accounts?fields=id,name,username,access_token&limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`,
      token,
      fetchImpl,
    );
    if (!r.ok) {
      await FacebookCentral.updateOne({ key: "central" }, { $set: { lastSyncAt: new Date(), lastError: r.message.slice(0, 300) } });
      return { status: "ERROR", message: r.message };
    }
    pages.push(...(r.data.data ?? []));
    after = r.data.paging?.next ? (r.data.paging.cursors?.after ?? null) : null;
    if (!after) break;
  }

  const alcs = await ALC.find(
    { isActive: true },
    { alcCode: 1, facebook: 1, facebookPageId: 1, "facebookConnection.pageId": 1, "facebookConnection.status": 1 },
  ).lean();
  const now = new Date();
  let linked = 0;
  for (const p of pages) {
    if (!p.access_token) continue;
    const already = alcs.find((a) => a.facebookConnection?.pageId === p.id);
    if (already) {
      // Keep the Page token working (e.g. after it expired or the centre re-shared the Page).
      if (already.facebookConnection?.status !== "CONNECTED") {
        await ALC.updateOne({ _id: already._id }, { $set: { facebookConnection: connection(p, p.access_token), facebookSync: { status: "PENDING" } } });
      }
      await FacebookPageInbox.updateOne({ pageId: p.id }, { $set: { linkedAlcId: already._id, lastSeenAt: now } });
      continue;
    }
    const match = alcs.find((a) => {
      if (a.facebookConnection?.pageId) return false;
      if (a.facebookPageId === p.id) return true;
      const ref = pageRef(a.facebook?.resolvedUrl || a.facebook?.url)?.toLowerCase();
      return !!ref && (ref === p.id || (!!p.username && ref === p.username.toLowerCase()));
    });
    if (match) {
      await ALC.updateOne({ _id: match._id }, { $set: { facebookConnection: connection(p, p.access_token), facebookPageId: p.id, facebookSync: { status: "PENDING" } } });
      await logAudit({ action: "FACEBOOK_PARTNER_LINKED", actorEmail: "central-account", entityType: "ALC", entityId: match._id, metadata: { alcCode: match.alcCode, pageId: p.id, pageName: p.name ?? null } });
      match.facebookConnection = { ...(match.facebookConnection ?? {}), pageId: p.id } as typeof match.facebookConnection;
      linked++;
      await FacebookPageInbox.updateOne(
        { pageId: p.id },
        { $set: { pageName: p.name ?? null, username: p.username ?? null, lastSeenAt: now, linkedAlcId: match._id }, $setOnInsert: { firstSeenAt: now } },
        { upsert: true },
      );
      continue;
    }
    await FacebookPageInbox.updateOne(
      { pageId: p.id },
      { $set: { pageName: p.name ?? null, username: p.username ?? null, tokenEnc: encryptSecret(p.access_token), lastSeenAt: now }, $setOnInsert: { firstSeenAt: now } },
      { upsert: true },
    );
  }
  const pending = await FacebookPageInbox.countDocuments({ linkedAlcId: null, ignored: false });
  await FacebookCentral.updateOne({ key: "central" }, { $set: { lastSyncAt: now, lastError: null } });
  if (linked) invalidateCache();
  return { status: "OK", pages: pages.length, linked, pending };
}

/** Admin links a waiting Page to an ALC (within the admin's districts). */
export async function linkInboxPage(pageId: string, alcId: string, scope: Record<string, unknown>, actor: AuditActor) {
  const page = await FacebookPageInbox.findOne({ pageId, linkedAlcId: null }).select("+tokenEnc").lean();
  if (!page?.tokenEnc) return { ok: false as const, message: "This Page is no longer waiting (already linked or not found)" };
  const alc = await ALC.findOne({ _id: new Types.ObjectId(alcId), ...scope, isActive: true }, { alcCode: 1, "facebookConnection.pageId": 1 }).lean();
  if (!alc) return { ok: false as const, message: "ALC not found in your districts" };
  await ALC.updateOne(
    { _id: alc._id },
    {
      $set: {
        facebookConnection: { pageId, pageName: page.pageName, tokenEnc: page.tokenEnc, status: "CONNECTED", connectedAt: new Date(), error: null },
        facebookPageId: pageId,
        facebookSync: { status: "PENDING" },
      },
    },
  );
  await FacebookPageInbox.updateOne({ pageId }, { $set: { linkedAlcId: alc._id }, $unset: { tokenEnc: 1 } });
  await logAudit({ action: "FACEBOOK_PARTNER_LINKED", actor, entityType: "ALC", entityId: alc._id, metadata: { alcCode: alc.alcCode, pageId, pageName: page.pageName } });
  invalidateCache();
  return { ok: true as const, alcCode: alc.alcCode, pageName: page.pageName };
}

/** Admin removes a wrong link; the Page goes back to "Waiting for an ALC" (its token is refilled by the next sync). */
export async function unlinkPage(alcId: string, scope: Record<string, unknown>, actor: AuditActor) {
  const alc = await ALC.findOne({ _id: new Types.ObjectId(alcId), ...scope }, { alcCode: 1, "facebookConnection.pageId": 1, "facebookConnection.pageName": 1 }).lean();
  const pageId = alc?.facebookConnection?.pageId;
  if (!alc || !pageId) return { ok: false as const, message: "This ALC has no linked Facebook Page" };
  await ALC.updateOne(
    { _id: alc._id },
    { $set: { facebookConnection: { pageId: null, pageName: null, tokenEnc: null, status: null, connectedAt: null, error: null }, facebookPageId: null, facebookSync: { status: "PENDING" } } },
  );
  await FacebookPageInbox.updateOne({ pageId }, { $set: { linkedAlcId: null, ignored: false } });
  // Make the next sync re-read the central account's Pages right away.
  await FacebookCentral.updateOne({ key: "central" }, { $set: { lastSyncAt: null } });
  await logAudit({ action: "ALC_UPDATED", actor, entityType: "ALC", entityId: alc._id, changes: [{ field: "facebookConnection.pageId", from: pageId, to: null }], metadata: { alcCode: alc.alcCode, unlinkedPage: alc.facebookConnection?.pageName ?? pageId } });
  invalidateCache();
  return { ok: true as const, alcCode: alc.alcCode };
}

export async function ignoreInboxPage(pageId: string, ignored: boolean) {
  await FacebookPageInbox.updateOne({ pageId, linkedAlcId: null }, { $set: { ignored } });
}

/** Status for the "Facebook Pages" screen and the dashboard reminder. */
export async function centralStatus() {
  const [doc, pending] = await Promise.all([
    FacebookCentral.findOne({ key: "central" }, { accountName: 1, tokenExpiresAt: 1, lastSyncAt: 1, lastError: 1 }).lean(),
    FacebookPageInbox.find({ linkedAlcId: null, ignored: false }, { pageId: 1, pageName: 1, username: 1, firstSeenAt: 1 }).sort({ firstSeenAt: -1 }).lean(),
  ]);
  const expiresAt = doc?.tokenExpiresAt ?? null;
  const daysLeft = expiresAt ? Math.floor((expiresAt.getTime() - Date.now()) / 86400_000) : null;
  return {
    configured: !!doc?.accountName,
    accountName: doc?.accountName ?? null,
    tokenExpiresAt: expiresAt,
    daysLeft,
    expiringSoon: daysLeft !== null && daysLeft < 7,
    lastSyncAt: doc?.lastSyncAt ?? null,
    lastError: doc?.lastError ?? null,
    pending: pending.map((p) => ({ pageId: p.pageId, pageName: p.pageName, username: p.username, firstSeenAt: p.firstSeenAt })),
  };
}
