import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { alcScope, getCurrentAdmin } from "@/lib/auth/server";
import { viewMode } from "@/lib/roles";
import { districtOverview } from "@/services/overview";
import { DistrictOverview } from "@/components/overview/DistrictOverview";

export const metadata: Metadata = { title: "Overview" };

/** MRCU / super admin home: the six-district overview for the districts they manage. */
export default async function OverviewPage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  if (viewMode(admin) === "DCU") redirect("/dcu");
  const data = await districtOverview(alcScope(admin));
  // Regional admins see their own districts only.
  if (admin.role !== "SUPER_ADMIN") data.districts = data.districts.filter((d) => admin.assignedDistricts.includes(d.district));
  return <DistrictOverview data={JSON.parse(JSON.stringify(data))} title="Reach Overview" subtitle="Posting activity across your districts" />;
}
