import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth/server";
import { NewAlc } from "./NewAlc";

export const metadata: Metadata = { title: "Add ALC" };

export default async function NewAlcPage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  const single = admin.role !== "SUPER_ADMIN" && admin.assignedDistricts.length === 1 ? admin.assignedDistricts[0] : null;
  return <NewAlc defaultDistrict={single ?? ""} lockDistrict={!!single} />;
}
