"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/client/api";
import { AlertTriangle, ArrowDown, Check, Link2, Pencil, Search, X } from "lucide-react";

export interface AlcRow {
  _id: string;
  alcCode: string;
  alcName: string;
  district: string | null;
  instagramUrl: string | null;
  facebookUrl: string | null;
  issues: string[];
  facebookConnected?: boolean;
  todayStatus: string;
  instagramToday: string;
  facebookToday: string;
  youtubeToday?: string;
  youtubeUrl?: string | null;
  posts: number;
  instagramPosts: number;
  facebookPosts: number;
  youtubePosts?: number;
  views: number;
  likes: number;
  lastPostDate: string | null;
}

type Filter = "ALL" | "POSTED" | "PENDING" | "FIX";
type SortKey = "posts" | "views" | "lastPostDate" | "alcName";

const fmt = (n: number) => n.toLocaleString("en-IN");
const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

const PLATFORM_NAMES: Record<string, string> = { IG: "Instagram", FB: "Facebook", YT: "YouTube" };

/** IST calendar day, as used by the tracking data. */
const istToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

const TODAY_LABEL: Record<string, string> = {
  POSTED: "Posted today",
  NO_HASHTAG: "Posted, but without #AISobatShikuya, #VidarbhaAIAwareness or #MissionAIReady - not counted",
  NO_POST_YET: "Not posted yet today",
  NOT_POSTED: "Not posted",
  NOT_TRACKABLE: "Personal or private account - Meta can't read it automatically",
  NOT_CONNECTED: "Facebook Page not connected - send the centre the /connect link",
  NOT_CHECKED: "Not checked yet",
  UNAVAILABLE: "Not checked yet",
  NO_ACCOUNT: "No account",
};

/** Today's status for one platform: green when posted, grey otherwise. */
function PlatformChip({ label, status, href, connected = false }: { label: string; status: string; href: string | null; connected?: boolean }) {
  const posted = status === "POSTED";
  const none = status === "NO_ACCOUNT";
  const cls = posted ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20" : none ? "bg-transparent text-slate-300 ring-slate-200" : "bg-slate-50 text-slate-500 ring-slate-900/10";
  const body = (
    <>
      <span className={`size-1.5 rounded-full ${posted ? "bg-emerald-500" : none ? "bg-slate-200" : "bg-slate-300"}`} aria-hidden />
      {label}
    </>
  );
  const common = `inline-flex h-6 items-center gap-1.5 rounded-full px-2 text-xs font-medium ring-1 ring-inset ${cls}`;
  const title = `${PLATFORM_NAMES[label] ?? label}: ${TODAY_LABEL[status] ?? "Not checked yet"}${connected ? " · Page connected" : ""}`;
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" title={title} className={`${common} hover:ring-slate-900/30`}>
      {body}
    </a>
  ) : (
    <span title={title} className={common}>
      {body}
    </span>
  );
}

export function AlcBoard({
  items: allItems,
  showDistrict,
  district = null,
  onClearDistrict,
}: {
  items: AlcRow[];
  showDistrict: boolean;
  /** Only show ALCs of this district (chosen on the dashboard's district strip). */
  district?: string | null;
  onClearDistrict?: () => void;
}) {
  const items = useMemo(() => (district ? allItems.filter((a) => a.district === district) : allItems), [allItems, district]);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");
  const [sort, setSort] = useState<SortKey>("posts");

  const postedCount = items.filter((a) => a.todayStatus === "POSTED").length;
  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return items
      .filter((a) => (filter === "ALL" ? true : filter === "POSTED" ? a.todayStatus === "POSTED" : filter === "FIX" ? a.issues.length > 0 : a.todayStatus !== "POSTED"))
      .filter((a) => !term || a.alcName.toLowerCase().includes(term) || a.alcCode.toLowerCase().includes(term))
      .sort((a, b) => {
        if (sort === "alcName") return a.alcName.localeCompare(b.alcName);
        if (sort === "lastPostDate") return (b.lastPostDate ?? "").localeCompare(a.lastPostDate ?? "") || b.posts - a.posts;
        return b[sort] - a[sort] || a.alcName.localeCompare(b.alcName);
      });
  }, [items, q, filter, sort]);

  const tabs: { key: Filter; label: string; count: number }[] = [
    { key: "ALL", label: "All", count: items.length },
    { key: "POSTED", label: "Posted today", count: postedCount },
    { key: "PENDING", label: "Not yet", count: items.length - postedCount },
    { key: "FIX", label: "Needs fixing", count: items.filter((a) => a.issues.length > 0).length },
  ];

  const th = (key: SortKey, label: string, align = "text-right") => (
    <th className={`px-4 py-3 font-medium ${align}`}>
      <button onClick={() => setSort(key)} className={`inline-flex items-center gap-1 hover:text-slate-900 ${sort === key ? "text-slate-900" : ""}`}>
        {label}
        {sort === key && <ArrowDown className="size-3" aria-hidden />}
      </button>
    </th>
  );

  return (
    <section className="glass overflow-hidden rounded-2xl">
      <div className="flex flex-wrap items-center gap-3 p-3">
        <div className="flex max-w-full overflow-x-auto rounded-xl bg-slate-100 p-1" role="tablist" aria-label="Filter ALCs">
          {tabs.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={filter === t.key}
              onClick={() => setFilter(t.key)}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium transition ${filter === t.key ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-900"}`}
            >
              {t.label}
              <span className={`tabular-nums ${filter === t.key ? "text-brand-500" : "text-slate-400"}`}>{t.count}</span>
            </button>
          ))}
        </div>
        {district && (
          <button
            onClick={onClearDistrict}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand-50 px-3 text-sm font-medium text-brand-700 hover:bg-brand-100"
            aria-label={`Show all districts (now ${district})`}
          >
            {district}
            <X className="size-3.5" aria-hidden />
          </button>
        )}
        <CopyConnectLink />
        <label className="relative w-full sm:w-64">
          <span className="sr-only">Search ALCs</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or code" className="input rounded-xl pl-9" />
        </label>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[920px] text-left text-sm">
          <thead>
            <tr className="border-y border-slate-100 bg-slate-50 text-xs text-slate-500">
              {th("alcName", "ALC", "text-left pl-5")}
              <th className="px-4 py-3 font-medium">Today</th>
              <th className="px-4 py-3 text-right font-medium">Instagram</th>
              <th className="px-4 py-3 text-right font-medium">Facebook</th>
              <th className="px-4 py-3 text-right font-medium">YouTube</th>
              {th("posts", "Total posts")}
              {th("views", "Views")}
              {th("lastPostDate", "Last post")}
              <th className="px-4 py-3" aria-label="Actions" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {rows.map((a) => (
              <tr key={a._id} className="group hover:bg-brand-50/50">
                <td className="max-w-[300px] py-3 pl-5 pr-4">
                  <Link href={`/alcs/${a._id}`} className="block truncate font-medium text-slate-900 hover:text-brand-700" title={a.alcName}>
                    {a.alcName}
                  </Link>
                  <p className="text-xs text-slate-500">
                    {a.alcCode}
                    {showDistrict && a.district ? ` · ${a.district}` : ""}
                  </p>
                  {filter === "FIX" &&
                    a.issues.map((i) => (
                      <p key={i} className="mt-1 flex items-start gap-1.5 text-xs text-amber-700">
                        <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
                        {i}
                      </p>
                    ))}
                  {filter !== "FIX" && a.issues.length > 0 && (
                    <p className="mt-0.5 flex items-center gap-1 text-xs text-amber-700" title={a.issues.join(" · ")}>
                      <AlertTriangle className="size-3" aria-hidden />
                      {a.issues.length === 1 ? "1 thing to fix" : `${a.issues.length} things to fix`}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3">
                  <span className="flex flex-wrap gap-1.5">
                    <PlatformChip label="IG" status={a.instagramToday} href={a.instagramUrl} />
                    <PlatformChip label="FB" status={a.facebookToday} href={a.facebookUrl} connected={a.facebookConnected} />
                    {a.youtubeUrl && <PlatformChip label="YT" status={a.youtubeToday ?? "NOT_CHECKED"} href={a.youtubeUrl} />}
                  </span>
                </td>
                <td className="px-4 py-3 text-right text-slate-600">{fmt(a.instagramPosts)}</td>
                <td className="px-4 py-3 text-right text-slate-600">{fmt(a.facebookPosts)}</td>
                <td className="px-4 py-3 text-right text-slate-600">{fmt(a.youtubePosts ?? 0)}</td>
                <td className="px-4 py-3 text-right font-semibold text-slate-900">{fmt(a.posts)}</td>
                <td className="px-4 py-3 text-right text-slate-600">{fmt(a.views)}</td>
                <td className="px-4 py-3 text-right text-slate-500">{a.lastPostDate ? shortDate(a.lastPostDate) : "—"}</td>
                <td className="px-4 py-3 text-right">
                  <Link
                    href={`/alcs/${a._id}`}
                    className="inline-flex size-8 items-center justify-center rounded-lg text-slate-400 hover:bg-brand-50 hover:text-brand-600"
                    aria-label={`Edit ${a.alcName}`}
                    title="Edit details"
                  >
                    <Pencil className="size-4" />
                  </Link>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-5 py-14 text-center text-slate-500">
                  {items.length === 0 ? "No ALCs yet. Upload your ALC list." : "No ALCs match."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Copies the public "Connect Facebook Page" link for DCUs to send to their centres. */
function CopyConnectLink() {
  const [copied, setCopied] = useState(false);
  async function copy() {
    const link = `${window.location.origin}/connect`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link", link);
    }
  }
  return (
    <button
      onClick={copy}
      title="Send this link to centres so they can connect their Facebook Page"
      className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-50 px-3 text-sm font-medium text-brand-700 hover:bg-brand-100"
    >
      {copied ? <Check className="size-4" aria-hidden /> : <Link2 className="size-4" aria-hidden />}
      {copied ? "Link copied" : "Copy Facebook connect link"}
    </button>
  );
}
