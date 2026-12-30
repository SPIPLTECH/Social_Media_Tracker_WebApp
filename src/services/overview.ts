import { Types } from "mongoose";
import { ALC } from "@/models/ALC";
import { SocialPost } from "@/models/SocialPost";
import { ManualCheck } from "@/models/ManualCheck";
import { addDays, dayRange, istDay } from "@/lib/dates";
import { CAMPAIGN_DISTRICTS } from "@/lib/districts";
import { campaignPostFilter } from "@/lib/campaign";
import { getDailyTracking } from "./tracking";

/**
 * Aggregates for the overview, district and ALC pages. Only measured data is used:
 * post counts (automatic + DCU-confirmed), public views (Reels) and likes/comments.
 * Reach is never shown because Meta does not provide it for other people's accounts.
 */

interface Totals {
  posts: number;
  views: number;
  likes: number;
  comments: number;
}
const emptyTotals = (): Totals => ({ posts: 0, views: 0, likes: 0, comments: 0 });
type AlcTotals = Totals & { instagramPosts: number; facebookPosts: number; youtubePosts: number; lastPostDate: string | null };
const emptyAlcTotals = (): AlcTotals => ({ ...emptyTotals(), instagramPosts: 0, facebookPosts: 0, youtubePosts: 0, lastPostDate: null });

/** Adds one platform's post count to the right per-platform counter. */
function addPlatformPosts(t: AlcTotals, platform: string, n: number) {
  if (platform === "INSTAGRAM") t.instagramPosts += n;
  else if (platform === "FACEBOOK") t.facebookPosts += n;
  else if (platform === "YOUTUBE") t.youtubePosts += n;
}

/** First day counted in campaign totals (CAMPAIGN_START_DATE=YYYY-MM-DD); older posts are ignored. */
export function campaignStart(): string {
  const d = process.env.CAMPAIGN_START_DATE?.trim();
  return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : "0000-00-00";
}

/** Per-ALC totals over the last `days` days (ending today, IST); `null` = since the campaign start. */
async function alcTotals(alcIds: Types.ObjectId[], days: number | null) {
  const from = days ? addDays(istDay(), -(days - 1)) : campaignStart();
  const [auto, manual] = await Promise.all([
    SocialPost.aggregate<{ _id: { alcId: Types.ObjectId; platform: string }; posts: number; views: number; likes: number; comments: number }>([
      { $match: { alcId: { $in: alcIds }, publishedDate: { $gte: from }, ...campaignPostFilter() } },
      {
        $group: {
          _id: { alcId: "$alcId", platform: "$platform" },
          posts: { $sum: 1 },
          views: { $sum: { $ifNull: ["$viewCount", 0] } },
          likes: { $sum: { $ifNull: ["$likeCount", 0] } },
          comments: { $sum: { $ifNull: ["$commentsCount", 0] } },
        },
      },
    ]),
    // DCU-confirmed posts on days where nothing was detected automatically.
    ManualCheck.aggregate<{ _id: { alcId: Types.ObjectId; platform: string; date: string } }>([
      { $match: { alcId: { $in: alcIds }, date: { $gte: from }, status: "POSTED" } },
      { $group: { _id: { alcId: "$alcId", platform: "$platform", date: "$date" } } },
    ]),
  ]);

  const autoDays = new Set(
    (await SocialPost.aggregate<{ _id: { alcId: Types.ObjectId; platform: string; date: string } }>([
      { $match: { alcId: { $in: alcIds }, publishedDate: { $gte: from }, ...campaignPostFilter() } },
      { $group: { _id: { alcId: "$alcId", platform: "$platform", date: "$publishedDate" } } },
    ])).map((d) => `${d._id.alcId}|${d._id.platform}|${d._id.date}`),
  );

  const map = new Map<string, AlcTotals>();
  const get = (id: string) => {
    let t = map.get(id);
    if (!t) map.set(id, (t = emptyAlcTotals()));
    return t;
  };
  const seen = (t: AlcTotals, date: string) => {
    if (!t.lastPostDate || date > t.lastPostDate) t.lastPostDate = date;
  };
  for (const key of autoDays) {
    const [alcId, , date] = key.split("|");
    seen(get(alcId), date);
  }
  for (const a of auto) {
    const t = get(String(a._id.alcId));
    t.posts += a.posts;
    t.views += a.views;
    t.likes += a.likes;
    t.comments += a.comments;
    addPlatformPosts(t, a._id.platform, a.posts);
  }
  for (const m of manual) {
    if (autoDays.has(`${m._id.alcId}|${m._id.platform}|${m._id.date}`)) continue;
    const t = get(String(m._id.alcId));
    seen(t, m._id.date);
    t.posts += 1;
    addPlatformPosts(t, m._id.platform, 1);
  }
  return map;
}

/**
 * Posts counted more than once because several ALCs registered the same account. Per-ALC totals keep them
 * (each ALC did "post"), but district and overall totals must count every post once. Returns what to
 * subtract per district and overall.
 */
async function sharedPostExtras(alcDistrict: Map<string, string>, days: number | null) {
  const from = days ? addDays(istDay(), -(days - 1)) : campaignStart();
  const ids = [...alcDistrict.keys()].map((id) => new Types.ObjectId(id));
  const groups = ids.length
    ? await SocialPost.aggregate<{ _id: { platform: string; externalId: string }; alcIds: Types.ObjectId[]; views: number; likes: number; comments: number }>([
        { $match: { alcId: { $in: ids }, publishedDate: { $gte: from }, ...campaignPostFilter() } },
        {
          $group: {
            _id: { platform: "$platform", externalId: "$externalId" },
            alcIds: { $push: "$alcId" },
            views: { $first: { $ifNull: ["$viewCount", 0] } },
            likes: { $first: { $ifNull: ["$likeCount", 0] } },
            comments: { $first: { $ifNull: ["$commentsCount", 0] } },
          },
        },
        { $match: { "alcIds.1": { $exists: true } } },
      ])
    : [];
  const byDistrict = new Map<string, Totals>();
  const overall = emptyTotals();
  const take = (t: Totals, n: number, g: (typeof groups)[number]) => {
    t.posts += n;
    t.views += n * g.views;
    t.likes += n * g.likes;
    t.comments += n * g.comments;
  };
  for (const g of groups) {
    take(overall, g.alcIds.length - 1, g);
    const perDistrict = new Map<string, number>();
    for (const id of g.alcIds) {
      const d = alcDistrict.get(String(id)) ?? "";
      perDistrict.set(d, (perDistrict.get(d) ?? 0) + 1);
    }
    for (const [d, n] of perDistrict) {
      if (n < 2) continue;
      const t = byDistrict.get(d) ?? emptyTotals();
      take(t, n - 1, g);
      byDistrict.set(d, t);
    }
  }
  return { byDistrict, overall };
}

export async function districtOverview(scope: Record<string, unknown>, days: number | null = 30) {
  const today = istDay();
  const [alcs, tracking] = await Promise.all([
    ALC.find({ ...scope, isActive: true }, { district: 1 }).lean(),
    getDailyTracking({ date: today, page: 1, pageSize: 100000, windowDays: 1 }, scope),
  ]);
  const totalsByAlc = await alcTotals(
    alcs.map((a) => a._id),
    days,
  );

  const known = new Set<string>(CAMPAIGN_DISTRICTS);
  const extra = [...new Set(alcs.map((a) => a.district).filter((d): d is string => !!d && !known.has(d)))].sort();
  const names = [...CAMPAIGN_DISTRICTS, ...extra];
  const byDistrict = new Map(names.map((d) => [d, { district: d, alcs: 0, postedToday: 0, ...emptyTotals() }]));

  for (const a of alcs) {
    const d = byDistrict.get(a.district ?? "");
    if (!d) continue;
    d.alcs += 1;
    const t = totalsByAlc.get(String(a._id));
    if (t) {
      d.posts += t.posts;
      d.views += t.views;
      d.likes += t.likes;
      d.comments += t.comments;
    }
  }
  for (const r of tracking.allItems) {
    if (r.status !== "POSTED") continue;
    const d = byDistrict.get(r.district ?? "");
    if (d) d.postedToday += 1;
  }

  // A post of an account shared by several ALCs counts once in district and overall totals.
  const extras = await sharedPostExtras(new Map(alcs.map((a) => [String(a._id), a.district ?? ""])), days);
  for (const [name, x] of extras.byDistrict) {
    const d = byDistrict.get(name);
    if (!d) continue;
    d.posts -= x.posts;
    d.views -= x.views;
    d.likes -= x.likes;
    d.comments -= x.comments;
  }
  const districts = [...byDistrict.values()];
  const summed = districts.reduce(
    (acc, d) => ({ alcs: acc.alcs + d.alcs, postedToday: acc.postedToday + d.postedToday, posts: acc.posts + d.posts, views: acc.views + d.views, likes: acc.likes + d.likes, comments: acc.comments + d.comments }),
    { alcs: 0, postedToday: 0, ...emptyTotals() },
  );
  // Shared across districts too: remove what the per-district step did not already remove.
  const within = [...extras.byDistrict.values()].reduce((a, x) => ({ posts: a.posts + x.posts, views: a.views + x.views, likes: a.likes + x.likes, comments: a.comments + x.comments }), emptyTotals());
  const totals = {
    ...summed,
    posts: summed.posts - (extras.overall.posts - within.posts),
    views: summed.views - (extras.overall.views - within.views),
    likes: summed.likes - (extras.overall.likes - within.likes),
    comments: summed.comments - (extras.overall.comments - within.comments),
  };
  return {
    today,
    periodDays: days,
    totals: { ...totals, activeDistricts: districts.filter((d) => d.alcs > 0).length },
    districts,
  };
}

type TrackingRow = Awaited<ReturnType<typeof getDailyTracking>>["allItems"][number];

/** What stops an ALC from being tracked automatically, in words a DCU can act on. */
export function trackingIssues(r: TrackingRow, facebookConnection: string | null = null): string[] {
  const issues: string[] = [];
  const fbError = r.facebook.sync.error ?? "";
  if (!r.instagram.handle) issues.push("Instagram link missing or wrong");
  else if (r.instagram.sync.status === "NOT_PROFESSIONAL") issues.push("Instagram is a personal account - switch to Professional (free)");
  if (r.facebook.linkStatus === "MISSING" || r.facebook.linkStatus === "INVALID") issues.push("Facebook link missing or wrong");
  else if (/Not a Facebook Page link/.test(fbError)) issues.push("Facebook link is a post/reel link - add the Page link");
  if (facebookConnection === "EXPIRED") issues.push("Facebook Page access was removed - ask the centre to give Page access to Mkcl Vidarbha East again");
  else if (facebookConnection !== "CONNECTED" && r.facebook.profileUrl) issues.push("Facebook not connected - the centre must give Page access to Mkcl Vidarbha East");
  if (r.facebook.sync.status === "NO_DATA") issues.push("Facebook page not visible (private or removed)");
  return issues;
}

/** ALC-wise performance (DCU dashboard). `days = null` = totals since the start. */
export async function alcPerformance(scope: Record<string, unknown>, days: number | null = 30) {
  const tracking = await getDailyTracking({ date: istDay(), page: 1, pageSize: 100000, windowDays: 1 }, scope);
  const totals = await alcTotals(
    tracking.allItems.map((r) => new Types.ObjectId(r._id)),
    days,
  );
  const connections = new Map(
    (await ALC.find({ _id: { $in: tracking.allItems.map((r) => new Types.ObjectId(r._id)) } }, { "facebookConnection.status": 1 }).lean()).map((a) => [
      String(a._id),
      a.facebookConnection?.status ?? null,
    ]),
  );
  const items = tracking.allItems
    .map((r) => {
      const t = totals.get(r._id) ?? emptyAlcTotals();
      const facebookConnection = connections.get(r._id) ?? null;
      return {
        _id: r._id,
        alcCode: r.alcCode,
        alcName: r.alcName,
        district: r.district,
        instagramUrl: r.instagram.profileUrl,
        facebookUrl: r.facebook.profileUrl,
        issues: trackingIssues(r, facebookConnection),
        facebookConnected: facebookConnection === "CONNECTED",
        todayStatus: r.status,
        instagramToday: r.instagram.status,
        facebookToday: r.facebook.status,
        youtubeToday: r.youtube.status,
        youtubeUrl: r.youtube.profileUrl,
        ...t,
      };
    })
    .sort((a, b) => b.posts - a.posts || b.views - a.views || a.alcCode.localeCompare(b.alcCode));
  return { periodDays: days, items };
}

export type CalendarDayStatus = "COMPLETE" | "INCOMPLETE" | "NO_DATA" | "FUTURE";

/** Month calendar: per day, how many ALCs posted (any platform) and an overall colour. */
export async function trackingCalendar(scope: Record<string, unknown>, month: string, alcId?: string) {
  const [y, m] = month.split("-").map(Number);
  const first = `${month}-01`;
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const days = dayRange(first, last);
  const filter = alcId ? { ...scope, _id: new Types.ObjectId(alcId) } : scope;
  const data = await getDailyTracking({ date: last, page: 1, pageSize: 100000, windowDays: days.length }, filter);
  const today = data.today;

  return {
    month,
    today,
    totalAlcs: data.allItems.length,
    days: days.map((day, i) => {
      if (day > today) return { day, status: "FUTURE" as CalendarDayStatus, posted: 0, notPosted: 0, unknown: 0 };
      let posted = 0;
      let notPosted = 0;
      let unknown = 0;
      for (const r of data.allItems) {
        const w = r.week[i];
        if ([w.instagram, w.facebook, w.youtube].includes("POSTED")) posted++;
        else if (["NOT_POSTED", "NO_POST_YET"].includes(w.instagram) || ["NOT_POSTED", "NO_POST_YET"].includes(w.facebook)) notPosted++;
        else unknown++;
      }
      const total = data.allItems.length;
      const status: CalendarDayStatus = total === 0 || posted + notPosted === 0 ? "NO_DATA" : posted === total ? "COMPLETE" : "INCOMPLETE";
      return { day, status, posted, notPosted, unknown };
    }),
  };
}

export interface ActivityDay {
  day: string;
  /** ALCs with a post that day, per platform and on either platform. */
  instagram: number;
  facebook: number;
  youtube: number;
  posted: number;
  /** Views of posts published that day; null before the campaign start. */
  views: number | null;
}

/** Day-by-day posting activity for the charts (last `days` days, ending today). */
export async function activitySeries(scope: Record<string, unknown>, days = 30) {
  const today = istDay();
  const t = await getDailyTracking({ date: today, page: 1, pageSize: 100000, windowDays: days }, scope);
  const start = campaignStart();
  const ids = t.allItems.map((r) => new Types.ObjectId(r._id));
  const viewsByDay = new Map(
    (
      await SocialPost.aggregate<{ _id: string; views: number }>([
        { $match: { alcId: { $in: ids }, publishedDate: { $gte: t.days[0] > start ? t.days[0] : start }, ...campaignPostFilter() } },
        // A post of an account shared by several ALCs counts once.
        { $group: { _id: { day: "$publishedDate", platform: "$platform", externalId: "$externalId" }, views: { $first: { $ifNull: ["$viewCount", 0] } } } },
        { $group: { _id: "$_id.day", views: { $sum: "$views" } } },
      ])
    ).map((v) => [v._id, v.views]),
  );

  const byDistrict: Record<string, number[]> = {};
  const series: ActivityDay[] = t.days.map((day) => ({ day, instagram: 0, facebook: 0, youtube: 0, posted: 0, views: day >= start ? (viewsByDay.get(day) ?? 0) : null }));
  for (const r of t.allItems) {
    const d = r.district ?? "";
    const row = (byDistrict[d] ??= t.days.map(() => 0));
    r.week.forEach((w, i) => {
      // Nothing is counted before the campaign start (CAMPAIGN_START_DATE).
      if (w.day < start) return;
      const ig = w.instagram === "POSTED";
      const fb = w.facebook === "POSTED";
      const yt = w.youtube === "POSTED";
      if (ig) series[i].instagram++;
      if (fb) series[i].facebook++;
      if (yt) series[i].youtube++;
      if (ig || fb || yt) {
        series[i].posted++;
        row[i]++;
      }
    });
  }
  return { days: series, byDistrict };
}

export interface PublicDashboard {
  today: string;
  totalViews: number;
  totalAlcs: number;
  postedToday: number;
  districts: { district: string; alcs: number; postedToday: number; views: number; trend: number[] }[];
  activity: ActivityDay[];
}

let publicCache: { at: number; data: PublicDashboard } | null = null;

/** Public (unauthenticated) dashboard: aggregate numbers only, cached for 5 minutes. */
export async function publicOverview(): Promise<PublicDashboard> {
  if (publicCache && Date.now() - publicCache.at < 5 * 60_000) return publicCache.data;
  const [o, activity] = await Promise.all([districtOverview({}, null), activitySeries({})]);
  const data: PublicDashboard = {
    today: o.today,
    totalViews: o.totals.views,
    totalAlcs: o.totals.alcs,
    postedToday: o.totals.postedToday,
    districts: o.districts.map((d) => ({
      district: d.district,
      alcs: d.alcs,
      postedToday: d.postedToday,
      views: d.views,
      trend: (activity.byDistrict[d.district] ?? []).slice(-14),
    })),
    activity: activity.days,
  };
  publicCache = { at: Date.now(), data };
  return data;
}
