import { connectDB } from "@/lib/db";
import { handle, ok } from "@/lib/api";
import { alcScope, requireAdmin } from "@/lib/auth/server";
import { trackingQuerySchema } from "@/lib/validation/tracking";
import { getDailyTracking } from "@/services/tracking";

export const GET = handle(async (req) => {
  const admin = await requireAdmin();
  const query = trackingQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  await connectDB();
  const { allItems: _all, ...data } = await getDailyTracking(query, alcScope(admin));
  void _all;
  return ok(data);
});
