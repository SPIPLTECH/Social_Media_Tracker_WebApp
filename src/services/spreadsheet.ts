import * as XLSX from "xlsx";

export interface ParsedSheet {
  sheetName: string | null;
  headers: string[];
  rows: { rowNumber: number; values: Record<string, string | null> }[];
}

export type SpreadsheetType = "xlsx" | "csv";

const pad = (n: number) => String(n).padStart(2, "0");

/** Render a cell as text exactly as it appears in the sheet (dates as YYYY-MM-DD HH:mm:ss). */
function cellToString(cell: XLSX.CellObject | undefined): string | null {
  if (!cell || cell.v === undefined || cell.v === null) return null;
  if (cell.v instanceof Date) {
    // With cellDates + UTC the Date carries the sheet's wall-clock time in its UTC fields.
    const d = cell.v;
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  }
  if (cell.t === "e") return null;
  return String(cell.v);
}

export function parseSpreadsheet(buffer: Buffer, type: SpreadsheetType): ParsedSheet {
  const wb =
    type === "xlsx"
      ? XLSX.read(buffer, { type: "buffer", cellDates: true, UTC: true, dense: false })
      : // raw: keep every CSV value as text so codes and IDs are not coerced into numbers or dates.
        XLSX.read(buffer.toString("utf8").replace(/^﻿/, ""), { type: "string", raw: true });

  const sheetName = wb.SheetNames.find((n) => wb.Sheets[n]?.["!ref"]) ?? wb.SheetNames[0];
  const ws = sheetName ? wb.Sheets[sheetName] : undefined;
  if (!ws || !ws["!ref"]) throw new Error("The file contains no data");
  const range = XLSX.utils.decode_range(ws["!ref"]);

  const headers: string[] = [];
  const cols: number[] = [];
  const seen = new Map<string, number>();
  for (let c = range.s.c; c <= range.e.c; c++) {
    let name = (cellToString(ws[XLSX.utils.encode_cell({ r: range.s.r, c })]) ?? "").replace(/\s+/g, " ").trim();
    if (!name) continue;
    // Disambiguate repeated headers so no column is silently lost.
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    if (count > 0) name = `${name} (${count + 1})`;
    headers.push(name);
    cols.push(c);
  }

  const rows: ParsedSheet["rows"] = [];
  for (let r = range.s.r + 1; r <= range.e.r; r++) {
    const values: Record<string, string | null> = {};
    let hasData = false;
    headers.forEach((h, i) => {
      const v = cellToString(ws[XLSX.utils.encode_cell({ r, c: cols[i] })]);
      const value = v === null || v.trim() === "" ? null : v;
      if (value !== null) hasData = true;
      values[h] = value;
    });
    // rowNumber is the 1-based row as shown in Excel.
    if (hasData) rows.push({ rowNumber: r + 1, values });
  }
  return { sheetName: type === "xlsx" ? sheetName ?? null : null, headers, rows };
}

/** Detect the file type from its name and verify the content matches. */
export function detectSpreadsheetType(fileName: string, buffer: Buffer): SpreadsheetType {
  const lower = fileName.toLowerCase();
  const isZip = buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  if (lower.endsWith(".xlsx")) {
    if (!isZip) throw new Error("File has an .xlsx extension but is not a valid Excel workbook");
    return "xlsx";
  }
  if (lower.endsWith(".csv")) {
    if (isZip || buffer.includes(0)) throw new Error("File has a .csv extension but does not contain plain text");
    return "csv";
  }
  throw new Error("Unsupported file type. Upload an .xlsx or .csv file");
}

/** Build a workbook / CSV buffer from rows of plain values (used by exports). */
export function buildSpreadsheet(rows: Record<string, string | number | boolean | null>[], type: SpreadsheetType, sheetName = "Sheet1"): Buffer {
  const ws = XLSX.utils.json_to_sheet(rows);
  if (type === "csv") return Buffer.from("﻿" + XLSX.utils.sheet_to_csv(ws), "utf8");
  const keys = Object.keys(rows[0] ?? {});
  ws["!cols"] = keys.map((k) => ({ wch: Math.min(60, Math.max(k.length, ...rows.slice(0, 200).map((r) => String(r[k] ?? "").length)) + 2) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
