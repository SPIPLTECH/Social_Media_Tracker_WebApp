import { connectDB } from "@/lib/db";
import { handle, ok } from "@/lib/api";
import { alcScope, requireAdmin } from "@/lib/auth/server";
import { alcMeta } from "@/services/alc-query";

export const GET = handle(async () => {
  const admin = await requireAdmin();
  await connectDB();
  return ok(await alcMeta(alcScope(admin)));
});
