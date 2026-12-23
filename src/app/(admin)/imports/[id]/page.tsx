import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth/server";
import { connectDB } from "@/lib/db";
import { isValidObjectId } from "@/lib/api";
import { ImportBatch } from "@/models/ImportBatch";
import { importScope } from "@/services/import-scope";
import { PageHeader } from "@/components/ui/primitives";
import { ImportReport, type ImportReportData } from "@/components/imports/ImportReport";

export const metadata: Metadata = { title: "Import report" };

export default async function ImportDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await getCurrentAdmin();
  if (!admin) redirect("/login");
  const { id } = await params;
  if (!isValidObjectId(id)) notFound();

  await connectDB();
  const batch = await ImportBatch.findOne({ _id: id, ...importScope(admin) }).lean();
  if (!batch) notFound();

  const report: ImportReportData = {
    fileName: batch.fileName,
    sheetName: batch.sheetName ?? null,
    mode: batch.mode as "skip" | "update",
    district: batch.district ?? null,
    columnMapping: (batch.columnMapping ?? {}) as Record<string, string>,
    unmappedColumns: batch.unmappedColumns ?? [],
    summary: batch.summary as ImportReportData["summary"],
    sharedProfiles: (batch.sharedProfiles ?? []).map((g) => ({ platform: g.platform ?? "", url: g.url ?? null, alcCodes: g.alcCodes ?? [] })),
    rows: batch.rows.map((r) => ({
      rowNumber: r.rowNumber,
      originalExcelId: r.originalExcelId ?? null,
      alcCode: r.alcCode ?? null,
      alcName: r.alcName ?? null,
      outcome: r.outcome as ImportReportData["rows"][number]["outcome"],
      facebookStatus: r.facebookStatus ?? null,
      instagramStatus: r.instagramStatus ?? null,
      messages: r.messages ?? [],
      requiresReview: !!r.requiresReview,
      alcId: r.alcId ? String(r.alcId) : null,
    })),
  };

  return (
    <>
      <PageHeader
        back={{ href: "/imports", label: "Data Imports" }}
        title={batch.fileName}
        description={`Imported ${new Date(batch.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })} by ${batch.importedByEmail ?? "CLI"} · mode: ${batch.mode === "update" ? "update existing" : "skip existing"}`}
      />
      <ImportReport report={report} preview={false} />
    </>
  );
}
