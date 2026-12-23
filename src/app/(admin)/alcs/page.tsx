import type { Metadata } from "next";
import { Suspense } from "react";
import { getCurrentAdmin } from "@/lib/auth/server";
import { AlcTable } from "@/components/alcs/AlcTable";

export const metadata: Metadata = { title: "ALC Management" };

export default async function AlcsPage() {
  const admin = await getCurrentAdmin();
  return (
    <Suspense>
      <AlcTable canEdit={admin?.role === "SUPER_ADMIN"} canImport={!!admin} />
    </Suspense>
  );
}
