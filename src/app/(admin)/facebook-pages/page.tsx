import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth/server";
import { viewMode } from "@/lib/roles";
import { FacebookPagesBoard } from "@/components/facebook/FacebookPagesBoard";

export const metadata: Metadata = { title: "Facebook Pages" };

export default async function FacebookPagesPage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  if (viewMode(admin) === "MRCU") redirect("/dcu");
  return <FacebookPagesBoard />;
}
