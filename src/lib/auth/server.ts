import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { connectDB } from "@/lib/db";
import { ApiError } from "@/lib/api";
import { Admin, type AdminRole } from "@/models/Admin";
import { SESSION_COOKIE, verifySessionToken } from "./session";

export interface CurrentAdmin {
  _id: string;
  name: string;
  email: string;
  role: AdminRole;
  assignedDistricts: string[];
  canVerify: boolean;
}

/** Resolve the signed-in admin from the session cookie, re-checking the database on every call. */
export const getCurrentAdmin = cache(async (): Promise<CurrentAdmin | null> => {
  const store = await cookies();
  const session = await verifySessionToken(store.get(SESSION_COOKIE)?.value);
  if (!session || !/^[a-f0-9]{24}$/i.test(session.sub)) return null;
  await connectDB();
  const admin = await Admin.findById(session.sub).lean();
  if (!admin || !admin.isActive || admin.sessionVersion !== session.sv) return null;
  return {
    _id: String(admin._id),
    name: admin.name,
    email: admin.email,
    role: admin.role as AdminRole,
    assignedDistricts: admin.assignedDistricts ?? [],
    canVerify: !!admin.canVerify,
  };
});

export async function requireAdmin(roles?: AdminRole[]): Promise<CurrentAdmin> {
  const admin = await getCurrentAdmin();
  if (!admin) throw new ApiError(401, "Please sign in", "UNAUTHORIZED");
  if (roles && !roles.includes(admin.role)) throw new ApiError(403, "You do not have permission for this action", "FORBIDDEN");
  return admin;
}

/** Restrict ALC queries to the districts a district admin is assigned to. */
export function alcScope(admin: CurrentAdmin): Record<string, unknown> {
  if (admin.role === "SUPER_ADMIN") return {};
  return { district: { $in: admin.assignedDistricts } };
}
