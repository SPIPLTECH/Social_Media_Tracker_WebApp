import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { alcScope, getCurrentAdmin } from "@/lib/auth/server";
import { connectDB } from "@/lib/db";
import { isValidDay, istDay } from "@/lib/dates";
import { CAMPAIGN_DISTRICTS } from "@/lib/districts";
import { getDailyTracking } from "@/services/tracking";
import { DayBadge } from "@/components/tracking/DayBadge";
import { DatePickerForm } from "@/components/tracking/DatePickerForm";

export const metadata: Metadata = { title: "District-wise Daily Status" };

const ORDER = new Map<string, number>(CAMPAIGN_DISTRICTS.map((d, i) => [d, i]));

export default async function DistrictStatusPage({ searchParams }: { searchParams: Promise<{ date?: string; district?: string }> }) {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  const sp = await searchParams;
  const today = istDay();
  const date = sp.date && isValidDay(sp.date) && sp.date <= today ? sp.date : today;
  await connectDB();
  const data = await getDailyTracking({ date, page: 1, pageSize: 100000, windowDays: 1, district: sp.district || undefined }, alcScope(admin));
  const rows = [...data.allItems].sort((a, b) => (ORDER.get(a.district ?? "") ?? 99) - (ORDER.get(b.district ?? "") ?? 99) || a.alcCode.localeCompare(b.alcCode));
  const districts = [...new Set(data.allItems.map((r) => r.district).filter(Boolean))] as string[];

  const posted = rows.filter((r) => r.status === "POSTED").length;

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">District-wise Daily Status</h1>
          <p className="mt-1 text-sm text-slate-500">
            Selected date: <span className="font-bold text-slate-900">{date === today ? `Today (${date})` : date}</span> · {posted} of {rows.length} ALCs posted
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {districts.length > 1 && (
            <nav className="flex flex-wrap gap-1 text-sm" aria-label="District filter">
              <FilterLink href={`/status?date=${date}`} active={!sp.district}>
                All
              </FilterLink>
              {districts.map((d) => (
                <FilterLink key={d} href={`/status?date=${date}&district=${encodeURIComponent(d)}`} active={sp.district === d}>
                  {d}
                </FilterLink>
              ))}
            </nav>
          )}
          <Suspense>
            <DatePickerForm value={date} max={today} />
          </Suspense>
        </div>
      </div>

      <div className="overflow-hidden glass rounded-xl ">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[840px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b-2 border-slate-200 text-xs font-semibold text-slate-500">
                <th className="px-5 py-3.5">District</th>
                <th className="px-5 py-3.5">ALC Centre Name</th>
                <th className="px-5 py-3.5">ALC Code</th>
                <th className="px-5 py-3.5">Instagram</th>
                <th className="px-5 py-3.5">Facebook</th>
                <th className="px-5 py-3.5">YouTube</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r._id} className="hover:bg-slate-50/80">
                  <td className="px-5 py-3.5 font-bold text-slate-900">{r.district ?? "—"}</td>
                  <td className="px-5 py-3.5 text-slate-700">{r.alcName}</td>
                  <td className="px-5 py-3.5 font-mono text-xs font-semibold text-slate-600">{r.alcCode}</td>
                  <td className="px-5 py-3.5">
                    <DayBadge status={r.instagram.status} />
                  </td>
                  <td className="px-5 py-3.5">
                    <DayBadge status={r.facebook.status} />
                  </td>
                  <td className="px-5 py-3.5">
                    <DayBadge status={r.youtube.status} />
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-slate-500">
                    No ALCs yet for these districts.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function FilterLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link href={href} className={`rounded-lg px-3 py-1.5 font-medium ${active ? "bg-brand-600 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}>
      {children}
    </Link>
  );
}
