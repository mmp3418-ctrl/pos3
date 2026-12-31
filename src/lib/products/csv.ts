export type CatalogImportRow = {
  name: string;
  price: string;
  wholesale_price: string;
  barcode: string;
  stock_qty: string;
};

const HEADER_ALIASES: Record<keyof CatalogImportRow, string[]> = {
  name: ["name", "اسم", "الاسم", "اسم الصنف", "الصنف"],
  price: ["price", "sale_price", "سعر", "سعر البيع"],
  wholesale_price: ["wholesale_price", "سعر الجملة", "الجملة"],
  barcode: ["barcode", "الباركود"],
  stock_qty: ["stock_qty", "stock", "المخزون", "الكمية"],
};

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/^\uFEFF/, "");
}

export function sanitizeSpreadsheetCell(value: string): string {
  const trimmed = value.trim();
  if (/^[=+\-@\t\r]/.test(trimmed)) {
    return `'${trimmed}`;
  }
  return trimmed;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let current = "";
  let row: string[] = [];
  let inQuotes = false;
  const input = text.replace(/^\uFEFF/, "");

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    const next = input[index + 1];

    if (inQuotes) {
      if (char === '"' && next === '"') {
        current += '"';
        index += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        current += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      continue;
    }

    if (char === "," || char === ";") {
      row.push(current);
      current = "";
      continue;
    }

    if (char === "\n") {
      row.push(current);
      rows.push(row);
      row = [];
      current = "";
      continue;
    }

    if (char !== "\r") {
      current += char;
    }
  }

  if (current || row.length > 0) {
    row.push(current);
    rows.push(row);
  }

  return rows.filter((entry) => entry.some((cell) => cell.trim()));
}

function mapHeaders(headers: string[]): Partial<Record<keyof CatalogImportRow, number>> {
  const mapped: Partial<Record<keyof CatalogImportRow, number>> = {};

  headers.forEach((header, index) => {
    const normalized = normalizeHeader(header);
    (Object.keys(HEADER_ALIASES) as Array<keyof CatalogImportRow>).forEach((key) => {
      if (HEADER_ALIASES[key].includes(normalized) && mapped[key] === undefined) {
        mapped[key] = index;
      }
    });
  });

  return mapped;
}

export function rowsToCatalogImport(table: string[][]): {
  rows: CatalogImportRow[];
  errors: string[];
} {
  if (table.length < 2) {
    return { rows: [], errors: ["الملف لا يحتوي صفوف أصناف."] };
  }

  const headers = mapHeaders(table[0] ?? []);
  if (headers.name === undefined || headers.price === undefined) {
    return { rows: [], errors: ["يجب أن يحتوي الملف على عمود الاسم وسعر البيع."] };
  }

  const rows: CatalogImportRow[] = [];
  const errors: string[] = [];

  table.slice(1).forEach((line, index) => {
    const name = (line[headers.name ?? 0] ?? "").trim();
    const price = (line[headers.price ?? 1] ?? "").trim();
    if (!name || !price) {
      errors.push(`الصف ${index + 2}: الاسم وسعر البيع مطلوبان.`);
      return;
    }

    rows.push({
      name,
      price,
      wholesale_price:
        headers.wholesale_price === undefined
          ? "0"
          : (line[headers.wholesale_price] ?? "0").trim() || "0",
      barcode: headers.barcode === undefined ? "" : (line[headers.barcode] ?? "").trim(),
      stock_qty:
        headers.stock_qty === undefined ? "0" : (line[headers.stock_qty] ?? "0").trim() || "0",
    });
  });

  return { rows, errors };
}

export function catalogToCsv(
  rows: Array<{
    name: string;
    price: string;
    wholesale_price: string;
    barcode: string;
    stock_qty: string;
  }>,
): string {
  const header = ["name", "price", "wholesale_price", "barcode", "stock_qty"];
  const lines = [
    header.join(","),
    ...rows.map((row) =>
      [row.name, row.price, row.wholesale_price, row.barcode, row.stock_qty]
        .map((cell) => `"${sanitizeSpreadsheetCell(cell).replace(/"/g, '""')}"`)
        .join(","),
    ),
  ];
  return `\uFEFF${lines.join("\n")}`;
}
