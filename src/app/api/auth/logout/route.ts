import { cookies } from "next/headers";
import { assertSameOrigin, handle, ok } from "@/lib/api";
import { getCurrentAdmin } from "@/lib/auth/server";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { logAudit } from "@/services/audit";

export const POST = handle(async (req) => {
  assertSameOrigin(req);
  const admin = await getCurrentAdmin().catch(() => null);
  (await cookies()).delete(SESSION_COOKIE);
  if (admin) await logAudit({ action: "AUTH_LOGOUT", actor: admin, request: req });
  return ok({ signedOut: true });
});
