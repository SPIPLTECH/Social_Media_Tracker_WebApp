"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CheckCircle2, Eye, FileText, Heart, MapPin, Users } from "lucide-react";

export interface DistrictRow {
  district: string;
  alcs: number;
  postedToday: number;
  posts: number;
  views: number;
  likes: number;
  comments: number;
}

export interface OverviewData {
  today: string;
  periodDays: number;
  totals: DistrictRow & { activeDistricts: number };
  districts: DistrictRow[];
}

type Metric = "posts" | "views" | "postedToday";
const METRICS: { key: Metric; label: string }[] = [
  { key: "posts", label: "Posts" },
  { key: "views", label: "Reel views" },
  { key: "postedToday", label: "Posted today" },
];

const fmt = (n: number) => n.toLocaleString("en-IN");
const BAR_COLOR = "#5146e5"; // single-series brand indigo

export function DistrictOverview({ data, title, subtitle }: { data: OverviewData; title: string; subtitle: string }) {
  const [metric, setMetric] = useState<Metric>("posts");
  const { totals, districts, periodDays } = data;
  const metricLabel = METRICS.find((m) => m.key === metric)!.label;
  const todayPct = totals.alcs ? Math.round((totals.postedToday / totals.alcs) * 100) : 0;

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
        <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
      </div>

      {/* Summary */}
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat icon={FileText} tone="bg-brand-50 text-brand-700" label={`Posts · last ${periodDays} days`} value={fmt(totals.posts)} />
        <Stat icon={CheckCircle2} tone="bg-emerald-50 text-emerald-700" label="ALCs posted today" value={`${fmt(totals.postedToday)} / ${fmt(totals.alcs)}`} foot={`${todayPct}% of ALCs`} />
        <Stat icon={Eye} tone="bg-violet-50 text-violet-700" label="Reel views" value={fmt(totals.views)} foot={`${fmt(totals.likes)} likes · ${fmt(totals.comments)} comments`} />
        <Stat icon={Users} tone="bg-amber-50 text-amber-700" label="ALCs tracked" value={fmt(totals.alcs)} foot={`${totals.activeDistricts} of ${districts.length} districts active`} />
      </div>

      <div className="grid gap-6 xl:grid-cols-5">
        {/* Comparison chart */}
        <section className="min-w-0 glass rounded-xl p-5  xl:col-span-3">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">District comparison</h2>
              <p className="text-xs text-slate-500">{metricLabel}{metric === "postedToday" ? "" : ` · last ${periodDays} days`}</p>
            </div>
            <div role="group" aria-label="Measure" className="inline-flex rounded-sm bg-slate-100 p-0.5 text-xs">
              {METRICS.map((m) => (
                <button
                  key={m.key}
                  onClick={() => setMetric(m.key)}
                  aria-pressed={metric === m.key}
                  className={`rounded-sm px-2.5 py-1 font-medium ${metric === m.key ? "bg-white text-brand-700 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          {totals[metric] === 0 ? (
            <div className="flex h-72 items-center justify-center rounded-md bg-slate-50 text-sm text-slate-500">No {metricLabel.toLowerCase()} recorded yet.</div>
          ) : (
            <div className="h-72 w-full" role="img" aria-label={`Bar chart of ${metricLabel} by district`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={districts} margin={{ top: 8, right: 4, left: -8, bottom: 0 }} barCategoryGap="30%">
                  <CartesianGrid stroke="#f1f2f4" vertical={false} />
                  <XAxis dataKey="district" tick={{ fill: "#44546f", fontSize: 12 }} axisLine={{ stroke: "#dcdfe4" }} tickLine={false} />
                  <YAxis tick={{ fill: "#626f86", fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} width={44} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
                  <Tooltip
                    cursor={{ fill: "rgba(12,102,228,0.06)" }}
                    contentStyle={{ backgroundColor: "#172b4d", border: "none", borderRadius: 4, color: "#fff", fontSize: 12, padding: "6px 10px" }}
                    labelStyle={{ color: "#fff", fontWeight: 600 }}
                    itemStyle={{ color: "#dcdfe4" }}
                    formatter={(value) => [fmt(Number(value)), metricLabel]}
                  />
                  <Bar dataKey={metric} fill={BAR_COLOR} radius={[4, 4, 0, 0]} maxBarSize={48} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-xs font-medium text-slate-500 hover:text-brand-700">View as table</summary>
            <table className="mt-2 w-full text-left text-sm">
              <thead>
                <tr className="border-b-2 border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-1.5">District</th>
                  <th className="py-1.5 text-right">ALCs</th>
                  <th className="py-1.5 text-right">Posted today</th>
                  <th className="py-1.5 text-right">Posts</th>
                  <th className="py-1.5 text-right">Reel views</th>
                  <th className="py-1.5 text-right">Likes</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {districts.map((d) => (
                  <tr key={d.district} className="border-b border-slate-100">
                    <td className="py-1.5 font-medium text-slate-800">{d.district}</td>
                    <td className="py-1.5 text-right">{fmt(d.alcs)}</td>
                    <td className="py-1.5 text-right">{fmt(d.postedToday)}</td>
                    <td className="py-1.5 text-right">{fmt(d.posts)}</td>
                    <td className="py-1.5 text-right">{fmt(d.views)}</td>
                    <td className="py-1.5 text-right">{fmt(d.likes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </section>

        {/* Districts */}
        <section className="min-w-0 glass rounded-xl  xl:col-span-2">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-base font-semibold text-slate-900">Districts</h2>
            <p className="text-xs text-slate-500">ALCs that posted today, and posts in the last {periodDays} days</p>
          </div>
          <ul className="divide-y divide-slate-100">
            {districts.map((d) => {
              const pct = d.alcs ? Math.round((d.postedToday / d.alcs) * 100) : 0;
              return (
                <li key={d.district} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2 text-sm font-medium text-slate-800">
                      <MapPin className="size-4 text-slate-400" aria-hidden />
                      {d.district}
                    </span>
                    <span className="text-xs text-slate-500 tabular-nums">
                      {d.alcs ? (
                        <>
                          <span className="font-semibold text-slate-800">{d.postedToday}</span>/{d.alcs} today · {fmt(d.posts)} posts
                        </>
                      ) : (
                        "No ALCs yet"
                      )}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${d.district}: ${pct}% posted today`}>
                    <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <p className="mt-4 flex items-center gap-1.5 text-xs text-slate-500">
        <Heart className="size-3" aria-hidden />
        Based on each ALC&apos;s public Instagram and Facebook posts. Meta does not publish the reach of other people&apos;s accounts, so reach is not shown.
      </p>
    </div>
  );
}

function Stat({ icon: Icon, tone, label, value, foot }: { icon: typeof Eye; tone: string; label: string; value: string; foot?: string }) {
  return (
    <div className="glass rounded-xl p-4 ">
      <div className="flex items-center gap-2">
        <span className={`flex size-7 items-center justify-center rounded-md ${tone}`} aria-hidden>
          <Icon className="size-4" />
        </span>
        <p className="text-xs font-semibold text-slate-500">{label}</p>
      </div>
      <p className="mt-3 text-2xl font-semibold text-slate-900 tabular-nums">{value}</p>
      {foot && <p className="mt-0.5 text-xs text-slate-500">{foot}</p>}
    </div>
  );
}
