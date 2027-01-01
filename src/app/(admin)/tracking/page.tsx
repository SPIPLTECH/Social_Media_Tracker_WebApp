import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { alcScope, getCurrentAdmin } from "@/lib/auth/server";
import { viewMode } from "@/lib/roles";
import { isValidDay, istDay } from "@/lib/dates";
import { getDailyTracking } from "@/services/tracking";
import { cacheKey, memo } from "@/lib/memo-cache";
import { TrackingCalendar } from "@/components/tracking/TrackingCalendar";

export const metadata: Metadata = { title: "Daily Tracking" };

export default async function DailyTrackingPage({ searchParams }: { searchParams: Promise<{ date?: string; alc?: string }> }) {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  if (viewMode(admin) === "MRCU") redirect("/status");
  const sp = await searchParams;
  const today = istDay();
  const date = sp.date && isValidDay(sp.date) && sp.date <= today ? sp.date : today;
  const alc = sp.alc && /^[a-f0-9]{24}$/i.test(sp.alc) ? sp.alc : null;

  const scope = alcScope(admin);
  const dayScope = alc ? { ...scope, _id: alc } : scope;
  const [day, all] = await Promise.all([
    memo(cacheKey("dailyTracking", date, dayScope), 60_000, () => getDailyTracking({ date, page: 1, pageSize: 100000, windowDays: 1 }, dayScope)),
    memo(cacheKey("dailyTracking", today, scope), 60_000, () => getDailyTracking({ date: today, page: 1, pageSize: 100000, windowDays: 1 }, scope)),
  ]);

  const districtLabel = admin.role === "SUPER_ADMIN" ? "All districts" : admin.assignedDistricts.join(", ");
  const rows = day.allItems.map((r) => ({ _id: r._id, alcCode: r.alcCode, alcName: r.alcName, instagram: r.instagram, facebook: r.facebook, youtube: r.youtube }));

  return (
    <Suspense>
      <TrackingCalendar
        today={today}
        selectedDate={date}
        selectedAlc={alc ?? "ALL"}
        alcs={all.allItems.map((r) => ({ _id: r._id, alcCode: r.alcCode, alcName: r.alcName }))}
        rows={JSON.parse(JSON.stringify(rows))}
        districtLabel={districtLabel}
      />
    </Suspense>
  );
}
