import type { Types } from "mongoose";
import { ALC } from "@/models/ALC";
import { SocialPost } from "@/models/SocialPost";
import { ManualCheck } from "@/models/ManualCheck";
import { addDays, dayRange, istDay } from "@/lib/dates";
import { escapeRegex } from "./alc-helpers";
import { campaignRuleOn, campaignStart } from "@/lib/campaign";

/**
 * Per-platform, per-day status.
 * POSTED        - a post with a campaign hashtag was published that IST day (from the APIs, or ticked by a DCU)
 * NO_HASHTAG    - posted that day, but no post had a campaign hashtag (counts as not posted)
 * NO_POST_YET   - Instagram today: checked successfully today, nothing found so far
 * NOT_POSTED    - a past day with a successful API check after it ended, or a DCU ticked "Not posted"
 * NOT_TRACKABLE - Instagram account the API cannot see (personal / unknown / no username) and no DCU check
 * NOT_CONNECTED - Facebook Page we cannot read yet: not connected via /connect (and no Meta approval yet),
 *                 or the link is not a Page link. The DCU/centre can fix it; never counted as "not posted".
 * NOT_CHECKED   - nobody has checked this platform for this day yet
 * UNAVAILABLE   - DCU reported the profile as private / not opening (never counted as "not posted")
 * NO_ACCOUNT    - admin confirmed the ALC has no account on this platform
 * FUTURE        - day has not started
 */
export const DAY_STATUSES = ["POSTED", "NO_HASHTAG", "NO_POST_YET", "NOT_POSTED", "NOT_TRACKABLE", "NOT_CONNECTED", "NOT_CHECKED", "UNAVAILABLE", "NO_ACCOUNT", "FUTURE"] as const;
export type DayStatus = (typeof DAY_STATUSES)[number];

export type RowStatus = "POSTED" | "NOT_POSTED" | "TO_CHECK" | "NO_DATA";

export interface SyncState {
  status?: string | null;
  lastSuccessAt?: Date | string | null;
  error?: string | null;
}

/** The Facebook sync could not read the Page because access is missing (not a temporary failure). */
const NEEDS_CONNECTION = /Waiting for Meta approval|Not a Facebook Page link|reconnect the Page/i;

/**
 * Status from the automatic check alone. postCount = campaign posts that day;
 * otherPosts = posts without a campaign hashtag.
 */
export function dayStatus(day: string, today: string, postCount: number, sync: SyncState | null | undefined, otherPosts = 0): DayStatus {
  if (day > today) return "FUTURE";
  if (postCount > 0) return "POSTED";
  if (otherPosts > 0) return "NO_HASHTAG";
  if (sync?.status === "ERROR" && sync.error && NEEDS_CONNECTION.test(sync.error)) return "NOT_CONNECTED";
  if (sync?.status === "NO_HANDLE" || sync?.status === "NOT_PROFESSIONAL" || sync?.status === "NO_DATA") return "NOT_TRACKABLE";
  // Every account is checked through the day; until a post is found the day is "No post yet", and a past
  // day without a post is "Not posted". (No "Not checked" state is shown.)
  return day === today ? "NO_POST_YET" : "NOT_POSTED";
}

export interface ManualInfo {
  status: "POSTED" | "NOT_POSTED" | "UNAVAILABLE";
  postUrl: string | null;
  checkedByEmail: string;
  checkedAt: Date | string;
}

export interface ProfileState {
  status?: string | null;
  adminConfirmed?: boolean | null;
}

const noAccount = (p: ProfileState | null | undefined) => !!p && (p.status === "MISSING" || p.status === "INVALID");

/**
 * One platform on one day. Automatic evidence of a post always wins; otherwise a DCU check fills the
 * gap; otherwise the automatic check's negative result (only when a check covered the whole day).
 * source "API" = automatic (Meta API or public-data provider), "MANUAL" = DCU tick.
 */
export function platformStatus(
  day: string,
  today: string,
  autoPosts: number,
  sync: SyncState | null | undefined,
  manual: ManualInfo | null,
  profile?: ProfileState | null,
  otherPosts = 0,
): { status: DayStatus; source: "API" | "MANUAL" | null } {
  const auto = dayStatus(day, today, autoPosts, sync, otherPosts);
  if (auto === "FUTURE") return { status: "FUTURE", source: null };
  if (auto === "POSTED") return { status: "POSTED", source: "API" };
  if (manual) return { status: manual.status, source: "MANUAL" };
  if (auto === "NO_HASHTAG") return { status: auto, source: "API" };
  if (noAccount(profile)) return { status: "NO_ACCOUNT", source: null };
  return { status: auto, source: auto === "NOT_CHECKED" || auto === "NOT_TRACKABLE" || auto === "NOT_CONNECTED" ? null : "API" };
}

/**
 * Facebook is read only for Pages linked to the campaign (central account / connect / partner). For any
 * other ALC the day shows NOT_CONNECTED, unless a post was found anyway or a DCU ticked it.
 */
export function facebookOnlyIfConnected(s: { status: DayStatus; source: "API" | "MANUAL" | null }, connected: boolean): { status: DayStatus; source: "API" | "MANUAL" | null } {
  if (connected || s.source === "MANUAL" || s.status === "POSTED" || s.status === "NO_ACCOUNT" || s.status === "FUTURE") return s;
  return { status: "NOT_CONNECTED", source: null };
}

export const instagramStatus = platformStatus;
export const facebookStatus = platformStatus;

interface PublicSyncLike {
  status?: string | null;
  lastSuccessAt?: Date | string | null;
}

/** Instagram: Meta's API when it can see the account, else the public-data check. */
export function effectiveInstagramSync(meta: SyncState | null | undefined, pub: PublicSyncLike | null | undefined): SyncState | null {
  if (meta?.status === "OK" && pub?.status === "OK") {
    // Both can see the account (e.g. Meta was blocked for a while): use whichever checked most recently.
    const m = meta.lastSuccessAt ? new Date(meta.lastSuccessAt).getTime() : 0;
    const p = pub.lastSuccessAt ? new Date(pub.lastSuccessAt).getTime() : 0;
    return p > m ? { status: "OK", lastSuccessAt: pub.lastSuccessAt ?? null } : meta;
  }
  if (meta?.status === "OK") return meta;
  if (pub?.status === "OK" || pub?.status === "NO_DATA") return { status: pub.status, lastSuccessAt: pub.lastSuccessAt ?? null };
  return meta ?? null;
}

const NEEDS_CHECK: DayStatus[] = ["NOT_CHECKED", "NOT_TRACKABLE", "NOT_CONNECTED"];
const NEGATIVE: DayStatus[] = ["NOT_POSTED", "NO_POST_YET", "NO_HASHTAG"];

/** Overall row status: posted on any platform counts; Instagram/Facebook decide "not posted" / "to check". */
export function rowStatus(ig: DayStatus, fb: DayStatus, others: DayStatus[] = []): RowStatus {
  if (ig === "POSTED" || fb === "POSTED" || others.includes("POSTED")) return "POSTED";
  if (NEEDS_CHECK.includes(ig) || NEEDS_CHECK.includes(fb)) return "TO_CHECK";
  if (NEGATIVE.includes(ig) || NEGATIVE.includes(fb)) return "NOT_POSTED";
  return "NO_DATA";
}

export interface TrackingQuery {
  date: string;
  q?: string;
  district?: string;
  status?: RowStatus;
  sort?: "alcCode" | "alcName" | "status";
  page: number;
  pageSize: number;
  /** Days of history (ending at date) included in each row's "week" array. Default 7. */
  windowDays?: number;
}

const ROW_ORDER: Record<RowStatus, number> = { NOT_POSTED: 0, TO_CHECK: 1, NO_DATA: 2, POSTED: 3 };

export async function getDailyTracking(query: TrackingQuery, scope: Record<string, unknown>, now = new Date()) {
  const today = istDay(now);
  const days = dayRange(addDays(query.date, -((query.windowDays ?? 7) - 1)), query.date);

  const filter: Record<string, unknown> = { ...scope, isActive: true };
  const and: Record<string, unknown>[] = [];
  if (query.q) {
    const rx = new RegExp(escapeRegex(query.q), "i");
    and.push({ $or: [{ alcCode: rx }, { alcName: rx }, { "instagram.handle": rx }, { "facebook.handle": rx }] });
  }
  if (query.district) and.push(query.district === "__none__" ? { district: null } : { district: query.district });
  if (and.length) filter.$and = and;

  const alcs = await ALC.find(filter, {
    alcCode: 1,
    alcName: 1,
    district: 1,
    "instagram.handle": 1,
    "instagram.url": 1,
    "instagram.status": 1,
    "instagram.adminConfirmed": 1,
    "facebook.url": 1,
    "facebook.status": 1,
    "facebook.adminConfirmed": 1,
    "youtube.url": 1,
    "youtube.status": 1,
    youtubeSync: 1,
    instagramSync: 1,
    instagramPublicSync: 1,
    facebookSync: 1,
    "facebookConnection.status": 1,
    "facebookPartner.pageId": 1,
  })
    .collation({ locale: "en", strength: 2 })
    .sort({ alcCode: 1 })
    .lean();

  const ids = alcs.map((a) => a._id);
  const [posts, manualChecks] = ids.length
    ? await Promise.all([
        SocialPost.find(
          { alcId: { $in: ids }, publishedDate: { $gte: days[0], $lte: query.date } },
          { platform: 1, alcId: 1, publishedDate: 1, permalink: 1, productType: 1, mediaType: 1, likeCount: 1, commentsCount: 1, viewCount: 1, publishedAt: 1, caption: 1, campaign: 1 },
        )
          .sort({ publishedAt: 1 })
          .lean(),
        ManualCheck.find({ alcId: { $in: ids }, date: { $gte: days[0], $lte: query.date } }, { alcId: 1, platform: 1, date: 1, status: 1, postUrl: 1, checkedByEmail: 1, checkedAt: 1 }).lean(),
      ])
    : [[], []];

  // Only posts with a campaign hashtag count; the others are listed (marked) and give NO_HASHTAG.
  const ruleOn = campaignRuleOn();
  const counts = new Map<string, number>(); // `${alcId}|${platform}|${day}` -> campaign posts detected automatically
  const others = new Map<string, number>(); // same key -> posts without a campaign hashtag
  const postsOnDate = new Map<string, typeof posts>(); // `${alcId}|${platform}`
  for (const p of posts) {
    const key = `${p.alcId}|${p.platform}|${p.publishedDate}`;
    const map = !ruleOn || p.campaign ? counts : others;
    map.set(key, (map.get(key) ?? 0) + 1);
    if (p.publishedDate === query.date) {
      const k = `${p.alcId}|${p.platform}`;
      postsOnDate.set(k, [...(postsOnDate.get(k) ?? []), p]);
    }
  }
  const viewPost = (p: (typeof posts)[number]) => ({
    permalink: p.permalink ?? null,
    productType: p.productType ?? null,
    mediaType: p.mediaType ?? null,
    likeCount: p.likeCount ?? null,
    commentsCount: p.commentsCount ?? null,
    viewCount: p.viewCount ?? null,
    publishedAt: p.publishedAt,
    caption: p.caption ? p.caption.slice(0, 120) : null,
    campaign: !ruleOn || !!p.campaign,
  });
  const n = (m: Map<string, number>, id: string, platform: string, day: string) => m.get(`${id}|${platform}|${day}`) ?? 0;
  const manual = new Map<string, ManualInfo>(); // `${alcId}|${platform}|${day}`
  for (const m of manualChecks) {
    manual.set(`${m.alcId}|${m.platform}|${m.date}`, { status: m.status as ManualInfo["status"], postUrl: m.postUrl ?? null, checkedByEmail: m.checkedByEmail, checkedAt: m.checkedAt });
  }

  // Days before the campaign start are not tracked (shown as "-").
  const campaignFrom = campaignStart();
  const ps = (day: string, ...rest: Parameters<typeof platformStatus> extends [string, ...infer R] ? R : never) =>
    day < campaignFrom ? { status: "FUTURE" as DayStatus, source: null } : platformStatus(day, ...rest);
  const rows = alcs.map((a) => {
    const id = String(a._id as Types.ObjectId);
    const metaSync = a.instagramSync ?? null;
    const igSync = effectiveInstagramSync(metaSync, a.instagramPublicSync);
    const fbSync = a.facebookSync ?? null;
    const igPosts = postsOnDate.get(`${id}|INSTAGRAM`) ?? [];
    const fbPosts = postsOnDate.get(`${id}|FACEBOOK`) ?? [];
    const igManual = manual.get(`${id}|INSTAGRAM|${query.date}`) ?? null;
    const fbManual = manual.get(`${id}|FACEBOOK|${query.date}`) ?? null;
    const ig = ps(query.date, today, n(counts, id, "INSTAGRAM", query.date), igSync, igManual, a.instagram, n(others, id, "INSTAGRAM", query.date));
    const fbConnected = a.facebookConnection?.status === "CONNECTED" || !!a.facebookPartner?.pageId;
    const fb = facebookOnlyIfConnected(ps(query.date, today, n(counts, id, "FACEBOOK", query.date), fbSync, fbManual, a.facebook, n(others, id, "FACEBOOK", query.date)), fbConnected);
    const ytSync = a.youtubeSync ?? null;
    const ytPosts = postsOnDate.get(`${id}|YOUTUBE`) ?? [];
    const ytManual = manual.get(`${id}|YOUTUBE|${query.date}`) ?? null;
    const ytProfile = a.youtube ?? { status: "MISSING" };
    const yt = ps(query.date, today, n(counts, id, "YOUTUBE", query.date), ytSync, ytManual, ytProfile, n(others, id, "YOUTUBE", query.date));
    return {
      _id: id,
      alcCode: a.alcCode,
      alcName: a.alcName,
      district: a.district ?? null,
      status: rowStatus(ig.status, fb.status, [yt.status]),
      instagram: {
        status: ig.status,
        source: ig.source,
        handle: a.instagram?.handle ?? null,
        profileUrl: a.instagram?.url ?? null,
        manual: igManual,
        posts: igPosts.map(viewPost),
        sync: { status: igSync?.status ?? "PENDING", lastSuccessAt: igSync?.lastSuccessAt ?? null, error: metaSync?.error ?? null },
      },
      facebook: {
        status: fb.status,
        source: fb.source,
        profileUrl: a.facebook?.url ?? null,
        linkStatus: a.facebook?.status ?? "MISSING",
        manual: fbManual,
        posts: fbPosts.map(viewPost),
        sync: { status: fbSync?.status ?? "PENDING", lastSuccessAt: fbSync?.lastSuccessAt ?? null, error: fbSync?.error ?? null },
      },
      youtube: {
        status: yt.status,
        source: yt.source,
        profileUrl: a.youtube?.url ?? null,
        manual: ytManual,
        posts: ytPosts.map(viewPost),
        sync: { status: ytSync?.status ?? "PENDING", lastSuccessAt: ytSync?.lastSuccessAt ?? null, error: ytSync?.error ?? null },
      },
      week: days.map((d) => {
        const igN = counts.get(`${id}|INSTAGRAM|${d}`) ?? 0;
        const fbN = counts.get(`${id}|FACEBOOK|${d}`) ?? 0;
        const ytN = counts.get(`${id}|YOUTUBE|${d}`) ?? 0;
        return {
          day: d,
          instagram: ps(d, today, igN, igSync, manual.get(`${id}|INSTAGRAM|${d}`) ?? null, a.instagram, n(others, id, "INSTAGRAM", d)).status,
          facebook: facebookOnlyIfConnected(ps(d, today, fbN, fbSync, manual.get(`${id}|FACEBOOK|${d}`) ?? null, a.facebook, n(others, id, "FACEBOOK", d)), fbConnected).status,
          youtube: ps(d, today, ytN, ytSync, manual.get(`${id}|YOUTUBE|${d}`) ?? null, a.youtube ?? { status: "MISSING" }, n(others, id, "YOUTUBE", d)).status,
          instagramPosts: igN,
          facebookPosts: fbN,
          youtubePosts: ytN,
        };
      }),
    };
  });

  const summary = {
    total: rows.length,
    posted: rows.filter((r) => r.status === "POSTED").length,
    notPosted: rows.filter((r) => r.status === "NOT_POSTED").length,
    toCheck: rows.filter((r) => r.status === "TO_CHECK").length,
    instagramPosted: rows.filter((r) => r.instagram.status === "POSTED").length,
    facebookPosted: rows.filter((r) => r.facebook.status === "POSTED").length,
    youtubePosted: rows.filter((r) => r.youtube.status === "POSTED").length,
    totalPosts: rows.reduce(
      (t, r) =>
        t +
        Math.max(r.instagram.posts.filter((p) => p.campaign).length, r.instagram.status === "POSTED" ? 1 : 0) +
        Math.max(r.facebook.posts.filter((p) => p.campaign).length, r.facebook.status === "POSTED" ? 1 : 0),
      0,
    ),
    reels: rows.reduce((t, r) => t + [...r.instagram.posts, ...r.facebook.posts].filter((p) => p.campaign && p.productType === "REELS").length, 0),
  };

  let filtered = query.status ? rows.filter((r) => r.status === query.status) : rows;
  if (query.sort === "alcName") filtered = [...filtered].sort((x, y) => x.alcName.localeCompare(y.alcName, "en", { sensitivity: "base" }));
  else if (query.sort === "status") filtered = [...filtered].sort((x, y) => ROW_ORDER[x.status] - ROW_ORDER[y.status] || x.alcCode.localeCompare(y.alcCode));

  const total = filtered.length;
  const start = (query.page - 1) * query.pageSize;
  return {
    date: query.date,
    today,
    days,
    summary,
    items: filtered.slice(start, start + query.pageSize),
    allItems: filtered,
    total,
    page: query.page,
    pageSize: query.pageSize,
    totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
  };
}
