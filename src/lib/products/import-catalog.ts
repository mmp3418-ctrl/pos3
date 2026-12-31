import { saveProduct } from "@/lib/data/inventory";
import {
  getCurrencyScale,
  minorToDecimalString,
  parseMoneyInput,
} from "@/lib/money";
import { generateBarcode } from "@/lib/products/barcode";
import { parseCsv, rowsToCatalogImport, type CatalogImportRow } from "@/lib/products/csv";
import { parseXlsxTable } from "@/lib/products/xlsx";
import { milliToQtyString, parseQtyInput } from "@/lib/qty";
import { createClient } from "@/lib/supabase/client";
import { normalizeBarcodeInput } from "@/lib/format";

export type CatalogImportResult = {
  created: number;
  errors: string[];
};

async function tableFromFile(file: File): Promise<string[][]> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv") || file.type.includes("csv") || file.type === "text/plain") {
    return parseCsv(await file.text());
  }

  if (name.endsWith(".xlsx")) {
    return parseXlsxTable(await file.arrayBuffer());
  }

  throw new Error("ارفع ملف CSV أو Excel بصيغة xlsx.");
}

export async function importCatalogFile(
  file: File,
  input: {
    userId: string;
    currency: string;
    locale: string;
    barcodePrefix: string;
    defaultMinStock: string;
  },
): Promise<CatalogImportResult> {
  const table = await tableFromFile(file);
  const mapped = rowsToCatalogImport(table);
  const errors = [...mapped.errors];
  const scale = getCurrencyScale(input.currency, input.locale);
  const seenBarcodes = new Set<string>();
  let created = 0;

  for (const [index, row] of mapped.rows.entries()) {
    const result = await importRow(row, {
      ...input,
      scale,
      seenBarcodes,
      line: index + 2,
    });
    if (result.error) {
      errors.push(result.error);
      continue;
    }
    created += 1;
  }

  return { created, errors };
}

async function importRow(
  row: CatalogImportRow,
  input: {
    userId: string;
    scale: number;
    barcodePrefix: string;
    defaultMinStock: string;
    seenBarcodes: Set<string>;
    line: number;
  },
): Promise<{ error: string | null }> {
  const saleMinor = parseMoneyInput(row.price, input.scale);
  const wholesaleMinor = parseMoneyInput(row.wholesale_price || "0", input.scale);
  const stockMilli = parseQtyInput(row.stock_qty || "0");

  if (saleMinor === null || wholesaleMinor === null) {
    return { error: `الصف ${input.line}: سعر البيع أو الجملة غير صالح.` };
  }

  if (stockMilli === null) {
    return { error: `الصف ${input.line}: كمية المخزون غير صالحة.` };
  }

  const barcode = row.barcode
    ? normalizeBarcodeInput(row.barcode)
    : generateBarcode(input.barcodePrefix);

  if (input.seenBarcodes.has(barcode)) {
    return { error: `الصف ${input.line}: الباركود مكرر داخل الملف.` };
  }
  input.seenBarcodes.add(barcode);

  const saved = await saveProduct(createClient(), {
    productId: null,
    userId: input.userId,
    payload: {
      name: row.name,
      category_id: null,
      barcode,
      cost_price: minorToDecimalString(0, input.scale),
      sale_price: minorToDecimalString(saleMinor, input.scale),
      wholesale_price: minorToDecimalString(wholesaleMinor, input.scale),
      min_stock_alert: input.defaultMinStock,
      is_active: true,
    },
    openingStock: milliToQtyString(stockMilli),
  });

  if (saved.error) {
    return { error: `الصف ${input.line}: ${saved.error}` };
  }

  return { error: null };
}
