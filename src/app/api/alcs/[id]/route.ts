import { connectDB } from "@/lib/db";
import { ApiError, assertSameOrigin, handle, isValidObjectId, ok } from "@/lib/api";
import { alcScope, requireAdmin } from "@/lib/auth/server";
import { updateAlcSchema } from "@/lib/validation/alc";
import { getAlcDetail, updateAlc } from "@/services/alc-mutations";

type Ctx = { params: Promise<{ id: string }> };

async function idFrom(ctx: Ctx) {
  const { id } = await ctx.params;
  if (!isValidObjectId(id)) throw new ApiError(404, "ALC not found", "NOT_FOUND");
  return id;
}

export const GET = handle<Ctx>(async (_req, ctx) => {
  const admin = await requireAdmin();
  const id = await idFrom(ctx);
  await connectDB();
  return ok(await getAlcDetail(id, alcScope(admin)));
});

export const PATCH = handle<Ctx>(async (req, ctx) => {
  assertSameOrigin(req);
  const admin = await requireAdmin(["SUPER_ADMIN", "DISTRICT_ADMIN"]);
  const id = await idFrom(ctx);
  const input = updateAlcSchema.parse(await req.json().catch(() => ({})));
  await connectDB();
  await updateAlc(id, input, admin, req, alcScope(admin));
  return ok(await getAlcDetail(id, alcScope(admin)));
});

/**
 * Deactivates the ALC rather than deleting it: ALC records anchor submissions, metrics and
 * audit history, which must be preserved. Reactivate with PATCH { isActive: true }.
 */
export const DELETE = handle<Ctx>(async (req, ctx) => {
  assertSameOrigin(req);
  const admin = await requireAdmin(["SUPER_ADMIN", "DISTRICT_ADMIN"]);
  const id = await idFrom(ctx);
  await connectDB();
  await updateAlc(id, { isActive: false }, admin, req, alcScope(admin));
  return ok({ _id: id, isActive: false });
});
