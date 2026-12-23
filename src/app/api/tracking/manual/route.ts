import { connectDB } from "@/lib/db";
import { assertSameOrigin, handle, ok } from "@/lib/api";
import { alcScope, requireAdmin } from "@/lib/auth/server";
import { clearCheckSchema, clearManualCheck, manualCheckSchema, recordManualCheck } from "@/services/manual-check";

/** Record (or change) a DCU's check of one ALC profile for one day. */
export const POST = handle(async (req) => {
  assertSameOrigin(req);
  const admin = await requireAdmin();
  const input = manualCheckSchema.parse(await req.json().catch(() => ({})));
  await connectDB();
  const doc = await recordManualCheck(input, admin, alcScope(admin), req);
  return ok({ status: doc.status, postUrl: doc.postUrl, checkedByEmail: doc.checkedByEmail, checkedAt: doc.checkedAt });
});

/** Remove a check (back to "not checked"). */
export const DELETE = handle(async (req) => {
  assertSameOrigin(req);
  const admin = await requireAdmin();
  const input = clearCheckSchema.parse(await req.json().catch(() => ({})));
  await connectDB();
  return ok(await clearManualCheck(input, admin, alcScope(admin), req));
});
