"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, Download, List } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { addDays } from "@/lib/dates";
import { useToast } from "@/components/ui/Toast";
import { PlatformCell, type DayStatus, type Manual, type ManualStatus, type Platform, type Post } from "./TrackingBoard";

export interface CalendarDay {
  day: string;
  status: "COMPLETE" | "INCOMPLETE" | "NO_DATA" | "FUTURE";
  posted: number;
  notPosted: number;
  unknown: number;
}

export interface PanelRow {
  _id: string;
  alcCode: string;
  alcName: string;
  instagram: { status: DayStatus; source: "API" | "MANUAL" | null; handle: string | null; profileUrl: string | null; manual: Manual | null; posts: Post[] };
  facebook: { status: DayStatus; source: "API" | "MANUAL" | null; profileUrl: string | null; manual: Manual | null; posts: Post[] };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/**
 * Day colour. All ALCs: a single-hue sequential ramp by share of ALCs that posted (light -> dark green),
 * grey when there is no data. One ALC: posted (green) / not posted (red) / no data (grey).
 */
const RAMP = [
  { min: 0, cls: "bg-emerald-50 text-emerald-800" },
  { min: 0.25, cls: "bg-emerald-100 text-emerald-800" },
  { min: 0.5, cls: "bg-emerald-300 text-emerald-800" },
  { min: 0.75, cls: "bg-emerald-600 text-white" },
  { min: 1, cls: "bg-emerald-800 text-white" },
];
function dayClass(d: CalendarDay, single: boolean): string {
  if (d.status === "FUTURE") return "bg-white text-slate-300 ring-1 ring-slate-200";
  if (d.status === "NO_DATA") return "bg-slate-100 text-slate-500";
  const known = d.posted + d.notPosted;
  if (single) return d.posted ? "bg-emerald-600 text-white" : "bg-red-100 text-red-700";
  const share = known ? d.posted / (d.posted + d.notPosted + d.unknown) : 0;
  let cls = RAMP[0].cls;
  for (const r of RAMP) if (share >= r.min) cls = r.cls;
  return cls;
}
function dayLabel(d: CalendarDay, single: boolean): string {
  if (d.status === "FUTURE") return "upcoming";
  if (d.status === "NO_DATA") return "no data";
  if (single) return d.posted ? "posted" : "not posted";
  return `${d.posted} of ${d.posted + d.notPosted + d.unknown} ALCs posted`;
}
const MAX_CHECK_AGE_DAYS = 31;

export function TrackingCalendar({
  month,
  today,
  selectedDate,
  selectedAlc,
  alcs,
  days,
  rows,
  districtLabel,
}: {
  month: string;
  today: string;
  selectedDate: string;
  selectedAlc: string;
  alcs: { _id: string; alcCode: string; alcName: string }[];
  days: CalendarDay[];
  rows: PanelRow[];
  districtLabel: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const toast = useToast();
  const [y, m] = month.split("-").map(Number);
  const single = selectedAlc !== "ALL";
  const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();

  const go = (patch: Record<string, string | null>) => {
    const sp = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) sp.set(k, v);
      else sp.delete(k);
    }
    router.push(`${pathname}?${sp.toString()}`, { scroll: false });
  };
  const shiftMonth = (delta: number) => {
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    go({ month: d.toISOString().slice(0, 7) });
  };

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
          <p className="mt-1 text-sm text-slate-500">Monthly posting calendar and date-wise Instagram &amp; Facebook status</p>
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

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        {/* Calendar */}
        <section className="glass rounded-xl  p-5 shadow-sm lg:col-span-5">
          <div className="mb-4 flex items-center justify-between">
            <button onClick={() => shiftMonth(-1)} className="inline-flex items-center gap-1 glass rounded-xl  px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              <ChevronLeft className="size-4" /> Prev
            </button>
            <h2 className="text-base font-bold text-slate-900">
              {MONTHS[m - 1]} {y}
            </h2>
            <button
              onClick={() => shiftMonth(1)}
              disabled={month >= today.slice(0, 7)}
              className="inline-flex items-center gap-1 glass rounded-xl  px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              Next <ChevronRight className="size-4" />
            </button>
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {WEEKDAYS.map((w) => (
              <div key={w} className="pb-1 text-center text-xs font-bold uppercase text-slate-400">
                {w}
              </div>
            ))}
            {Array.from({ length: firstWeekday }).map((_, i) => (
              <div key={`e${i}`} />
            ))}
            {days.map((d) => {
              const n = Number(d.day.slice(8));
              const selected = d.day === selectedDate;
              const total = d.posted + d.notPosted + d.unknown;
              return (
                <button
                  key={d.day}
                  type="button"
                  disabled={d.status === "FUTURE"}
                  onClick={() => go({ date: d.day === today ? null : d.day })}
                  title={`${d.day} — ${dayLabel(d, single)}`}
                  aria-label={`${d.day}: ${dayLabel(d, single)}`}
                  aria-pressed={selected}
                  className={`flex aspect-square flex-col items-center justify-center rounded-md text-sm font-semibold transition-shadow enabled:hover:shadow-md ${dayClass(d, single)} ${selected ? "ring-2 ring-brand-600 ring-offset-2" : ""} ${d.day === today ? "underline decoration-2 underline-offset-2" : ""}`}
                >
                  {n}
                  {!single && d.status !== "FUTURE" && d.status !== "NO_DATA" && total > 1 && <span className="text-[10px] font-medium opacity-80">{d.posted}/{total}</span>}
                </button>
              );
            })}
          </div>
          <div className="mt-5 flex flex-wrap gap-4 text-xs font-medium text-slate-500">
            {single ? (
              <>
                <Legend cls="bg-emerald-600" label="Posted" />
                <Legend cls="bg-red-100" label="Not posted" />
              </>
            ) : (
              <span className="flex items-center gap-1.5">
                Fewer
                {RAMP.map((r) => (
                  <span key={r.min} className={`size-3 rounded-sm ${r.cls.split(" ")[0]}`} />
                ))}
                More ALCs posted
              </span>
            )}
            <Legend cls="bg-slate-100 ring-1 ring-slate-200" label="No data" />
          </div>
        </section>

        {/* Selected date */}
        <section className="overflow-hidden glass rounded-xl  lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h2 className="text-sm font-bold text-slate-900">{selectedDate === today ? `Today · ${selectedDate}` : selectedDate}</h2>
            <span className="text-xs text-slate-500">
              {rows.filter((r) => r.instagram.status === "POSTED" || r.facebook.status === "POSTED").length} of {rows.length} posted
            </span>
          </div>
          <div className="max-h-[640px] overflow-auto">
            <table className="w-full min-w-[620px] border-collapse text-left text-sm">
              <thead className="sticky top-0 bg-slate-50">
                <tr className="border-b-2 border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="px-4 py-3">ALC</th>
                  <th className="px-4 py-3">Instagram</th>
                  <th className="px-4 py-3">Facebook</th>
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
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={3} className="px-4 py-10 text-center text-slate-500">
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

function Legend({ cls, label }: { cls: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`size-3 rounded ${cls}`} />
      {label}
    </span>
  );
}
