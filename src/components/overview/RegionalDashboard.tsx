"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { AlcRow } from "./AlcBoard";

const fmt = (n: number) => n.toLocaleString("en-IN");
const posted = (s: string | undefined) => s === "POSTED";

type Tab = "SUMMARY" | "DETAILS";
type Show = "ALL" | "POSTED" | "NOT_POSTED";

/**
 * MRCU dashboard, kept to three things: today's posted count across the region, a district picker with
 * Instagram / Facebook / YouTube counts, and an ALC-wise list with each platform's status.
 */
export function RegionalDashboard({ items, districts }: { items: AlcRow[]; districts: string[] }) {
  const [district, setDistrict] = useState<string>("");
  const [tab, setTab] = useState<Tab>("SUMMARY");
  const [show, setShow] = useState<Show>("ALL");
  const [q, setQ] = useState("");

  const inDistrict = useMemo(() => (district ? items.filter((a) => a.district === district) : items), [items, district]);
  const count = (rows: AlcRow[]) => ({
    alcs: rows.length,
    posted: rows.filter((a) => a.todayStatus === "POSTED").length,
    instagram: rows.filter((a) => posted(a.instagramToday)).length,
    facebook: rows.filter((a) => posted(a.facebookToday)).length,
    youtube: rows.filter((a) => posted(a.youtubeToday)).length,
  });
  const region = count(items);
  const sel = count(inDistrict);
  const perDistrict = districts.map((d) => ({ district: d, ...count(items.filter((a) => a.district === d)) })).filter((d) => d.alcs > 0);

  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    return inDistrict
      .filter((a) => (show === "ALL" ? true : show === "POSTED" ? a.todayStatus === "POSTED" : a.todayStatus !== "POSTED"))
      .filter((a) => !term || a.alcName.toLowerCase().includes(term) || a.alcCode.toLowerCase().includes(term))
      .sort((a, b) => (a.district ?? "").localeCompare(b.district ?? "") || a.alcCode.localeCompare(b.alcCode));
  }, [inDistrict, show, q]);

  const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);

  return (
    <div className="space-y-5">
      {/* 1. Region total */}
      <section className="rounded-2xl bg-brand-600 p-6 text-white shadow-lg shadow-brand-600/30">
        <p className="text-sm text-white/80">Today · ALCs posted across the region</p>
        <p className="mt-1 text-4xl font-semibold tabular-nums">
          {fmt(region.posted)} <span className="text-xl font-normal text-white/75">/ {fmt(region.alcs)}</span>
        </p>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/25">
          <div className="h-full rounded-full bg-white" style={{ width: `${pct(region.posted, region.alcs)}%` }} />
        </div>
        <p className="mt-2 text-sm text-white/80">{pct(region.posted, region.alcs)}% posted</p>
      </section>

      {/* 2. District picker with platform counts */}
      <section className="glass rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
            District
            <select className="input w-auto" value={district} onChange={(e) => setDistrict(e.target.value)}>
              <option value="">All districts</option>
              {perDistrict.map((d) => (
                <option key={d.district} value={d.district}>
                  {d.district}
                </option>
              ))}
            </select>
          </label>
          <div className="flex rounded-xl bg-slate-100 p-1" role="tablist">
            {(["SUMMARY", "DETAILS"] as const).map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={`h-8 rounded-lg px-4 text-sm font-medium ${tab === t ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-900"}`}
              >
                {t === "SUMMARY" ? "Summary" : "ALC details"}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile label="ALCs posted" value={sel.posted} of={sel.alcs} strong />
          <Tile label="On Instagram" value={sel.instagram} of={sel.alcs} />
          <Tile label="On Facebook" value={sel.facebook} of={sel.alcs} />
          <Tile label="On YouTube" value={sel.youtube} of={sel.alcs} />
        </div>

        {tab === "SUMMARY" && !district && (
          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="py-2 pr-3">District</th>
                  <th className="px-3 py-2 text-right">ALCs</th>
                  <th className="px-3 py-2 text-right">Posted</th>
                  <th className="px-3 py-2 text-right">Instagram</th>
                  <th className="px-3 py-2 text-right">Facebook</th>
                  <th className="px-3 py-2 text-right">YouTube</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {perDistrict.map((d) => (
                  <tr key={d.district} className="cursor-pointer hover:bg-brand-50/50" onClick={() => setDistrict(d.district)}>
                    <td className="py-2.5 pr-3 font-medium text-slate-900">{d.district}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{fmt(d.alcs)}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-slate-900">{fmt(d.posted)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{fmt(d.instagram)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{fmt(d.facebook)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{fmt(d.youtube)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 3. ALC-wise list */}
      {tab === "DETAILS" && (
        <section className="glass overflow-hidden rounded-2xl">
          <div className="flex flex-wrap items-center gap-3 p-3">
            <div className="flex rounded-xl bg-slate-100 p-1">
              {(["ALL", "POSTED", "NOT_POSTED"] as const).map((s) => (
                <button
                  key={s}
                  onClick={() => setShow(s)}
                  className={`h-8 rounded-lg px-3.5 text-sm font-medium ${show === s ? "bg-white text-brand-700 shadow-sm" : "text-slate-500 hover:text-slate-900"}`}
                >
                  {s === "ALL" ? `All ${sel.alcs}` : s === "POSTED" ? `Posted ${sel.posted}` : `Not posted ${sel.alcs - sel.posted}`}
                </button>
              ))}
            </div>
            <label className="relative w-full sm:ml-auto sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or code" className="input rounded-xl pl-9" aria-label="Search ALCs" />
            </label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-y border-slate-100 bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="py-2.5 pl-5 pr-3 font-medium">ALC</th>
                  <th className="px-3 py-2.5 font-medium">District</th>
                  <th className="px-3 py-2.5 text-center font-medium">Instagram</th>
                  <th className="px-3 py-2.5 text-center font-medium">Facebook</th>
                  <th className="px-3 py-2.5 text-center font-medium">YouTube</th>
                  <th className="px-3 py-2.5 font-medium">Today</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((a) => (
                  <tr key={a._id}>
                    <td className="py-2.5 pl-5 pr-3">
                      <p className="font-medium text-slate-900">{a.alcName}</p>
                      <p className="text-xs text-slate-500">{a.alcCode}</p>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{a.district ?? "—"}</td>
                    <td className="px-3 py-2.5 text-center">
                      <Mark on={posted(a.instagramToday)} />
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <Mark on={posted(a.facebookToday)} />
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <Mark on={posted(a.youtubeToday)} />
                    </td>
                    <td className="px-3 py-2.5">
                      {a.todayStatus === "POSTED" ? (
                        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">Posted</span>
                      ) : (
                        <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-700">Not posted</span>
                      )}
                    </td>
                  </tr>
                ))}
                {list.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                      No ALCs here.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function Tile({ label, value, of, strong = false }: { label: string; value: number; of: number; strong?: boolean }) {
  return (
    <div className={`rounded-xl p-4 ${strong ? "bg-brand-50" : "bg-slate-50"}`}>
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${strong ? "text-brand-700" : "text-slate-900"}`}>
        {fmt(value)} <span className="text-sm font-normal text-slate-500">/ {fmt(of)}</span>
      </p>
    </div>
  );
}

function Mark({ on }: { on: boolean }) {
  return on ? (
    <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">✓ Posted</span>
  ) : (
    <span className="text-xs text-slate-400">—</span>
  );
}
