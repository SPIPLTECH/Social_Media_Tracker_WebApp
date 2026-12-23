import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth/server";
import { AppFrame } from "@/components/layout/TopNav";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  return <AppFrame user={{ name: admin.name, email: admin.email, role: admin.role, assignedDistricts: admin.assignedDistricts }}>{children}</AppFrame>;
}
