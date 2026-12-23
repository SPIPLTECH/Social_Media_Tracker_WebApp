import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth/server";
import { NewAlc } from "./NewAlc";

export const metadata: Metadata = { title: "Add ALC" };

export default async function NewAlcPage() {
  const admin = await getCurrentAdmin();
  if (admin?.role !== "SUPER_ADMIN") redirect("/alcs");
  return <NewAlc />;
}
