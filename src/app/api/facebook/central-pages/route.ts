import { z } from "zod";
import { connectDB } from "@/lib/db";
import { ApiError, assertSameOrigin, handle, ok } from "@/lib/api";
import { alcScope, requireAdmin } from "@/lib/auth/server";
import { ALC } from "@/models/ALC";
import { centralStatus, ignoreInboxPage, linkInboxPage, syncCentralPages, unlinkPage } from "@/services/facebook-central";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Facebook Pages shared with the central account that are not linked to an ALC yet, plus the admin's ALCs. */
export const GET = handle(async () => {
  const admin = await requireAdmin();
  await connectDB();
  const [status, alcs] = await Promise.all([
    centralStatus({ scope: alcScope(admin), allDistricts: admin.role === "SUPER_ADMIN" || admin.assignedDistricts.length > 1 }),
    ALC.find(
      { ...alcScope(admin), isActive: true },
      { alcCode: 1, alcName: 1, district: 1, "facebook.url": 1, "facebookConnection.status": 1, "facebookConnection.pageId": 1, "facebookConnection.pageName": 1, "facebookConnection.connectedAt": 1, facebookSync: 1 },
    )
      .sort({ alcCode: 1 })
      .lean(),
  ]);
  return ok({
    ...status,
    linked: alcs
      .filter((a) => a.facebookConnection?.pageId && (a.facebookConnection.status === "CONNECTED" || a.facebookConnection.status === "EXPIRED"))
      .map((a) => ({
        _id: String(a._id),
        alcCode: a.alcCode,
        alcName: a.alcName,
        district: a.district ?? null,
        pageId: a.facebookConnection!.pageId!,
        pageName: a.facebookConnection!.pageName ?? null,
        connectionStatus: a.facebookConnection!.status,
        connectedAt: a.facebookConnection!.connectedAt ?? null,
        syncStatus: a.facebookSync?.status ?? "PENDING",
        lastSuccessAt: a.facebookSync?.lastSuccessAt ?? null,
        syncError: a.facebookSync?.error ?? null,
      })),
    alcs: alcs.map((a) => ({ _id: String(a._id), alcCode: a.alcCode, alcName: a.alcName, district: a.district ?? null, connected: a.facebookConnection?.status === "CONNECTED", facebookUrl: a.facebook?.url ?? null })),
  });
});

const bodySchema = z.union([
  z.object({ action: z.literal("link"), pageId: z.string().regex(/^\d{5,25}$/), alcId: z.string().regex(/^[a-f0-9]{24}$/) }),
  z.object({ action: z.literal("ignore"), pageId: z.string().regex(/^\d{5,25}$/), ignored: z.boolean().default(true) }),
  z.object({ action: z.literal("refresh") }),
  z.object({ action: z.literal("unlink"), alcId: z.string().regex(/^[a-f0-9]{24}$/) }),
]);

export const POST = handle(async (req) => {
  assertSameOrigin(req);
  const admin = await requireAdmin(["SUPER_ADMIN", "DISTRICT_ADMIN"]);
  const body = bodySchema.parse(await req.json().catch(() => ({})));
  await connectDB();
  if (body.action === "refresh") return ok(await syncCentralPages({ force: true }));
  if (body.action === "unlink") {
    const u = await unlinkPage(body.alcId, alcScope(admin), admin);
    if (!u.ok) throw new ApiError(400, u.message, "UNLINK_FAILED");
    return ok({ ...u, ...(await syncCentralPages({ force: true })) });
  }
  if (body.action === "ignore") {
    await ignoreInboxPage(body.pageId, body.ignored);
    return ok({ ok: true });
  }
  const r = await linkInboxPage(body.pageId, body.alcId, alcScope(admin), admin);
  if (!r.ok) throw new ApiError(400, r.message, "LINK_FAILED");
  return ok(r);
});
