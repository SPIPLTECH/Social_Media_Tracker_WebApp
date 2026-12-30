"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, Clapperboard, Download, EyeOff, ExternalLink, Heart, Images, Image as ImageIcon, Link2, MessageCircle, RefreshCw, RotateCcw, Search, Video, X } from "lucide-react";
import { apiFetch, toQuery } from "@/lib/client/api";
import { addDays, formatDay } from "@/lib/dates";
import { Button, Card, EmptyState, ErrorState, PageHeader, Pagination, Skeleton } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/Toast";

export type DayStatus = "POSTED" | "NO_HASHTAG" | "NO_POST_YET" | "NOT_POSTED" | "NOT_TRACKABLE" | "NOT_CONNECTED" | "NOT_CHECKED" | "UNAVAILABLE" | "NO_ACCOUNT" | "FUTURE";
type RowStatus = "POSTED" | "NOT_POSTED" | "TO_CHECK" | "NO_DATA";
export type Platform = "INSTAGRAM" | "FACEBOOK" | "YOUTUBE";

const PLATFORM_NAME: Record<Platform, string> = { INSTAGRAM: "Instagram", FACEBOOK: "Facebook", YOUTUBE: "YouTube" };
export type ManualStatus = "POSTED" | "NOT_POSTED" | "UNAVAILABLE";

export interface Post {
  permalink: string | null;
  productType: string | null;
  mediaType: string | null;
  likeCount: number | null;
  commentsCount: number | null;
  viewCount?: number | null;
  publishedAt: string;
  caption: string | null;
  /** Has a campaign hashtag (only these count). */
  campaign?: boolean;
}
export interface Manual {
  status: ManualStatus;
  postUrl: string | null;
  checkedByEmail: string;
  checkedAt: string;
}
interface Row {
  _id: string;
  alcCode: string;
  alcName: string;
  district: string | null;
  status: RowStatus;
  instagram: { status: DayStatus; source: "API" | "MANUAL" | null; handle: string | null; profileUrl: string | null; manual: Manual | null; posts: Post[]; sync: { status: string; lastSuccessAt: string | null; error: string | null } };
  facebook: { status: DayStatus; source: "API" | "MANUAL" | null; profileUrl: string | null; linkStatus: string; manual: Manual | null; posts: Post[]; sync: { status: string; lastSuccessAt: string | null; error: string | null } };
  youtube?: { status: DayStatus; source: "API" | "MANUAL" | null; profileUrl: string | null; manual: Manual | null; posts: Post[] };
  week: { day: string; instagram: DayStatus; facebook: DayStatus; youtube?: DayStatus; instagramPosts: number }[];
}
interface TrackingResponse {
  date: string;
  today: string;
  days: string[];
  summary: { total: number; posted: number; notPosted: number; toCheck: number; instagramPosted: number; facebookPosted: number; totalPosts: number; reels: number };
  items: Row[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}
interface SyncOverview {
  configured: boolean;
  lastSuccessfulRunAt: string | null;
}

const STATUS: Record<DayStatus, { label: string; cls: string; dot: string }> = {
  POSTED: { label: "Posted", cls: "bg-emerald-50 text-emerald-700 ring-emerald-600/20", dot: "bg-emerald-500" },
  NO_HASHTAG: { label: "No hashtag", cls: "bg-orange-50 text-orange-800 ring-orange-600/25", dot: "bg-orange-400" },
  NO_POST_YET: { label: "No post yet", cls: "bg-red-50 text-red-700 ring-red-600/20", dot: "bg-red-300" },
  NOT_POSTED: { label: "Not posted", cls: "bg-red-50 text-red-700 ring-red-600/20", dot: "bg-red-500" },
  NOT_TRACKABLE: { label: "Can't see profile", cls: "bg-amber-50 text-amber-800 ring-amber-600/25", dot: "bg-amber-300" },
  NOT_CONNECTED: { label: "Not connected", cls: "bg-violet-50 text-violet-800 ring-violet-600/20", dot: "bg-violet-300" },
  NOT_CHECKED: { label: "Not checked", cls: "bg-amber-50 text-amber-800 ring-amber-600/25", dot: "bg-slate-200" },
  UNAVAILABLE: { label: "Profile unavailable", cls: "bg-slate-100 text-slate-600 ring-slate-500/20", dot: "bg-slate-400" },
  NO_ACCOUNT: { label: "No account", cls: "bg-slate-50 text-slate-500 ring-slate-300", dot: "bg-white ring-1 ring-slate-300" },
  FUTURE: { label: "—", cls: "bg-white text-slate-400 ring-slate-200", dot: "bg-white ring-1 ring-slate-200" },
};

const FILTER_KEYS = ["date", "q", "district", "status", "sort", "page"] as const;
type Filters = Record<(typeof FILTER_KEYS)[number], string>;
const MAX_CHECK_AGE_DAYS = 31;

const fmtTime = (d: string | null) => (d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "Never");

export function TrackingBoard({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const toast = useToast();
  const filters = useMemo(() => Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? ""])) as Filters, [params]);

  const [data, setData] = useState<TrackingResponse | null>(null);
  const [sync, setSync] = useState<SyncOverview | null>(null);
  const [districts, setDistricts] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [search, setSearch] = useState(filters.q);

  const setFilters = useCallback(
    (patch: Partial<Filters>, resetPage = true) => {
      const next = { ...filters, ...patch, ...(resetPage && !("page" in patch) ? { page: "" } : {}) };
      const qs = toQuery(next);
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [filters, pathname, router],
  );

  useEffect(() => {
    if (search === filters.q) return;
    const t = setTimeout(() => setFilters({ q: search }), 300);
    return () => clearTimeout(t);
  }, [search, filters.q, setFilters]);

  const query = toQuery({ ...filters });
  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      setError(null);
      try {
        setData(await apiFetch<TrackingResponse>(`/api/tracking/daily?${query}`));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load tracking data");
      } finally {
        setLoading(false);
      }
    },
    [query],
  );
  const loadSync = useCallback(() => apiFetch<SyncOverview>("/api/tracking/sync").then(setSync).catch(() => setSync(null)), []);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    loadSync();
    apiFetch<{ districts: string[] }>("/api/alcs/meta")
      .then((m) => setDistricts(m.districts))
      .catch(() => setDistricts([]));
  }, [loadSync]);

  async function checkNow() {
    setChecking(true);
    try {
      const run = await apiFetch<{ accountsChecked: number; newPosts: number; remaining: number; stopReason: string | null }>("/api/tracking/sync", { method: "POST" });
      const msg = `Checked ${run.accountsChecked} Instagram account(s), ${run.newPosts} new post(s)${run.remaining ? `; ${run.remaining} left for the next run` : ""}`;
      if (run.stopReason && !run.stopReason.startsWith("Time budget")) toast.warning(`${msg}. ${run.stopReason}`);
      else toast.success(msg);
      await Promise.all([load(true), loadSync()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Check failed");
    } finally {
      setChecking(false);
    }
  }

  async function mark(alcId: string, platform: Platform, status: ManualStatus | null, postUrl?: string | null) {
    if (!data) return false;
    try {
      if (status) await apiFetch("/api/tracking/manual", { method: "POST", body: JSON.stringify({ alcId, platform, date: data.date, status, postUrl: postUrl ?? null }) });
      else await apiFetch("/api/tracking/manual", { method: "DELETE", body: JSON.stringify({ alcId, platform, date: data.date }) });
      await load(true);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
      return false;
    }
  }

  const date = data?.date ?? filters.date;
  const today = data?.today;
  const isToday = !!today && date === today;
  const canMark = !!today && !!date && date <= today && date >= addDays(today, -MAX_CHECK_AGE_DAYS);
  const dateLabel = isToday ? "Today" : date ? formatDay(date, { weekday: "short", day: "numeric", month: "short" }) : "";
  const hasFilters = !!(filters.q || filters.district || filters.status);
  const s = data?.summary;

  return (
    <>
      <PageHeader
        title="Daily Tracking"
        description="Posts are detected automatically from each ALC's public Instagram, Facebook and YouTube. Use the buttons only where a profile cannot be seen."
        actions={
          <>
            <a href={`/api/tracking/daily/export?${toQuery({ ...filters, page: "", format: "xlsx" })}`} className="inline-flex h-9 items-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
              <Download className="size-4" /> Excel
            </a>
            <a href={`/api/tracking/daily/export?${toQuery({ ...filters, page: "", format: "csv" })}`} className="inline-flex h-9 items-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
              <Download className="size-4" /> CSV
            </a>
            <Button onClick={checkNow} loading={checking} disabled={sync?.configured === false}>
              <RefreshCw className="size-4" /> Check Instagram now
            </Button>
          </>
        }
      />

      {sync && !sync.configured && (
        <div className="mb-5 rounded-lg border border-amber-300 bg-amber-50 px-5 py-3 text-sm text-amber-900">
          <span className="font-semibold">Instagram auto-check is not connected yet.</span>{" "}
          {isSuperAdmin ? "Finish the Meta API setup (README → Meta API setup)." : "Until then, mark Instagram and Facebook manually below."}
        </div>
      )}

      {/* Date controls */}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="inline-flex items-center rounded-md border border-slate-300 bg-white">
          <button className="rounded-l-md p-2 text-slate-600 hover:bg-slate-50" onClick={() => date && setFilters({ date: addDays(date, -1) })} aria-label="Previous day">
            <ChevronLeft className="size-4" />
          </button>
          <input
            type="date"
            aria-label="Date"
            className="border-x border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:outline-none"
            value={date}
            max={today}
            onChange={(e) => e.target.value && setFilters({ date: e.target.value === today ? "" : e.target.value })}
          />
          <button
            className="rounded-r-md p-2 text-slate-600 hover:bg-slate-50 disabled:text-slate-300"
            onClick={() => date && setFilters({ date: addDays(date, 1) === today ? "" : addDays(date, 1) })}
            disabled={isToday}
            aria-label="Next day"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
        {!isToday && today && (
          <Button variant="secondary" size="sm" onClick={() => setFilters({ date: "" })}>
            Today
          </Button>
        )}
        <p className="text-sm text-slate-500">
          Last Instagram auto-check: <span className="font-medium text-slate-700">{fmtTime(sync?.lastSuccessfulRunAt ?? null)}</span>
        </p>
      </div>

      {/* Summary */}
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-6">
        <Tile label={`Posted · ${dateLabel}`} value={s?.posted} tone="green" active={filters.status === "POSTED"} onClick={() => setFilters({ status: filters.status === "POSTED" ? "" : "POSTED" })} />
        <Tile label="Not posted" value={s?.notPosted} tone="red" active={filters.status === "NOT_POSTED"} onClick={() => setFilters({ status: filters.status === "NOT_POSTED" ? "" : "NOT_POSTED" })} />
        <Tile label="To check" value={s?.toCheck} tone="amber" active={filters.status === "TO_CHECK"} onClick={() => setFilters({ status: filters.status === "TO_CHECK" ? "" : "TO_CHECK" })} />
        <Tile label="Instagram posted" value={s?.instagramPosted} suffix={s ? `· ${s.reels} reels` : undefined} />
        <Tile label="Facebook posted" value={s?.facebookPosted} />
        <Tile label="YouTube posted" value={(s as { youtubePosted?: number } | undefined)?.youtubePosted} />
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-4">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ALC code, name or @username" aria-label="Search" className="input pl-9" />
          </div>
          {districts.length > 1 && (
            <select aria-label="District" className="input w-auto" value={filters.district} onChange={(e) => setFilters({ district: e.target.value })}>
              <option value="">All districts</option>
              {districts.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          )}
          <select aria-label="Sort" className="input w-auto" value={filters.sort || "alcCode"} onChange={(e) => setFilters({ sort: e.target.value === "alcCode" ? "" : e.target.value })}>
            <option value="alcCode">Sort: ALC code</option>
            <option value="alcName">Sort: ALC name</option>
            <option value="status">Sort: not posted first</option>
          </select>
          {hasFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearch("");
                setFilters({ q: "", district: "", status: "" });
              }}
            >
              <X className="size-3.5" /> Clear
            </Button>
          )}
        </div>

        {error ? (
          <ErrorState message={error} onRetry={() => load()} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1320px] text-left text-sm">
              <thead className="border-b-2 border-slate-200 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">ALC</th>
                  <th className="px-4 py-2.5">Instagram · {dateLabel}</th>
                  <th className="px-4 py-2.5">Facebook · {dateLabel}</th>
                  <th className="px-4 py-2.5">YouTube · {dateLabel}</th>
                  <th className="px-4 py-2.5">
                    <div className="flex gap-1 normal-case">
                      {(data?.days ?? []).map((d) => (
                        <span key={d} className="w-4 text-center text-[10px] font-medium text-slate-400" title={formatDay(d)}>
                          {formatDay(d, { day: "numeric" })}
                        </span>
                      ))}
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {loading && !data
                  ? Array.from({ length: 8 }).map((_, i) => (
                      <tr key={i}>
                        {Array.from({ length: 5 }).map((__, j) => (
                          <td key={j} className="px-4 py-3">
                            <Skeleton className="h-4 w-full max-w-[180px]" />
                          </td>
                        ))}
                      </tr>
                    ))
                  : data?.items.map((r) => (
                      <tr key={r._id} className={`hover:bg-slate-50/60 ${loading ? "opacity-60" : ""}`}>
                        <td className="px-4 py-3">
                          <Link href={`/alcs/${r._id}`} className="font-medium text-slate-900 hover:text-brand-700">
                            {r.alcName}
                          </Link>
                          <p className="font-mono text-xs text-slate-500">
                            {r.alcCode}
                            {r.district && <span className="font-sans"> · {r.district}</span>}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <PlatformCell
                            platform="INSTAGRAM"
                            status={r.instagram.status}
                            source={r.instagram.source}
                            profileUrl={r.instagram.profileUrl}
                            profileLabel={r.instagram.handle ? `@${r.instagram.handle}` : null}
                            manual={r.instagram.manual}
                            posts={r.instagram.posts}
                            canMark={canMark && !(r.instagram.status === "POSTED" && r.instagram.source === "API")}
                            onMark={(st, url) => mark(r._id, "INSTAGRAM", st, url)}
                          />
                        </td>
                        <td className="px-4 py-3">
                          <PlatformCell
                            platform="FACEBOOK"
                            status={r.facebook.status}
                            source={r.facebook.source}
                            profileUrl={r.facebook.profileUrl}
                            profileLabel={r.facebook.profileUrl ? "Open profile" : null}
                            manual={r.facebook.manual}
                            posts={r.facebook.posts}
                            canMark={canMark && !(r.facebook.status === "POSTED" && r.facebook.source === "API")}
                            onMark={(st, url) => mark(r._id, "FACEBOOK", st, url)}
                          />
                        </td>
                        <td className="px-4 py-3">
                          <PlatformCell
                            platform="YOUTUBE"
                            status={r.youtube?.status ?? "NO_ACCOUNT"}
                            source={r.youtube?.source ?? null}
                            profileUrl={r.youtube?.profileUrl ?? null}
                            profileLabel={r.youtube?.profileUrl ? "Open channel" : null}
                            manual={r.youtube?.manual ?? null}
                            posts={r.youtube?.posts ?? []}
                            canMark={canMark && !!r.youtube?.profileUrl && !(r.youtube.status === "POSTED" && r.youtube.source === "API")}
                            onMark={(st, url) => mark(r._id, "YOUTUBE", st, url)}
                          />
                        </td>
                        <td className="px-4 py-3">
                          <WeekStrip week={r.week} />
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
            {data && data.items.length === 0 && !loading && (
              <EmptyState
                title={hasFilters ? "No ALCs match these filters" : "No ALCs to track"}
                description={hasFilters ? "Try changing or clearing the filters." : "Upload your ALC list from Data Imports to start tracking."}
              />
            )}
          </div>
        )}
        {data && <Pagination page={data.page} totalPages={data.totalPages} total={data.total} pageSize={data.pageSize} onPage={(p) => setFilters({ page: String(p) }, false)} />}
      </Card>

      <p className="mt-4 text-xs leading-relaxed text-slate-500">
        <span className="font-medium text-slate-600">How to check:</span> filter <em>To check</em>, open each profile, then press <Check className="inline size-3" /> Posted or <X className="inline size-3" /> Not posted (or{" "}
        <EyeOff className="inline size-3" /> if the profile does not open). &nbsp;Week strip: rows Instagram, Facebook, YouTube — <Dot s="POSTED" /> posted · <Dot s="NOT_POSTED" /> not posted ·{" "}
        <Dot s="NOT_CHECKED" /> not checked · <Dot s="UNAVAILABLE" /> unavailable. Meta does not share reach or views of other accounts.
      </p>
    </>
  );
}

function Dot({ s }: { s: DayStatus }) {
  return <span className={`inline-block size-2.5 rounded-sm align-middle ${STATUS[s].dot}`} />;
}

function WeekStrip({ week }: { week: Row["week"] }) {
  return (
    <div className="space-y-1">
      {(["instagram", "facebook", "youtube"] as const).map((p) => (
        <div key={p} className="flex gap-1">
          {week.map((d) => {
            const st: DayStatus = d[p] ?? "NO_ACCOUNT";
            return (
              <span
                key={d.day}
                title={`${p === "instagram" ? "Instagram" : p === "facebook" ? "Facebook" : "YouTube"} · ${formatDay(d.day)}: ${STATUS[st].label}${p === "instagram" && d.instagramPosts > 1 ? ` (${d.instagramPosts} posts)` : ""}`}
                className={`size-4 rounded-sm ${STATUS[st].dot}`}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** What the DCU can do about a status that is not automatic. */
function statusHint(platform: Platform, status: DayStatus): string | undefined {
  if (platform === "INSTAGRAM" && status === "NOT_TRACKABLE")
    return "Meta's API reads only Instagram Business/Creator accounts, even if a personal profile is public. Ask the centre to switch to a Professional account (free, 1 minute) - then it is tracked automatically. Until then, tick Posted / No.";
  if (status === "NO_HASHTAG") return "Posted, but no post had #AISobatShikuya, #VidarbhaAIAwareness or #MissionAIReady, so it is not counted. Ask the centre to add one of these hashtags (editing the caption is enough).";
  if (status === "NOT_CONNECTED") return "Facebook Page not connected yet. The centre must give Page access to Mkcl Vidarbha East (Page settings → Page access); it is tracked automatically after that.";
  if (status === "NOT_TRACKABLE") return "The profile is private, empty or was not found.";
  return undefined;
}

export function PlatformCell({
  platform,
  status,
  source,
  profileUrl,
  profileLabel,
  manual,
  posts,
  canMark,
  onMark,
}: {
  platform: Platform;
  status: DayStatus;
  source: "API" | "MANUAL" | null;
  profileUrl: string | null;
  profileLabel: string | null;
  manual: Manual | null;
  posts: Post[];
  canMark: boolean;
  onMark: (status: ManualStatus | null, postUrl?: string | null) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState(manual?.postUrl ?? "");

  async function run(key: string, st: ManualStatus | null, url?: string | null) {
    setBusy(key);
    const ok = await onMark(st, url);
    setBusy(null);
    if (ok) setLinkOpen(false);
  }

  const showActions = canMark && status !== "FUTURE";
  const btn = "inline-flex h-7 items-center gap-1 rounded border px-2 text-xs font-medium disabled:opacity-50";

  return (
    <div className="min-w-[230px] space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={`inline-flex whitespace-nowrap rounded-sm px-1 py-px text-[11px] font-bold uppercase leading-4 ${STATUS[status].cls}`}
          title={statusHint(platform, status)}
        >
          {platform === "INSTAGRAM" && status === "NOT_TRACKABLE" ? "Personal account" : STATUS[status].label}
        </span>
        {source === "API" && status === "POSTED" && <span className="text-[11px] text-slate-400">auto</span>}
        {source === "MANUAL" && manual && (
          <span className="text-[11px] text-slate-400" title={`${manual.checkedByEmail} · ${fmtTime(manual.checkedAt)}`}>
            by {manual.checkedByEmail.split("@")[0]}
          </span>
        )}
        {profileUrl ? (
          <a href={profileUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-xs text-brand-700 hover:underline">
            {profileLabel ?? "Profile"} <ExternalLink className="size-3" />
          </a>
        ) : (
          <span className="text-xs text-slate-400">No {PLATFORM_NAME[platform]} link</span>
        )}
      </div>

      {posts.length > 0 && (
        <ul className="space-y-1">
          {posts.map((p, i) => (
            <li key={i}>
              <PostChip post={p} />
            </li>
          ))}
        </ul>
      )}
      {manual?.postUrl && (
        <a href={manual.postUrl} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-[260px] items-center gap-1 truncate text-xs text-brand-700 hover:underline">
          <Link2 className="size-3 shrink-0" /> Post link
        </a>
      )}

      {showActions && (
        <div className="flex flex-wrap items-center gap-1">
          <button
            onClick={() => run("posted", "POSTED", manual?.postUrl ?? null)}
            disabled={!!busy}
            className={`${btn} ${manual?.status === "POSTED" ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-emerald-500 hover:text-emerald-700"}`}
            aria-label="Mark as posted"
          >
            <Check className="size-3.5" /> Posted
          </button>
          <button
            onClick={() => run("not", "NOT_POSTED")}
            disabled={!!busy}
            className={`${btn} ${manual?.status === "NOT_POSTED" ? "border-red-600 bg-red-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-red-500 hover:text-red-700"}`}
            aria-label="Mark as not posted"
          >
            <X className="size-3.5" /> No
          </button>
          <button
            onClick={() => run("unavail", "UNAVAILABLE")}
            disabled={!!busy}
            title="Profile is private or does not open"
            className={`${btn} ${manual?.status === "UNAVAILABLE" ? "border-slate-600 bg-slate-600 text-white" : "border-slate-300 bg-white text-slate-500 hover:text-slate-700"}`}
            aria-label="Mark profile as unavailable"
          >
            <EyeOff className="size-3.5" />
          </button>
          {manual?.status === "POSTED" && !linkOpen && (
            <button
              onClick={() => {
                setLink(manual.postUrl ?? "");
                setLinkOpen(true);
              }}
              className="px-1 text-xs text-brand-700 hover:underline"
            >
              {manual.postUrl ? "Edit link" : "+ link"}
            </button>
          )}
          {manual && (
            <button onClick={() => run("clear", null)} disabled={!!busy} className="rounded p-1 text-slate-400 hover:text-slate-700" aria-label="Clear check" title="Clear this check">
              <RotateCcw className="size-3.5" />
            </button>
          )}
        </div>
      )}

      {linkOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run("link", "POSTED", link.trim() || null);
          }}
          className="flex items-center gap-1"
        >
          <input
            autoFocus
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder={`Paste ${PLATFORM_NAME[platform]} post link`}
            className="input h-7 py-0 text-xs"
            aria-label="Post link"
          />
          <button type="submit" disabled={!!busy} className="h-7 rounded bg-brand-700 px-2 text-xs font-medium text-white hover:bg-brand-800 disabled:opacity-50">
            Save
          </button>
          <button type="button" onClick={() => setLinkOpen(false)} className="rounded p-1 text-slate-400 hover:text-slate-700" aria-label="Cancel">
            <X className="size-3.5" />
          </button>
        </form>
      )}
    </div>
  );
}

function PostChip({ post }: { post: Post }) {
  const isReel = post.productType === "REELS";
  const Icon = isReel ? Clapperboard : post.mediaType === "CAROUSEL_ALBUM" ? Images : post.mediaType === "VIDEO" ? Video : ImageIcon;
  const label = isReel ? "Reel" : post.mediaType === "CAROUSEL_ALBUM" ? "Carousel" : post.mediaType === "VIDEO" ? "Video" : "Post";
  const time = new Date(post.publishedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  const content = (
    <>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span className="font-medium">{label}</span>
      <span className="text-slate-400">{time}</span>
      {post.campaign === false && (
        <span className="rounded bg-orange-50 px-1 text-[10px] font-medium text-orange-700" title="No campaign hashtag - not counted">
          no #
        </span>
      )}
      {post.likeCount !== null && (
        <span className="inline-flex items-center gap-0.5 text-slate-500">
          <Heart className="size-3" aria-label="likes" /> {post.likeCount}
        </span>
      )}
      {post.viewCount !== null && post.viewCount !== undefined && (
        <span className="text-slate-500" title="Plays">
          ▶ {post.viewCount}
        </span>
      )}
      {post.commentsCount !== null && (
        <span className="inline-flex items-center gap-0.5 text-slate-500">
          <MessageCircle className="size-3" aria-label="comments" /> {post.commentsCount}
        </span>
      )}
    </>
  );
  return post.permalink ? (
    <a href={post.permalink} target="_blank" rel="noopener noreferrer" title={post.caption ?? undefined} className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-xs text-slate-700 hover:border-brand-300 hover:text-brand-700">
      {content}
    </a>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-xs text-slate-700">{content}</span>
  );
}

function Tile({ label, value, suffix, tone, onClick, active }: { label: string; value?: number; suffix?: string; tone?: "green" | "red" | "amber"; onClick?: () => void; active?: boolean }) {
  const color = tone === "green" ? "text-emerald-700" : tone === "red" ? "text-red-700" : tone === "amber" ? "text-amber-700" : "text-slate-900";
  const content = (
    <>
      <p className="truncate text-xs font-medium text-slate-500">{label}</p>
      {value === undefined ? (
        <Skeleton className="mt-2 h-6 w-14" />
      ) : (
        <p className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>
          {value.toLocaleString("en-IN")}
          {suffix && <span className="ml-1 text-sm font-normal text-slate-400">{suffix}</span>}
        </p>
      )}
    </>
  );
  const cls = `rounded-lg border bg-white p-4 text-left ${active ? "border-brand-500 ring-2 ring-brand-100" : "border-slate-200"}`;
  return onClick ? (
    <button onClick={onClick} aria-pressed={active} className={`${cls} transition-colors hover:border-slate-300`}>
      {content}
    </button>
  ) : (
    <div className={cls}>{content}</div>
  );
}
