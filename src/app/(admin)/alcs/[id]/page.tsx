import type { Metadata } from "next";
import { getCurrentAdmin } from "@/lib/auth/server";
import { AlcDetail } from "@/components/alcs/AlcDetail";

export const metadata: Metadata = { title: "ALC details" };

export default async function AlcDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const admin = await getCurrentAdmin();
  return <AlcDetail id={id} canEdit={!!admin} />;
}
