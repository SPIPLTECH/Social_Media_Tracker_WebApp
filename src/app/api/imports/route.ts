import { connectDB } from "@/lib/db";
import { handle, ok } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/server";
import { importScope } from "@/services/import-scope";
import { ImportBatch } from "@/models/ImportBatch";

export const GET = handle(async (req) => {
  const admin = await requireAdmin(["SUPER_ADMIN", "DISTRICT_ADMIN"]);
  const page = Math.max(1, Number(new URL(req.url).searchParams.get("page")) || 1);
  const pageSize = 20;
  const filter = importScope(admin);
  await connectDB();
  const [items, total] = await Promise.all([
    ImportBatch.find(filter, { rows: 0 }).sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
    ImportBatch.countDocuments(filter),
  ]);
  return ok({
    items: items.map((b) => ({ ...b, _id: String(b._id) })),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  });
});
