"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { FileSpreadsheet, Upload, X } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { Button, Card, CardHeader, EmptyState, ErrorState, Pagination, Skeleton } from "@/components/ui/primitives";
import { Pill } from "@/components/ui/StatusBadge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { ImportReport, type ImportReportData } from "./ImportReport";

interface HistoryItem {
  _id: string;
  fileName: string;
  mode: "skip" | "update";
  status: string;
  summary: ImportReportData["summary"];
  importedByEmail: string | null;
  createdAt: string;
}
interface HistoryResponse {
  items: HistoryItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

const MAX_BYTES = 5 * 1024 * 1024;

export function ImportPanel({ districts, districtLocked }: { districts: string[]; districtLocked: boolean }) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [sheetUrl, setSheetUrl] = useState("");
  const hasSource = !!file || /^https:\/\/docs\.google\.com\/spreadsheets\/d\//.test(sheetUrl.trim());
  const [mode, setMode] = useState<"skip" | "update">("skip");
  const [district, setDistrict] = useState(districtLocked && districts.length === 1 ? districts[0] : "");
  const [preview, setPreview] = useState<ImportReportData | null>(null);
  const [busy, setBusy] = useState<"preview" | "commit" | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyPage, setHistoryPage] = useState(1);
  const [dragging, setDragging] = useState(false);

  const loadHistory = useCallback(async () => {
    setHistoryError(null);
    try {
      setHistory(await apiFetch<HistoryResponse>(`/api/imports?page=${historyPage}`));
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "Could not load import history");
    }
  }, [historyPage]);
  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  function pick(f: File | null | undefined) {
    setPreview(null);
    setFileError(null);
    if (!f) return setFile(null);
    if (!/\.(xlsx|csv)$/i.test(f.name)) return setFileError("Choose an .xlsx or .csv file");
    if (f.size > MAX_BYTES) return setFileError("File is larger than 5 MB");
    setFile(f);
  }

  async function send(dryRun: boolean) {
    if (!hasSource) return;
    const form = new FormData();
    if (file) form.set("file", file);
    else form.set("sheetUrl", sheetUrl.trim());
    form.set("mode", mode);
    if (district) form.set("district", district);
    form.set("dryRun", String(dryRun));
    setBusy(dryRun ? "preview" : "commit");
    try {
      const res = await apiFetch<ImportReportData & { batchId: string | null }>("/api/alcs/import", { method: "POST", body: form });
      if (dryRun) {
        setPreview(res);
      } else {
        toast.success(`Import complete: ${res.summary.created} imported, ${res.summary.updated} updated`);
        window.location.assign(`/imports/${res.batchId}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBusy(null);
      setConfirmOpen(false);
    }
  }

  const s = preview?.summary;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Import ALCs from Excel or CSV" description="Step 1: choose a file and preview. Nothing is saved until you confirm the import." />
        <div className="grid gap-5 p-5 lg:grid-cols-[1fr_280px]">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              pick(e.dataTransfer.files?.[0]);
            }}
            className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-8 text-center transition-colors ${
              dragging ? "border-brand-500 bg-brand-50" : "border-slate-300 bg-slate-50"
            }`}
          >
            {file ? (
              <div className="flex items-center gap-3">
                <FileSpreadsheet className="size-8 text-emerald-600" aria-hidden />
                <div className="text-left">
                  <p className="text-sm font-medium text-slate-900">{file.name}</p>
                  <p className="text-xs text-slate-500">{(file.size / 1024).toFixed(1)} KB</p>
                </div>
                <button onClick={() => pick(null)} className="ml-2 rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700" aria-label="Remove file">
                  <X className="size-4" />
                </button>
              </div>
            ) : (
              <>
                <Upload className="mb-2 size-7 text-slate-400" aria-hidden />
                <p className="text-sm text-slate-700">Drag a file here, or</p>
                <Button variant="secondary" size="sm" className="mt-2" onClick={() => inputRef.current?.click()}>
                  Choose file
                </Button>
                <p className="mt-2 text-xs text-slate-500">
                  .xlsx or .csv, up to 5 MB. Columns: ALC Code, ALC Name, Instagram Link, Facebook Link, YouTube Link, Facebook Page ID (optional, for Facebook access). Each centre needs at least one link; empty link cells are fine and can be filled later.
                </p>
                <a href="/alc-upload-template.xlsx" download className="mt-1 text-xs font-medium text-brand-700 hover:underline">
                  Download sample template
                </a>
              </>
            )}
            <input
              ref={inputRef}
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              className="hidden"
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {fileError && <p className="mt-2 text-sm text-red-600">{fileError}</p>}
            {!file && (
              <div className="mt-5 w-full max-w-md text-left">
                <label htmlFor="sheetUrl" className="label">
                  …or paste a Google Sheets link
                </label>
                <input
                  id="sheetUrl"
                  type="url"
                  className="input"
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  value={sheetUrl}
                  onChange={(e) => {
                    setSheetUrl(e.target.value);
                    setPreview(null);
                  }}
                />
                <p className="mt-1 text-xs text-slate-500">Sharing must be set to &quot;Anyone with the link can view&quot;.</p>
              </div>
            )}
          </div>

          <fieldset className="space-y-3">
            <div>
              <label htmlFor="district" className="label">
                District for these ALCs
              </label>
              {districtLocked ? (
                <select
                  id="district"
                  className="input"
                  value={district}
                  onChange={(e) => {
                    setDistrict(e.target.value);
                    setPreview(null);
                  }}
                  disabled={districts.length === 1}
                >
                  {districts.length > 1 && <option value="">Choose district…</option>}
                  {districts.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              ) : (
                <>
                  <input
                    id="district"
                    className="input"
                    list="district-options"
                    placeholder="Use the file's District column"
                    value={district}
                    onChange={(e) => {
                      setDistrict(e.target.value);
                      setPreview(null);
                    }}
                  />
                  <datalist id="district-options">
                    {districts.map((d) => (
                      <option key={d} value={d} />
                    ))}
                  </datalist>
                </>
              )}
              <p className="mt-1 text-xs text-slate-500">
                {districtLocked ? "Every ALC in the file is assigned to this district." : "Optional. Fills the district for rows that have none in the file."}
              </p>
            </div>
            <p className="label">When an ALC code already exists</p>
            {[
              { v: "skip", t: "Skip it", d: "Keep the existing record unchanged (recommended). A missing district is filled in." },
              { v: "update", t: "Update it", d: "Refresh name, district and links from the file. Links an admin corrected are never overwritten." },
            ].map((o) => (
              <label key={o.v} className={`flex cursor-pointer gap-3 rounded-md border p-3 ${mode === o.v ? "border-brand-500 bg-brand-50" : "border-slate-200"}`}>
                <input
                  type="radio"
                  name="mode"
                  className="mt-0.5 accent-brand-700"
                  checked={mode === o.v}
                  onChange={() => {
                    setMode(o.v as "skip" | "update");
                    setPreview(null);
                  }}
                />
                <span>
                  <span className="block text-sm font-medium text-slate-900">{o.t}</span>
                  <span className="block text-xs text-slate-500">{o.d}</span>
                </span>
              </label>
            ))}
            <Button className="w-full" disabled={!hasSource || (districtLocked && !district)} loading={busy === "preview"} onClick={() => send(true)}>
              Preview import
            </Button>
          </fieldset>
        </div>
      </Card>

      {preview && s && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-200 bg-brand-50 px-5 py-4">
            <div>
              <p className="text-sm font-semibold text-brand-900">Step 2: review the preview, then confirm</p>
              <p className="text-sm text-brand-700">
                {s.created} new ALC{s.created === 1 ? "" : "s"} will be imported{mode === "update" ? `, ${s.updated} updated` : ""}. Rows that are not imported are still recorded in the import report.
              </p>
            </div>
            <Button disabled={s.created + s.updated === 0} onClick={() => setConfirmOpen(true)}>
              Confirm import
            </Button>
          </div>
          <ImportReport report={preview} preview />
        </>
      )}

      <Card>
        <CardHeader title="Import history" description="Every committed import with its full row-level report." />
        {historyError ? (
          <ErrorState message={historyError} onRetry={loadHistory} />
        ) : !history ? (
          <div className="space-y-2 p-5">
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
          </div>
        ) : history.items.length === 0 ? (
          <EmptyState title="No imports yet" description="Your first import will appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="border-b-2 border-slate-200 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-5 py-2.5">File</th>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">By</th>
                  <th className="px-4 py-2.5 text-right">Rows</th>
                  <th className="px-4 py-2.5 text-right">Imported</th>
                  <th className="px-4 py-2.5 text-right">Review</th>
                  <th className="px-4 py-2.5">Mode</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.items.map((h) => (
                  <tr key={h._id} className="hover:bg-slate-50">
                    <td className="px-5 py-3">
                      <Link href={`/imports/${h._id}`} className="font-medium text-brand-700 hover:underline">
                        {h.fileName}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{new Date(h.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</td>
                    <td className="px-4 py-3 text-slate-600">{h.importedByEmail ?? "CLI"}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{h.summary.totalRows}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{h.summary.created + h.summary.updated}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{h.summary.requiresReview}</td>
                    <td className="px-4 py-3">
                      <Pill>{h.mode === "update" ? "Update" : "Skip existing"}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination page={history.page} totalPages={history.totalPages} total={history.total} pageSize={history.pageSize} onPage={setHistoryPage} />
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        title="Confirm import"
        message={
          <>
            Import <strong>{file?.name ?? "Google Sheet"}</strong>: {s?.created ?? 0} new ALC(s){mode === "update" ? ` and ${s?.updated ?? 0} update(s)` : ""} will be written to the database.
          </>
        }
        confirmLabel="Import now"
        loading={busy === "commit"}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => send(false)}
      />
    </div>
  );
}
