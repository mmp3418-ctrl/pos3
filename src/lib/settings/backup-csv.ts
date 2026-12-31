import { sanitizeSpreadsheetCell } from "@/lib/products/csv";

export type BackupRow = Record<string, unknown>;

function cell(value: unknown): string {
  if (value === null || value === undefined) {
    return '""';
  }
  const raw = typeof value === "object" ? JSON.stringify(value) : String(value);
  // Negative numbers stay numeric; any other leading symbol is neutralized.
  const safe = /^-?\d+(\.\d+)?$/.test(raw) ? raw : sanitizeSpreadsheetCell(raw);
  return `"${safe.replace(/"/g, '""')}"`;
}

export function rowsToCsv(rows: BackupRow[]): string {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const lines = [
    columns.map(cell).join(","),
    ...rows.map((row) => columns.map((column) => cell(row[column])).join(",")),
  ];
  return `\uFEFF${lines.join("\n")}`;
}
