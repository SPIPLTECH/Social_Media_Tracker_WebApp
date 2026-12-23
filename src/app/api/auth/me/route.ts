import { handle, ok } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/server";

export const GET = handle(async () => ok(await requireAdmin()));
