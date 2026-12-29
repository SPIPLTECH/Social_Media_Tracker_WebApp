"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Card, CardHeader } from "@/components/ui/primitives";
import { LinkStatusBadge, Pill } from "@/components/ui/StatusBadge";

export interface ImportSummaryData {
  totalRows: number;
  created: number;
  updated: number;
  skippedExisting: number;
  duplicateCodesInFile: number;
  invalidRows: number;
  otherDistrict?: number;
  districtAssigned?: number;
  invalidFacebook: number;
  invalidInstagram: number;
  facebookNeedsReview: number;
  instagramNeedsReview: number;
  missingFacebook: number;
  missingInstagram: number;
  youtubeLinks?: number;
  missingMemberName: number;
  missingEmail: number;
  missingDistrict: number;
  sharedProfileRecords: number;
  requiresReview: number;
}

export interface ImportRowData {
  rowNumber: number;
  originalExcelId: string | null;
  alcCode: string | null;
  alcName: string | null;
  outcome: "CREATED" | "UPDATED" | "SKIPPED_EXISTING" | "DUPLICATE_IN_FILE" | "INVALID_ROW" | "OTHER_DISTRICT";
  facebookStatus: string | null;
  instagramStatus: string | null;
  youtubeStatus?: string | null;
  messages: string[];
  requiresReview: boolean;
  alcId?: string | null;
}

export interface ImportReportData {
  fileName: string;
  sheetName: string | null;
  mode: "skip" | "update";
  district?: string | null;
  columnMapping: Record<string, string>;
  unmappedColumns: string[];
  summary: ImportSummaryData;
  sharedProfiles: { platform: string; url: string | null; alcCodes: string[] }[];
  rows: ImportRowData[];
}

const OUTCOME: Record<ImportRowData["outcome"], { label: string; tone: "green" | "navy" | "slate" | "red" | "amber" }> = {
  CREATED: { label: "Imported", tone: "green" },
  UPDATED: { label: "Updated", tone: "navy" },
  SKIPPED_EXISTING: { label: "Already exists", tone: "slate" },
  DUPLICATE_IN_FILE: { label: "Duplicate in file", tone: "amber" },
  INVALID_ROW: { label: "Not imported", tone: "red" },
  OTHER_DISTRICT: { label: "Other district", tone: "red" },
};

const FIELD_LABELS: Record<string, string> = {
  originalExcelId: "Original ID",
  alcCode: "ALC code",
  alcName: "ALC name",
  district: "District",
  memberName: "Member name",
  email: "Email",
  facebook: "Facebook link",
  instagram: "Instagram link",
  youtube: "YouTube channel",
};

export function ImportReport({ report, preview }: { report: ImportReportData; preview: boolean }) {
  const s = report.summary;
  const [filter, setFilter] = useState<"review" | "all">("review");
  const rows = useMemo(() => (filter === "review" ? report.rows.filter((r) => r.requiresReview) : report.rows), [filter, report.rows]);

  // YouTube link quality, counted from the imported/updated rows (same basis as Facebook/Instagram).
  const yt = useMemo(() => {
    const kept = report.rows.filter((r) => r.outcome === "CREATED" || r.outcome === "UPDATED");
    const n = (st: string) => kept.filter((r) => (r.youtubeStatus ?? "MISSING") === st).length;
    return { invalid: n("INVALID"), review: n("NEEDS_REVIEW"), missing: n("MISSING") };
  }, [report.rows]);

  const verb = preview ? "Will be" : "";
  const tiles: { label: string; value: number; tone?: "amber" | "red" | "green" }[] = [
    { label: "Rows processed", value: s.totalRows },
    { label: preview ? "Will be imported" : "Imported", value: s.created, tone: "green" },
    ...(s.updated || report.mode === "update" ? [{ label: `${verb} Updated`.trim(), value: s.updated }] : []),
    { label: "Already existed (skipped)", value: s.skippedExisting },
    { label: "Duplicate codes in file", value: s.duplicateCodesInFile, tone: s.duplicateCodesInFile ? "amber" : undefined },
    { label: "Rows not imported", value: s.invalidRows, tone: s.invalidRows ? "red" : undefined },
    ...(s.districtAssigned ? [{ label: "District assigned", value: s.districtAssigned, tone: "green" as const }] : []),
    ...(s.otherDistrict ? [{ label: "Belong to other districts", value: s.otherDistrict, tone: "red" as const }] : []),
    { label: "Require admin review", value: s.requiresReview, tone: s.requiresReview ? "amber" : undefined },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {tiles.map((t) => (
          <div key={t.label} className="glass rounded-xl  p-4">
            <p className="text-xs font-medium text-slate-500">{t.label}</p>
            <p
              className={`mt-1 text-2xl font-semibold tabular-nums ${
                t.tone === "red" ? "text-red-700" : t.tone === "amber" ? "text-amber-700" : t.tone === "green" ? "text-emerald-700" : "text-slate-900"
              }`}
            >
              {t.value}
            </p>
          </div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader title="Profile link quality" description="For rows imported or updated." />
          <table className="w-full text-sm">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="px-5 py-2 text-left font-medium">Issue</th>
                <th className="px-3 py-2 text-right font-medium">Facebook</th>
                <th className="px-3 py-2 text-right font-medium">Instagram</th>
                <th className="px-5 py-2 text-right font-medium">YouTube</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              <QualityRow label="Invalid" fb={s.invalidFacebook} ig={s.invalidInstagram} yt={yt.invalid} />
              <QualityRow label="Needs review" fb={s.facebookNeedsReview} ig={s.instagramNeedsReview} yt={yt.review} />
              <QualityRow label="Missing" fb={s.missingFacebook} ig={s.missingInstagram} yt={yt.missing} />
            </tbody>
          </table>
        </Card>

        <Card>
          <CardHeader title="Missing information" description="Fields empty in the source file." />
          <dl className="divide-y divide-slate-100 text-sm tabular-nums">
            {[
              ["District", s.missingDistrict],
              ["YouTube links found", s.youtubeLinks ?? 0],
            ].map(([label, n]) => (
              <div key={label} className="flex justify-between px-5 py-2">
                <dt className="text-slate-600">{label}</dt>
                <dd className="font-medium text-slate-900">{n}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <Card>
          <CardHeader title="Column mapping" description={[report.sheetName ? `Sheet: ${report.sheetName}` : null, report.district ? `District: ${report.district}` : null].filter(Boolean).join(" · ") || undefined} />
          <dl className="divide-y divide-slate-100 text-sm">
            {Object.entries(report.columnMapping).map(([field, header]) => (
              <div key={field} className="flex justify-between gap-3 px-5 py-2">
                <dt className="text-slate-600">{FIELD_LABELS[field] ?? field}</dt>
                <dd className="truncate font-mono text-xs text-slate-900">{header}</dd>
              </div>
            ))}
            {report.unmappedColumns.length > 0 && (
              <p className="px-5 py-2 text-xs text-slate-500">Kept in original data only: {report.unmappedColumns.join(", ")}</p>
            )}
          </dl>
        </Card>
      </div>

      {report.sharedProfiles.length > 0 && (
        <Card>
          <CardHeader title="Profile links shared by more than one ALC" description="Usually the same owner registered several centres with one account. Confirm on each ALC's page." />
          <ul className="divide-y divide-slate-100 text-sm">
            {report.sharedProfiles.map((g, i) => (
              <li key={i} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <Pill tone="navy">{g.platform === "FACEBOOK" ? "Facebook" : g.platform === "YOUTUBE" ? "YouTube" : "Instagram"}</Pill>
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-slate-700">{g.url}</span>
                <span className="font-mono text-xs text-slate-900">{g.alcCodes.join(", ")}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <CardHeader
          title="Row details"
          description={`${rows.length} of ${report.rows.length} rows`}
          actions={
            <div className="inline-flex rounded-md border border-slate-300 p-0.5 text-sm" role="group" aria-label="Row filter">
              {(["review", "all"] as const).map((f) => (
                <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f} className={`rounded px-3 py-1 ${filter === f ? "bg-brand-700 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
                  {f === "review" ? "Needs review" : "All rows"}
                </button>
              ))}
            </div>
          }
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead className="border-b-2 border-slate-200 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Row</th>
                <th className="px-4 py-2.5">ALC</th>
                <th className="px-4 py-2.5">Result</th>
                <th className="px-4 py-2.5">Facebook</th>
                <th className="px-4 py-2.5">Instagram</th>
                <th className="px-4 py-2.5">YouTube</th>
                <th className="px-4 py-2.5">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 align-top">
              {rows.map((r) => (
                <tr key={r.rowNumber}>
                  <td className="px-4 py-3 tabular-nums text-slate-500">{r.rowNumber}</td>
                  <td className="px-4 py-3">
                    {r.alcId ? (
                      <Link href={`/alcs/${r.alcId}`} className="font-mono text-[13px] text-brand-700 hover:underline">
                        {r.alcCode}
                      </Link>
                    ) : (
                      <span className="font-mono text-[13px] text-slate-900">{r.alcCode ?? "—"}</span>
                    )}
                    <p className="text-slate-700">{r.alcName ?? <span className="text-slate-400">No name</span>}</p>
                  </td>
                  <td className="px-4 py-3">
                    <Pill tone={OUTCOME[r.outcome].tone}>{OUTCOME[r.outcome].label}</Pill>
                  </td>
                  <td className="px-4 py-3">{r.facebookStatus && <LinkStatusBadge status={r.facebookStatus} />}</td>
                  <td className="px-4 py-3">{r.instagramStatus && <LinkStatusBadge status={r.instagramStatus} />}</td>
                  <td className="px-4 py-3">{r.youtubeStatus && <LinkStatusBadge status={r.youtubeStatus} />}</td>
                  <td className="px-4 py-3">
                    {r.messages.length ? (
                      <ul className="space-y-0.5 text-xs text-slate-600">
                        {r.messages.map((m, i) => (
                          <li key={i}>{m}</li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-xs text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-500">
                    No rows need review.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function QualityRow({ label, fb, ig, yt }: { label: string; fb: number; ig: number; yt: number }) {
  return (
    <tr>
      <td className="px-5 py-2 text-slate-600">{label}</td>
      <td className="px-3 py-2 text-right font-medium text-slate-900">{fb}</td>
      <td className="px-3 py-2 text-right font-medium text-slate-900">{ig}</td>
      <td className="px-5 py-2 text-right font-medium text-slate-900">{yt}</td>
    </tr>
  );
}
