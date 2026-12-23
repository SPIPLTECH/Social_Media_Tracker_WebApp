import { cookies } from "next/headers";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { ApiError, assertSameOrigin, handle, ok } from "@/lib/api";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { SESSION_COOKIE, createSessionToken, sessionCookieOptions } from "@/lib/auth/session";
import { Admin } from "@/models/Admin";
import { logAudit } from "@/services/audit";

const bodySchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address").max(200),
  password: z.string().min(1, "Password is required").max(128),
});

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
// Compared against when the email is unknown so response timing does not reveal valid accounts.
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= hashPassword("timing-equaliser-not-a-real-password"));

export const POST = handle(async (req) => {
  assertSameOrigin(req);
  const { email, password } = bodySchema.parse(await req.json().catch(() => ({})));
  await connectDB();

  const admin = await Admin.findOne({ email }).select("+passwordHash");
  const invalid = new ApiError(401, "Invalid email or password", "INVALID_CREDENTIALS");

  if (!admin) {
    await verifyPassword(password, await getDummyHash());
    await logAudit({ action: "AUTH_LOGIN_FAILED", actorEmail: email, metadata: { reason: "unknown_email" }, request: req });
    throw invalid;
  }
  if (admin.lockedUntil && admin.lockedUntil > new Date()) {
    throw new ApiError(423, `Account temporarily locked after repeated failed sign-ins. Try again after ${LOCK_MINUTES} minutes.`, "LOCKED");
  }
  if (!admin.isActive) {
    await logAudit({ action: "AUTH_LOGIN_FAILED", actor: { _id: admin._id, email }, metadata: { reason: "inactive" }, request: req });
    throw invalid;
  }

  const valid = await verifyPassword(password, admin.passwordHash);
  if (!valid) {
    admin.failedLoginCount = (admin.failedLoginCount ?? 0) + 1;
    if (admin.failedLoginCount >= MAX_FAILED_ATTEMPTS) {
      admin.lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60_000);
      admin.failedLoginCount = 0;
    }
    await admin.save();
    await logAudit({ action: "AUTH_LOGIN_FAILED", actor: { _id: admin._id, email }, metadata: { reason: "bad_password" }, request: req });
    throw invalid;
  }

  admin.failedLoginCount = 0;
  admin.lockedUntil = null;
  admin.lastLoginAt = new Date();
  await admin.save();

  const token = await createSessionToken({ sub: String(admin._id), role: admin.role, sv: admin.sessionVersion ?? 0 });
  (await cookies()).set(SESSION_COOKIE, token, sessionCookieOptions());
  await logAudit({ action: "AUTH_LOGIN", actor: { _id: admin._id, email }, request: req });

  return ok({ _id: String(admin._id), name: admin.name, email: admin.email, role: admin.role, assignedDistricts: admin.assignedDistricts ?? [] });
});
