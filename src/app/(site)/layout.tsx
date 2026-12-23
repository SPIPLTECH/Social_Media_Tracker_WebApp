import { getCurrentAdmin } from "@/lib/auth/server";
import { AppFrame } from "@/components/layout/TopNav";

/** Public pages (home, about, login). Signed-in visitors get the full app frame. */
export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const admin = await getCurrentAdmin().catch(() => null);
  return <AppFrame user={admin ? { name: admin.name, email: admin.email, role: admin.role, assignedDistricts: admin.assignedDistricts } : null}>{children}</AppFrame>;
}
