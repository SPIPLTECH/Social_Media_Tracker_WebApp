import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth/server";
import { viewMode } from "@/lib/roles";
import { connectDB } from "@/lib/db";
import { ALC } from "@/models/ALC";
import { PageHeader } from "@/components/ui/primitives";
import { ImportPanel } from "@/components/imports/ImportPanel";

export const metadata: Metadata = { title: "Data Imports" };

export default async function ImportsPage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  if (viewMode(admin) === "MRCU") redirect("/dcu");
  const isSuper = admin.role === "SUPER_ADMIN";
  let districts = admin.assignedDistricts;
  if (isSuper) {
    await connectDB();
    districts = ((await ALC.distinct("district")) as (string | null)[]).filter((d): d is string => !!d).sort();
  }
  return (
    <>
      <PageHeader
        title="Data Imports"
        description={
          isSuper
            ? "Bring ALC records in from Excel or CSV. Original values are preserved for audit; invalid rows are reported, never silently dropped."
            : `Upload your ALC list. Every ALC in the file is added to your district (${admin.assignedDistricts.join(", ") || "none assigned"}).`
        }
      />
      <ImportPanel districts={districts} districtLocked={!isSuper} />
    </>
  );
}
