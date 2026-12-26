"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, Download, List } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { addDays } from "@/lib/dates";
import { useToast } from "@/components/ui/Toast";
import { PlatformCell, type DayStatus, type Manual, type ManualStatus, type Platform, type Post } from "./TrackingBoard";

export interface PanelRow {
  _id: string;
  alcCode: string;
  alcName: string;
  instagram: { status: DayStatus; source: "API" | "MANUAL" | null; handle: string | null; profileUrl: string | null; manual: Manual | null; posts: Post[] };
  facebook: { status: DayStatus; source: "API" | "MANUAL" | null; profileUrl: string | null; manual: Manual | null; posts: Post[] };
  youtube?: { status: DayStatus; source: "API" | "MANUAL" | null; profileUrl: string | null; manual: Manual | null; posts: Post[] };
}

const MAX_CHECK_AGE_DAYS = 31;

const longDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function TrackingCalendar({
  today,
  selectedDate,
  selectedAlc,
  alcs,
  rows,
  districtLabel,
}: {
  today: string;
  selectedDate: string;
  selectedAlc: string;
  alcs: { _id: string; alcCode: string; alcName: string }[];
  rows: PanelRow[];
  districtLabel: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const toast = useToast();

  const go = (patch: Record<string, string | null>) => {
    const sp = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) sp.set(k, v);
      else sp.delete(k);
    }
    router.push(`${pathname}?${sp.toString()}`, { scroll: false });
  };
  const goDay = (d: string) => go({ date: d >= today ? null : d });

  const canMark = selectedDate <= today && selectedDate >= addDays(today, -MAX_CHECK_AGE_DAYS);
  async function mark(alcId: string, platform: Platform, status: ManualStatus | null, postUrl?: string | null) {
    try {
      if (status) await apiFetch("/api/tracking/manual", { method: "POST", body: JSON.stringify({ alcId, platform, date: selectedDate, status, postUrl: postUrl ?? null }) });
      else await apiFetch("/api/tracking/manual", { method: "DELETE", body: JSON.stringify({ alcId, platform, date: selectedDate }) });
      router.refresh();
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
      return false;
    }
  }

  const exportHref = (format: string) => `/api/tracking/daily/export?date=${selectedDate}&format=${format}`;

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Daily Tracking ({districtLabel})</h1>
          <p className="mt-1 text-sm text-slate-500">Day-wise Instagram, Facebook &amp; YouTube status of every ALC</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="ALC"
            value={selectedAlc}
            onChange={(e) => go({ alc: e.target.value === "ALL" ? null : e.target.value })}
            className="min-w-[230px] rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 shadow-sm outline-none focus:border-brand-600"
          >
            <option value="ALL">All ALCs</option>
            {alcs.map((a) => (
              <option key={a._id} value={a._id}>
                {a.alcName} ({a.alcCode})
              </option>
            ))}
          </select>
          <a href={exportHref("xlsx")} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <Download className="size-4" /> Excel
          </a>
          <Link href={`/tracking/details${selectedDate !== today ? `?date=${selectedDate}` : ""}`} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <List className="size-4" /> Detailed view
          </Link>
        </div>
      </div>

      <div>
        <section className="overflow-hidden glass rounded-xl">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={() => goDay(addDays(selectedDate, -1))} className="inline-flex size-8 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100" aria-label="Previous day">
                <ChevronLeft className="size-4" />
              </button>
              <input
                type="date"
                aria-label="Date"
                value={selectedDate}
                max={today}
                onChange={(e) => e.target.value && goDay(e.target.value)}
                className="input h-9 w-auto rounded-xl"
              />
              <button
                onClick={() => goDay(addDays(selectedDate, 1))}
                disabled={selectedDate >= today}
                className="inline-flex size-8 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                aria-label="Next day"
              >
                <ChevronRight className="size-4" />
              </button>
              <h2 className="text-sm font-semibold text-slate-900">{selectedDate === today ? `Today · ${longDate(selectedDate)}` : longDate(selectedDate)}</h2>
              {selectedDate !== today && (
                <button onClick={() => goDay(today)} className="text-xs font-medium text-brand-700 hover:underline">
                  Back to today
                </button>
              )}
            </div>
            <span className="text-xs text-slate-500">
              {rows.filter((r) => r.instagram.status === "POSTED" || r.facebook.status === "POSTED" || r.youtube?.status === "POSTED").length} of {rows.length} posted
            </span>
          </div>
          <div className="max-h-[720px] overflow-auto">
            <table className="w-full min-w-[860px] border-collapse text-left text-sm">
              <thead className="sticky top-0 bg-slate-50">
                <tr className="border-b-2 border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="px-4 py-3">ALC</th>
                  <th className="px-4 py-3">Instagram</th>
                  <th className="px-4 py-3">Facebook</th>
                  <th className="px-4 py-3">YouTube</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {rows.map((r) => (
                  <tr key={r._id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <Link href={`/alcs/${r._id}`} className="font-semibold text-slate-900 hover:text-brand-700">
                        {r.alcName}
                      </Link>
                      <div className="font-mono text-xs text-slate-400">{r.alcCode}</div>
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
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                      No ALCs yet. Upload your ALC list from Data Import.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
