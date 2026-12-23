import Link from "next/link";
import { ChevronRight, Eye, Send } from "lucide-react";
import { connectDB } from "@/lib/db";
import { publicOverview } from "@/services/overview";
import { ActivityChart, SKY, Sparkline } from "@/components/charts/Charts";

export const dynamic = "force-dynamic";

const fmt = (n: number) => n.toLocaleString("en-IN");

/** Public home: district-level totals only (no ALC names or links). */
export default async function PublicHome() {
  await connectDB();
  const data = await publicOverview();
  const pct = data.totalAlcs ? Math.round((data.postedToday / data.totalAlcs) * 100) : 0;
  const views = data.activity.filter((d) => d.views !== null).map((d) => d.views as number);
  const posted = data.activity.slice(-14).map((d) => d.posted);

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="min-w-0 space-y-5 lg:col-span-2">
        <h1 className="text-2xl font-semibold text-slate-900 sm:text-[28px]">Campaign Dashboard - Vidarbha East</h1>

        <div className="grid gap-5 sm:grid-cols-2">
          <Kpi icon={Eye} label="Total Views" value={fmt(data.totalViews)}>
            {views.length >= 2 ? (
              <Sparkline data={views} label="Views per day" />
            ) : (
              <p className="flex h-14 items-end text-xs text-slate-400">The trend line fills in day by day</p>
            )}
          </Kpi>
          <Kpi
            icon={Send}
            label="Total ALC Posted Today"
            value={fmt(data.postedToday)}
            suffix={data.totalAlcs ? `/${fmt(data.totalAlcs)}` : undefined}
            note={data.totalAlcs ? `${pct}% of ALCs` : undefined}
          >
            <Sparkline data={posted} color={SKY} label="ALCs posted per day, last 14 days" />
          </Kpi>
        </div>

        <ActivityChart data={data.activity} height={230} />
      </div>

      <section className="glass rounded-2xl p-5">
        <h2 className="text-lg font-semibold leading-snug text-slate-900">District wise Views and ALCs that posted today</h2>
        <ul className="mt-3 divide-y divide-slate-100">
          {data.districts.map((d) => (
            <li key={d.district}>
              <Link href="/login" aria-label={`${d.district} - log in to see details`} className="group -mx-2 flex items-center gap-3 rounded-xl px-2 py-2.5 transition hover:bg-brand-50">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-100 to-sky-100 text-sm font-semibold text-brand-700" aria-hidden>
                  {d.district.slice(0, 2)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900 group-hover:text-brand-700">{d.district}</p>
                  <p className="text-xs text-slate-500">
                    {d.alcs ? (
                      <>
                        <span className="font-semibold text-brand-600 tabular-nums">{fmt(d.postedToday)}</span>/{fmt(d.alcs)} today
                      </>
                    ) : (
                      "No ALCs yet"
                    )}
                  </p>
                  <p className="text-xs text-slate-500">
                    Total Views till now <span className="font-semibold text-slate-900 tabular-nums">{fmt(d.views)}</span>
                  </p>
                </div>
                <div className="w-16 shrink-0">
                  {d.alcs > 0 && d.trend.length >= 2 ? <Sparkline data={d.trend} height={30} label={`${d.district}: ALCs posted per day, last 14 days`} /> : null}
                </div>
                <ChevronRight className="size-4 shrink-0 text-slate-300 transition group-hover:text-brand-600" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Kpi({
  icon: Icon,
  label,
  value,
  suffix,
  note,
  children,
}: {
  icon: typeof Eye;
  label: string;
  value: string;
  suffix?: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="glass rounded-2xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full bg-slate-100 text-slate-600" aria-hidden>
            <Icon className="size-[18px]" />
          </span>
          <p className="text-sm text-slate-600">{label}</p>
        </div>
        <p className="text-right text-3xl font-semibold text-slate-900 tabular-nums">
          {value}
          {suffix && <span className="text-base font-normal text-slate-400">{suffix}</span>}
        </p>
      </div>
      <div className="mt-3 border-t border-slate-100 pt-3">
        <div className="flex items-end gap-3">
          <div className="min-w-0 flex-1">{children}</div>
          {note && <p className="shrink-0 pb-1 text-xs font-medium text-emerald-600">{note}</p>}
        </div>
      </div>
    </div>
  );
}
