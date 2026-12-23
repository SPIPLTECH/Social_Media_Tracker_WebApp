import type { Metadata } from "next";
import { Suspense } from "react";
import { getCurrentAdmin } from "@/lib/auth/server";
import { TrackingBoard } from "@/components/tracking/TrackingBoard";

export const metadata: Metadata = { title: "Daily Tracking · Details" };

export default async function TrackingPage() {
  const admin = await getCurrentAdmin();
  return (
    <Suspense>
      <TrackingBoard isSuperAdmin={admin?.role === "SUPER_ADMIN"} />
    </Suspense>
  );
}
