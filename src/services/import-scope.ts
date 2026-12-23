import type { CurrentAdmin } from "@/lib/auth/server";

/** District admins see only imports made for their districts. */
export function importScope(admin: Pick<CurrentAdmin, "role" | "assignedDistricts">): Record<string, unknown> {
  if (admin.role === "SUPER_ADMIN") return {};
  return { district: { $in: admin.assignedDistricts } };
}
