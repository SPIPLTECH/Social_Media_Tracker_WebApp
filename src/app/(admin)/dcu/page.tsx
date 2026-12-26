import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { alcScope, getCurrentAdmin } from "@/lib/auth/server";
import { CAMPAIGN_DISTRICTS } from "@/lib/districts";
import { istDay } from "@/lib/dates";
import { activitySeries, alcPerformance } from "@/services/overview";
import { cacheKey, memo } from "@/lib/memo-cache";
import { DashboardView } from "@/components/overview/DashboardView";

export const metadata: Metadata = { title: "Dashboard" };

/** Home for every admin: totals, activity and per-ALC table for the admin's own district(s). */
export default async function DashboardPage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  const scope = alcScope(admin);
  // Heavy aggregations are cached briefly (cleared on any change made in the app).
  const [{ items }, activity] = await Promise.all([
    memo(cacheKey("alcPerformance", scope), 60_000, () => alcPerformance(scope, null)),
    memo(cacheKey("activitySeries", scope), 60_000, () => activitySeries(scope)),
  ]);

  const districts = admin.role === "SUPER_ADMIN" ? [...CAMPAIGN_DISTRICTS] : admin.assignedDistricts;
  const multi = districts.length > 1;
  const today = new Date(`${istDay()}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-sm text-slate-500">{multi ? "Regional dashboard" : "District dashboard"}</p>
          <h1 className="text-[28px] font-semibold text-slate-900">{multi ? "Vidarbha East" : districts[0]}</h1>
        </div>
        <p className="text-sm text-slate-500">{today}</p>
      </div>
      <DashboardView items={JSON.parse(JSON.stringify(items))} activity={JSON.parse(JSON.stringify(activity.days))} districts={districts} />
    </>
  );
}
