import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { alcScope, getCurrentAdmin } from "@/lib/auth/server";
import { CAMPAIGN_DISTRICTS } from "@/lib/districts";
import { istDay } from "@/lib/dates";
import { activitySeries, alcPerformance } from "@/services/overview";
import { cacheKey, memo } from "@/lib/memo-cache";
import { DashboardView } from "@/components/overview/DashboardView";
import { RegionalDashboard } from "@/components/overview/RegionalDashboard";
import Link from "next/link";
import { centralStatus } from "@/services/facebook-central";

export const metadata: Metadata = { title: "Dashboard" };

/** Home for every admin: totals, activity and per-ALC table for the admin's own district(s). */
export default async function DashboardPage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  const scope = alcScope(admin);
  // Heavy aggregations are cached briefly (cleared on any change made in the app).
  const [{ items }, activity, central] = await Promise.all([
    memo(cacheKey("alcPerformance", scope), 60_000, () => alcPerformance(scope, null)),
    memo(cacheKey("activitySeries", scope), 60_000, () => activitySeries(scope)),
    centralStatus({ scope, allDistricts: admin.role === "SUPER_ADMIN" || admin.assignedDistricts.length > 1 }).catch(() => null),
  ]);
  const fbNotice = central && !(admin.role !== "SUPER_ADMIN" && admin.assignedDistricts.length > 1)
    ? central.expiringSoon
      ? `Facebook central account token expires in ${central.daysLeft} day(s) - add a new FB_CENTRAL_USER_TOKEN.`
      : central.pending.length
        ? `${central.pending.length} Facebook Page(s) shared with the central account are waiting to be linked to an ALC.`
        : null
    : null;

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
      {fbNotice && (
        <Link href="/facebook-pages" className="mb-5 block rounded-xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800 hover:bg-amber-100">
          {fbNotice} Open Facebook Pages →
        </Link>
      )}
      {/* MRCU (several districts, not super admin): the simple regional view. */}
      {multi && admin.role !== "SUPER_ADMIN" ? (
        <RegionalDashboard items={JSON.parse(JSON.stringify(items))} districts={districts} />
      ) : (
        <DashboardView items={JSON.parse(JSON.stringify(items))} activity={JSON.parse(JSON.stringify(activity.days))} districts={districts} />
      )}
    </>
  );
}
