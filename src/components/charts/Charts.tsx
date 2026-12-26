"use client";

import { useId, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export const INDIGO = "#5146e5";
export const SKY = "#1ea5f5";
export const ROSE = "#e11d48";

const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/** Small smooth trend line with a soft fill. Needs at least two points to draw. */
export function Sparkline({ data, color = INDIGO, height = 56, label }: { data: number[]; color?: string; height?: number; label: string }) {
  const id = useId().replace(/:/g, "");
  const points = data.map((v, i) => ({ i, v }));
  return (
    <div style={{ height }} role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 4, right: 2, bottom: 2, left: 2 }}>
          <defs>
            <linearGradient id={`sp-${id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.28} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <Area type="monotone" dataKey="v" stroke={color} strokeWidth={2.5} fill={`url(#sp-${id})`} dot={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export interface ActivityPoint {
  day: string;
  instagram: number;
  facebook: number;
  youtube?: number;
}

const RANGES = [
  { days: 7, label: "7 days" },
  { days: 14, label: "14 days" },
  { days: 30, label: "30 days" },
];

function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: { name: string; value: number; color: string }[]; label?: string }) {
  if (!active || !payload?.length || !label) return null;
  return (
    <div className="rounded-xl bg-white px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium text-slate-900">{shortDay(label)}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-2 text-slate-600">
          <span className="size-2 rounded-full" style={{ background: p.color }} aria-hidden />
          {p.name}: <span className="font-semibold text-slate-900 tabular-nums">{p.value}</span> ALCs
        </p>
      ))}
    </div>
  );
}

/** ALCs that posted per day, Instagram vs Facebook, with a range switch. */
export function ActivityChart({ data, title = "ALCs posted per day", height = 240 }: { data: ActivityPoint[]; title?: string; height?: number }) {
  const [range, setRange] = useState(14);
  const id = useId().replace(/:/g, "");
  const shown = data.slice(-range);
  const hasYoutube = data.some((d) => (d.youtube ?? 0) > 0);

  return (
    <section className="glass rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
          <div className="mt-1 flex gap-4 text-xs text-slate-500">
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full" style={{ background: INDIGO }} aria-hidden />
              Instagram
            </span>
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full" style={{ background: SKY }} aria-hidden />
              Facebook
            </span>
            {hasYoutube && (
              <span className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full" style={{ background: ROSE }} aria-hidden />
                YouTube
              </span>
            )}
          </div>
        </div>
        <div className="flex gap-4" role="tablist" aria-label="Chart range">
          {RANGES.map((r) => (
            <button
              key={r.days}
              role="tab"
              aria-selected={range === r.days}
              onClick={() => setRange(r.days)}
              className={`relative pb-1.5 text-sm transition ${range === r.days ? "font-medium text-brand-600" : "text-slate-500 hover:text-slate-900"}`}
            >
              {r.label}
              {range === r.days && <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-brand-600" aria-hidden />}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3" style={{ height }} role="img" aria-label={`${title}, last ${range} days`}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={shown} margin={{ top: 10, right: 8, bottom: 0, left: -18 }}>
            <defs>
              <linearGradient id={`ig-${id}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={INDIGO} stopOpacity={0.22} />
                <stop offset="100%" stopColor={INDIGO} stopOpacity={0} />
              </linearGradient>
              <linearGradient id={`fb-${id}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={SKY} stopOpacity={0.22} />
                <stop offset="100%" stopColor={SKY} stopOpacity={0} />
              </linearGradient>
              <linearGradient id={`yt-${id}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={ROSE} stopOpacity={0.18} />
                <stop offset="100%" stopColor={ROSE} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="#e5e7f1" strokeDasharray="4 4" />
            <XAxis dataKey="day" tickFormatter={shortDay} tick={{ fill: "#757993", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={16} />
            <YAxis allowDecimals={false} tick={{ fill: "#757993", fontSize: 11 }} axisLine={false} tickLine={false} />
            <Tooltip content={<ChartTooltip />} cursor={{ stroke: "#c6caff", strokeWidth: 1 }} />
            <Area
              name="Instagram"
              type="monotone"
              dataKey="instagram"
              stroke={INDIGO}
              strokeWidth={2.5}
              fill={`url(#ig-${id})`}
              dot={{ r: 3, fill: INDIGO, strokeWidth: 0 }}
              activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }}
            />
            <Area
              name="Facebook"
              type="monotone"
              dataKey="facebook"
              stroke={SKY}
              strokeWidth={2.5}
              fill={`url(#fb-${id})`}
              dot={{ r: 3, fill: SKY, strokeWidth: 0 }}
              activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }}
            />
            {hasYoutube && (
              <Area
                name="YouTube"
                type="monotone"
                dataKey="youtube"
                stroke={ROSE}
                strokeWidth={2.5}
                fill={`url(#yt-${id})`}
                dot={{ r: 3, fill: ROSE, strokeWidth: 0 }}
                activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }}
              />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
