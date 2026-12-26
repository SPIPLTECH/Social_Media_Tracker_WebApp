import { connectDB } from "@/lib/db";
import { ApiError, assertSameOrigin, handle, ok } from "@/lib/api";
import { alcScope, requireAdmin } from "@/lib/auth/server";
import { createAlcSchema, listAlcQuerySchema } from "@/lib/validation/alc";
import { listAlcs } from "@/services/alc-query";
import { createAlc } from "@/services/alc-mutations";

export const GET = handle(async (req) => {
  const admin = await requireAdmin();
  const query = listAlcQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  await connectDB();
  return ok(await listAlcs(query, alcScope(admin)));
});

export const POST = handle(async (req) => {
  assertSameOrigin(req);
  const admin = await requireAdmin(["SUPER_ADMIN", "DISTRICT_ADMIN"]);
  const input = createAlcSchema.parse(await req.json().catch(() => ({})));
  if (admin.role === "DISTRICT_ADMIN") {
    // District admins add ALCs only to their own district(s); a single-district DCU needs not type it.
    const allowed = admin.assignedDistricts;
    const chosen = input.district ? allowed.find((d) => d.toLowerCase() === input.district!.toLowerCase()) : allowed.length === 1 ? allowed[0] : undefined;
    if (!chosen) throw new ApiError(400, `Choose one of your districts: ${allowed.join(", ")}`, "VALIDATION_ERROR", [{ path: "district", message: `Choose one of: ${allowed.join(", ")}` }]);
    input.district = chosen;
  }
  await connectDB();
  const doc = await createAlc(input, admin, req);
  return ok({ _id: String(doc._id), alcCode: doc.alcCode }, { status: 201 });
});
