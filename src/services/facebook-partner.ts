import { createHmac } from "node:crypto";
import { ALC } from "@/models/ALC";
import { escapeRegex } from "./alc-helpers";
import { getFacebookGraphConfig, pageRef, resolveShareLink, type FacebookGraphConfig } from "./facebook-graph-sync";
import { invalidateCache } from "@/lib/memo-cache";
import { logAudit } from "./audit";

/**
 * "Partner access": instead of Facebook Login, a centre shares its Facebook Page with the campaign's
 * business portfolio (Meta Business Suite → Settings → Partners). Pages shared this way appear in the
 * business's client_pages. We match the shared Page to the centre's registered Facebook link, assign it
 * to our system user with read-only analysis access, and the regular Facebook sync then reads its posts
 * with a Page token (me/accounts). No App Review is needed because the Page becomes a business asset.
 *
 * Settings: META_PAGES_ACCESS_TOKEN or META_ACCESS_TOKEN (system user of the business, with
 * business_management + pages_show_list + pages_read_engagement), META_BUSINESS_ID.
 */

export const DEFAULT_BUSINESS_ID = "1119226304158250";
export const businessId = () => process.env.META_BUSINESS_ID?.trim() || DEFAULT_BUSINESS_ID;

export type PartnerResult =
  | { status: "LINKED" | "ALREADY_LINKED"; pageName: string }
  | { status: "CHOOSE"; pages: { id: string; name: string }[] }
  | { status: "REQUESTED" | "BAD_PAGE_ID" | "PAGE_TAKEN" | "REQUEST_FAILED"; message?: string }
  | { status: "NOT_SHARED" | "NO_PAGE_LINK" | "ALC_NOT_FOUND" | "NOT_CONFIGURED" | "ASSIGN_FAILED" | "FAILED"; message?: string };

interface Page {
  id: string;
  name?: string;
  username?: string;
}

async function graph<T>(cfg: FacebookGraphConfig, method: "GET" | "POST", path: string, params: Record<string, string>, fetchImpl: typeof fetch) {
  const q = new URLSearchParams({ ...params, access_token: cfg.token });
  if (cfg.appSecret) q.set("appsecret_proof", createHmac("sha256", cfg.appSecret).update(cfg.token).digest("hex"));
  const base = `https://graph.facebook.com/${cfg.version}/${path}`;
  try {
    const res = await fetchImpl(method === "GET" ? `${base}?${q}` : base, {
      method,
      ...(method === "POST" ? { body: q, headers: { "content-type": "application/x-www-form-urlencoded" } } : {}),
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
    const body = (await res.json().catch(() => null)) as (T & { error?: { message?: string; code?: number } }) | null;
    if (!res.ok || !body || body.error) return { ok: false as const, message: body?.error?.message ?? `HTTP ${res.status}` };
    return { ok: true as const, data: body as T };
  } catch (err) {
    return { ok: false as const, message: err instanceof Error ? err.message : "Network error" };
  }
}

async function pages(cfg: FacebookGraphConfig, path: string, fetchImpl: typeof fetch): Promise<Page[] | null> {
  const r = await graph<{ data?: Page[] }>(cfg, "GET", path, { fields: "id,name,username", limit: "200" }, fetchImpl);
  return r.ok ? (r.data.data ?? []) : null;
}

const matches = (p: Page, ref: string, refId: string | null) =>
  p.id === ref || p.id === refId || (!!p.username && p.username.toLowerCase() === ref.toLowerCase());

/** Check whether the centre has shared its Page with our business; if so, link it for tracking. */
export async function linkPartnerPage(
  alcCode: string,
  opts: { config?: FacebookGraphConfig | null; fetchImpl?: typeof fetch; chosenPageId?: string | null } = {},
): Promise<PartnerResult> {
  const cfg = opts.config === undefined ? getFacebookGraphConfig() : opts.config;
  if (!cfg) return { status: "NOT_CONFIGURED" };
  const fetchImpl = opts.fetchImpl ?? fetch;

  const alc = await ALC.findOne(
    { alcCode: new RegExp(`^${escapeRegex(alcCode)}$`, "i"), isActive: true },
    { alcCode: 1, facebook: 1, "facebookConnection.pageId": 1, "facebookPartner.pageId": 1, "facebookPartner.requestedPageId": 1 },
  ).lean();
  if (!alc) return { status: "ALC_NOT_FOUND" };

  let link = alc.facebook?.resolvedUrl || alc.facebook?.url || null;
  if (link && !pageRef(link)) {
    const resolved = await resolveShareLink(link, fetchImpl);
    if (resolved && pageRef(resolved)) {
      await ALC.updateOne({ _id: alc._id }, { $set: { "facebook.resolvedUrl": resolved } });
      link = resolved;
    }
  }
  const ref = pageRef(link);
  const ownIds = [alc.facebookConnection?.pageId, alc.facebookPartner?.pageId, alc.facebookPartner?.requestedPageId].filter((x): x is string => !!x);
  if (!ref && !ownIds.length && !opts.chosenPageId) return { status: "NO_PAGE_LINK" };

  // The registered link may use the Page's profile id or username; ask Meta for the Page id too.
  const lookup = ref ? await graph<{ id?: string }>(cfg, "GET", encodeURIComponent(ref), { fields: "id" }, fetchImpl) : null;
  const refId = lookup?.ok ? (lookup.data.id ?? null) : null;
  const isOwn = (p: Page) => ownIds.includes(p.id) || (!!ref && matches(p, ref, refId));

  const me = await graph<{ id: string }>(cfg, "GET", "me", { fields: "id" }, fetchImpl);
  if (!me.ok) return { status: "FAILED", message: me.message };

  const done = async (page: Page, status: "LINKED" | "ALREADY_LINKED"): Promise<PartnerResult> => {
    await ALC.updateOne(
      { _id: alc._id },
      {
        $set: {
          "facebook.resolvedUrl": `https://www.facebook.com/profile.php?id=${page.id}`,
          "facebookPartner.pageId": page.id,
          "facebookPartner.pageName": page.name ?? null,
          "facebookPartner.linkedAt": new Date(),
          facebookSync: { status: "PENDING" },
        },
      },
    );
    invalidateCache();
    if (status === "LINKED") {
      await logAudit({ action: "FACEBOOK_PARTNER_LINKED", actorEmail: "partner-page", entityType: "ALC", entityId: alc._id, metadata: { alcCode: alc.alcCode, pageId: page.id, pageName: page.name ?? null } });
    }
    return { status, pageName: page.name ?? page.id };
  };

  // Already readable by our system user (own Page, or shared and assigned earlier).
  const mine = await pages(cfg, "me/accounts", fetchImpl);
  const already = mine?.find(isOwn);
  if (already) return done(already, "ALREADY_LINKED");

  // Shared with the business as a partner, not yet assigned to the system user.
  const shared = await pages(cfg, `${businessId()}/client_pages`, fetchImpl);
  if (!shared) return { status: "FAILED", message: "Could not read the business's shared Pages" };
  let page = shared.find(isOwn) ?? null;
  // Only when Meta could not tell us the Page id behind the registered link (otherwise it simply is not shared).
  if (!page && !refId) {
    // New-style Pages: the link's profile id is not the Page id and cannot be looked up. Use the Pages
    // shared but not linked to any centre yet: one -> it is this centre's; several -> the centre chooses.
    const others = { _id: { $ne: alc._id } };
    const claimed = new Set(
      [
        ...(await ALC.distinct("facebookPartner.pageId", { ...others, "facebookPartner.pageId": { $ne: null } })),
        ...(await ALC.distinct("facebookConnection.pageId", { ...others, "facebookConnection.pageId": { $ne: null } })),
      ].map(String),
    );
    const unclaimed = shared.filter((p) => !claimed.has(p.id) && !mine?.some((m) => m.id === p.id));
    if (opts.chosenPageId) page = unclaimed.find((p) => p.id === opts.chosenPageId) ?? null;
    else if (unclaimed.length === 1) page = unclaimed[0];
    else if (unclaimed.length > 1) return { status: "CHOOSE", pages: unclaimed.map((p) => ({ id: p.id, name: p.name ?? p.id })) };
  }
  if (!page) return { status: "NOT_SHARED" };

  const assign = await graph<{ success?: boolean }>(cfg, "POST", `${page.id}/assigned_users`, { user: me.data.id, tasks: JSON.stringify(["ANALYZE"]) }, fetchImpl);
  if (!assign.ok) return { status: "ASSIGN_FAILED", message: assign.message };
  return done(page, "LINKED");
}

/**
 * Ask the centre's Page for read-only access on behalf of our business (Business portfolio → "Request
 * access to a Page"). The Page admin gets a request in Facebook / Meta Business Suite; once approved the
 * Page appears in client_pages and linkPartnerPage (also run by the sync) links it to the centre.
 */
export async function requestPartnerAccess(
  alcCode: string,
  pageIdInput: string,
  opts: { config?: FacebookGraphConfig | null; fetchImpl?: typeof fetch } = {},
): Promise<PartnerResult> {
  const cfg = opts.config === undefined ? getFacebookGraphConfig() : opts.config;
  if (!cfg) return { status: "NOT_CONFIGURED" };
  const fetchImpl = opts.fetchImpl ?? fetch;
  const pageId = pageIdInput.replace(/\D/g, "");
  if (!/^\d{6,25}$/.test(pageId)) return { status: "BAD_PAGE_ID" };

  const alc = await ALC.findOne({ alcCode: new RegExp(`^${escapeRegex(alcCode)}$`, "i"), isActive: true }, { alcCode: 1 }).lean();
  if (!alc) return { status: "ALC_NOT_FOUND" };
  const taken = await ALC.exists({
    _id: { $ne: alc._id },
    $or: [{ "facebookPartner.pageId": pageId }, { "facebookPartner.requestedPageId": pageId }, { "facebookConnection.pageId": pageId }],
  });
  if (taken) return { status: "PAGE_TAKEN" };

  const req = await graph<{ access_status?: string }>(
    cfg,
    "POST",
    `${businessId()}/client_pages`,
    { page_id: pageId, permitted_tasks: JSON.stringify(["ANALYZE"]) },
    fetchImpl,
  );
  // A repeated request is fine (already requested / already shared).
  if (!req.ok && /global id/i.test(req.message)) {
    // New Pages experience: the ID shown in "Page transparency" is the profile id, which Meta does not accept here.
    return { status: "REQUEST_FAILED", message: "New-style Page - access cannot be requested by ID; the centre should share the Page from Meta Business Suite (/partner) or use /connect" };
  }
  if (!req.ok && !/already/i.test(req.message)) return /valid page id/i.test(req.message) ? { status: "BAD_PAGE_ID" } : { status: "REQUEST_FAILED", message: req.message };

  await ALC.updateOne({ _id: alc._id }, { $set: { "facebookPartner.requestedPageId": pageId, "facebookPartner.requestedAt": new Date() } });
  await logAudit({ action: "FACEBOOK_PARTNER_LINKED", actorEmail: "partner-request", entityType: "ALC", entityId: alc._id, metadata: { alcCode: alc.alcCode, requestedPageId: pageId } });

  // Already approved earlier? Link right away.
  const linked = await linkPartnerPage(alc.alcCode, { config: cfg, fetchImpl });
  return linked.status === "LINKED" || linked.status === "ALREADY_LINKED" ? linked : { status: "REQUESTED" };
}

/** Link every requested Page the centre has approved since (called by the scheduled sync). */
export async function linkApprovedPartnerPages(opts: { config?: FacebookGraphConfig | null; fetchImpl?: typeof fetch; limit?: number } = {}) {
  const cfg = opts.config === undefined ? getFacebookGraphConfig() : opts.config;
  if (!cfg) return { checked: 0, linked: 0 };
  const pending = await ALC.find(
    { isActive: true, "facebookPartner.requestedPageId": { $ne: null }, $expr: { $ne: ["$facebookPartner.pageId", "$facebookPartner.requestedPageId"] } },
    { alcCode: 1 },
  )
    .sort({ "facebookPartner.requestedAt": 1 })
    .limit(opts.limit ?? 30)
    .lean();
  let linked = 0;
  for (const a of pending) {
    const r = await linkPartnerPage(a.alcCode, { config: cfg, fetchImpl: opts.fetchImpl });
    if (r.status === "LINKED" || r.status === "ALREADY_LINKED") linked++;
  }
  return { checked: pending.length, linked };
}

export interface BulkRequestResult {
  requested: number;
  linked: number;
  failed: { alcCode: string; reason: string }[];
  /** Active ALCs in scope without a Facebook Page ID (DCU must add it first). */
  missingPageId: number;
  remaining: number;
}

/**
 * DCU "Request Facebook access": send the access request for every ALC in scope that has a Facebook Page
 * ID and is not linked yet (or one ALC). Requests already sent in the last 3 days are not repeated.
 */
export async function requestFacebookAccess(
  scope: Record<string, unknown>,
  opts: { alcId?: string | null; config?: FacebookGraphConfig | null; fetchImpl?: typeof fetch; timeBudgetMs?: number } = {},
): Promise<BulkRequestResult | { status: "NOT_CONFIGURED" }> {
  const cfg = opts.config === undefined ? getFacebookGraphConfig() : opts.config;
  if (!cfg) return { status: "NOT_CONFIGURED" };
  const started = Date.now();
  const base = { ...scope, isActive: true, ...(opts.alcId ? { _id: opts.alcId } : {}) };
  const recent = new Date(Date.now() - 3 * 86400_000);
  const [candidates, missingPageId] = await Promise.all([
    ALC.find(
      {
        ...base,
        facebookPageId: { $nin: [null, ""] },
        $expr: { $ne: ["$facebookPartner.pageId", "$facebookPageId"] },
        $nor: [{ "facebookPartner.requestedAt": { $gt: recent }, $expr: { $eq: ["$facebookPartner.requestedPageId", "$facebookPageId"] } }],
      },
      { alcCode: 1, facebookPageId: 1 },
    )
      .sort({ alcCode: 1 })
      .lean(),
    ALC.countDocuments({ ...base, facebookPageId: { $in: [null, ""] } }),
  ]);
  const out: BulkRequestResult = { requested: 0, linked: 0, failed: [], missingPageId, remaining: 0 };
  for (const [i, a] of candidates.entries()) {
    if (Date.now() - started > (opts.timeBudgetMs ?? 45_000)) {
      out.remaining = candidates.length - i;
      break;
    }
    const r = await requestPartnerAccess(a.alcCode, a.facebookPageId!, { config: cfg, fetchImpl: opts.fetchImpl });
    if (r.status === "REQUESTED") out.requested++;
    else if (r.status === "LINKED" || r.status === "ALREADY_LINKED") out.linked++;
    else out.failed.push({ alcCode: a.alcCode, reason: r.status === "PAGE_TAKEN" ? "Page ID already used by another ALC" : r.status === "BAD_PAGE_ID" ? "Not a valid Facebook Page ID" : ("message" in r && r.message) || r.status });
  }
  return out;
}
