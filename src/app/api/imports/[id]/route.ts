import { connectDB } from "@/lib/db";
import { ApiError, handle, isValidObjectId, ok } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/server";
import { importScope } from "@/services/import-scope";
import { ImportBatch } from "@/models/ImportBatch";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle<Ctx>(async (_req, ctx) => {
  const admin = await requireAdmin(["SUPER_ADMIN", "DISTRICT_ADMIN"]);
  const { id } = await ctx.params;
  if (!isValidObjectId(id)) throw new ApiError(404, "Import not found", "NOT_FOUND");
  await connectDB();
  const batch = await ImportBatch.findOne({ _id: id, ...importScope(admin) }).lean();
  if (!batch) throw new ApiError(404, "Import not found", "NOT_FOUND");
  return ok({ ...batch, _id: String(batch._id), rows: batch.rows.map((r) => ({ ...r, alcId: r.alcId ? String(r.alcId) : null })) });
});
