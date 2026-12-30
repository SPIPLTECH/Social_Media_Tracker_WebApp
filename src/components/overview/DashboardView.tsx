"use client";

import { useMemo, useState } from "react";
import { Eye, FileText, Send, Users } from "lucide-react";
import { ActivityChart, type ActivityPoint } from "@/components/charts/Charts";
import { AlcBoard, type AlcRow } from "./AlcBoard";

const fmt = (n: number) => n.toLocaleString("en-IN");

/**
 * Dashboard body shared by DCU, MRCU and super admin. With more than one district, a district strip
 * filters the totals and the ALC table; the activity chart always covers every district shown.
 */
export function DashboardView({ items, activity, districts }: { items: AlcRow[]; activity: ActivityPoint[]; districts: string[] }) {
  const multi = districts.length > 1;
  const [district, setDistrict] = useState<string | null>(null);
  const shown = useMemo(() => (district ? items.filter((a) => a.district === district) : items), [items, district]);

  const posted = shown.filter((a) => a.todayStatus === "POSTED").length;
  const posts = shown.reduce((n, a) => n + a.posts, 0);
  const views = shown.reduce((n, a) => n + a.views, 0);

  const perDistrict = districts.map((d) => {
    const rows = items.filter((a) => a.district === d);
    return { district: d, alcs: rows.length, posted: rows.filter((a) => a.todayStatus === "POSTED").length, views: rows.reduce((n, a) => n + a.views, 0) };
  });

  return (
    <div className="space-y-5">
      {multi && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {perDistrict.map((d) => {
            const active = district === d.district;
            const pct = d.alcs ? Math.round((d.posted / d.alcs) * 100) : 0;
            return (
              <button
                key={d.district}
                onClick={() => setDistrict(active ? null : d.district)}
                aria-pressed={active}
                className={`rounded-2xl p-4 text-left transition ${active ? "bg-brand-600 text-white shadow-lg shadow-brand-600/30" : "glass hover:-translate-y-0.5 hover:shadow-lg"}`}
              >
                <p className={`text-sm font-medium ${active ? "text-white" : "text-slate-900"}`}>{d.district}</p>
                {d.alcs ? (
                  <p className={`mt-1 text-xs ${active ? "text-white/75" : "text-slate-500"}`}>
                    <span className={`text-lg font-semibold tabular-nums ${active ? "text-white" : "text-slate-900"}`}>{fmt(d.posted)}</span>/{fmt(d.alcs)} today
                  </p>
                ) : (
                  <p className={`mt-1 py-1 text-xs ${active ? "text-white/75" : "text-slate-400"}`}>No ALCs yet</p>
                )}
                <div className={`mt-2 h-1.5 overflow-hidden rounded-full ${active ? "bg-white/25" : "bg-slate-100"}`}>
                  <div className={`h-full rounded-full ${active ? "bg-white" : "bg-brand-600"}`} style={{ width: `${pct}%` }} />
                </div>
                <p className={`mt-2 text-xs ${active ? "text-white/75" : "text-slate-500"}`}>
                  <span className="tabular-nums">{fmt(d.views)}</span> views
                </p>
              </button>
            );
          })}
        </div>
      )}

      {/* A DCU (one district) sees no total-posts figure; likes are not shown to anyone. */}
      <div className={`grid grid-cols-2 gap-4 ${multi ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        <Stat icon={Users} tone="bg-brand-50 text-brand-600" label="ALCs" value={fmt(shown.length)} />
        <Stat icon={Send} tone="bg-white/20 text-white" label="Posted today" value={fmt(posted)} suffix={`/ ${fmt(shown.length)}`} highlight />
        {multi && <Stat icon={FileText} tone="bg-sky-50 text-sky-600" label="Total posts" value={fmt(posts)} />}
        <Stat icon={Eye} tone="bg-emerald-50 text-emerald-600" label="Total views" value={fmt(views)} />
      </div>

      <ActivityChart data={activity} title={multi ? "ALCs posted per day · all districts" : "ALCs posted per day"} height={220} />

      <AlcBoard items={items} showDistrict={multi} showTotals={multi} district={district} onClearDistrict={() => setDistrict(null)} />
    </div>
  );
}

function Stat({
  icon: Icon,
  tone,
  label,
  value,
  suffix,
  foot,
  highlight = false,
}: {
  icon: typeof Eye;
  tone: string;
  label: string;
  value: string;
  suffix?: string;
  foot?: string;
  highlight?: boolean;
}) {
  return (
    <div className={`rounded-2xl p-5 ${highlight ? "bg-gradient-to-br from-brand-600 to-brand-500 text-white shadow-lg shadow-brand-600/30" : "glass"}`}>
      <div className="flex items-center gap-2.5">
        <span className={`flex size-8 items-center justify-center rounded-full ${tone}`} aria-hidden>
          <Icon className="size-4" />
        </span>
        <p className={`text-sm ${highlight ? "text-white/80" : "text-slate-500"}`}>{label}</p>
      </div>
      <p className={`mt-3 text-3xl font-semibold tabular-nums ${highlight ? "text-white" : "text-slate-900"}`}>
        {value}
        {suffix && <span className={`ml-1.5 text-base font-normal ${highlight ? "text-white/60" : "text-slate-400"}`}>{suffix}</span>}
      </p>
      {foot && <p className={`mt-0.5 text-xs ${highlight ? "text-white/60" : "text-slate-400"}`}>{foot}</p>}
    </div>
  );
}
