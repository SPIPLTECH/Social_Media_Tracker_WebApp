import { connectDB } from "@/lib/db";
import { ApiError, assertSameOrigin, handle, ok } from "@/lib/api";
import { alcScope, requireAdmin } from "@/lib/auth/server";
import { getMetaConfig } from "@/lib/meta";
import { SyncRun } from "@/models/SyncRun";
import { instagramSyncOverview, runInstagramSync } from "@/services/instagram-sync";

export const runtime = "nodejs";
export const maxDuration = 60;

export const GET = handle(async () => {
  const admin = await requireAdmin();
  await connectDB();
  return ok(await instagramSyncOverview(alcScope(admin)));
});

/** "Check now": runs one sync batch for the ALCs this admin can see. */
export const POST = handle(async (req) => {
  assertSameOrigin(req);
  const admin = await requireAdmin();
  if (!getMetaConfig()) throw new ApiError(503, "Instagram tracking is not configured yet. Add the Meta API keys to the server environment.", "NOT_CONFIGURED");
  await connectDB();
  const running = await SyncRun.exists({ status: "RUNNING", startedAt: { $gt: new Date(Date.now() - 2 * 60_000) } });
  if (running) throw new ApiError(409, "A check is already running. Try again in a minute.", "BUSY");
  const run = await runInstagramSync({ trigger: "MANUAL", triggeredBy: admin.email, scope: alcScope(admin) });
  return ok(run);
});
