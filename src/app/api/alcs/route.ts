import { connectDB } from "@/lib/db";
import { assertSameOrigin, handle, ok } from "@/lib/api";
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
  const admin = await requireAdmin(["SUPER_ADMIN"]);
  const input = createAlcSchema.parse(await req.json().catch(() => ({})));
  await connectDB();
  const doc = await createAlc(input, admin, req);
  return ok({ _id: String(doc._id), alcCode: doc.alcCode }, { status: 201 });
});
