import type { AppDb } from "@/lib/data/db";
import { loadProductsModule } from "@/lib/data/inventory";
import type { LiveStoreSettings } from "@/lib/data/settings";
import { getCurrencyScale, minorToDecimalString } from "@/lib/money";
import { catalogToCsv } from "@/lib/products/csv";
import { milliToQtyString } from "@/lib/qty";
import { isMissingRelation } from "@/lib/sales/schema";
import { rowsToCsv, type BackupRow } from "@/lib/settings/backup-csv";
import type { UserRole } from "@/types/database";

export const BACKUP_TABLES = [
  { id: "products", label: "المنتجات" },
  { id: "categories", label: "التصنيفات" },
  { id: "customers", label: "العملاء" },
  { id: "sales", label: "المبيعات" },
  { id: "sale_items", label: "بنود المبيعات" },
  { id: "sale_refunds", label: "المرتجعات" },
  { id: "sale_refund_items", label: "بنود المرتجعات" },
  { id: "payments", label: "المدفوعات" },
  { id: "expenses", label: "المصروفات" },
  { id: "shifts", label: "الورديات" },
  { id: "suppliers", label: "الموردون" },
  { id: "purchases", label: "المشتريات" },
  { id: "purchase_items", label: "بنود المشتريات" },
  { id: "stock_movements", label: "حركات المخزون" },
] as const;

export type BackupTable = (typeof BACKUP_TABLES)[number]["id"];

const PAGE_SIZE = 1000;
const MAX_ROWS = 50_000;

async function readTable(db: AppDb, table: BackupTable): Promise<BackupRow[] | null> {
  const rows: BackupRow[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
    const { data, error } = await db
      .from(table)
      .select("*")
      .order("id")
      .range(from, from + PAGE_SIZE - 1);
    if (error) {
      if (isMissingRelation(error, table)) {
        return null;
      }
      console.warn("backup read failed", table, error.code);
      throw new Error("تعذر قراءة البيانات من قاعدة البيانات.");
    }
    const page = (data ?? []) as unknown as BackupRow[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) {
      break;
    }
  }
  return rows;
}

async function catalogRows(db: AppDb, settings: LiveStoreSettings, role: UserRole) {
  const catalog = await loadProductsModule(db, role);
  const scale = getCurrencyScale(settings.currency_code, settings.locale);
  return catalog.products.map((product) => ({
    name: product.name,
    price: minorToDecimalString(product.sale_price_minor, scale),
    wholesale_price: minorToDecimalString(product.wholesale_price_minor, scale),
    barcode: product.barcode ?? "",
    stock_qty: milliToQtyString(product.stock_qty_milli),
  }));
}

export async function buildJsonBackup(
  db: AppDb,
  settings: LiveStoreSettings,
  role: UserRole,
): Promise<{ content: string; skipped: string[] }> {
  const base = { version: 2, exported_at: new Date().toISOString(), settings };
  if (role !== "admin") {
    const products = await catalogRows(db, settings, role);
    return { content: JSON.stringify({ ...base, tables: { products } }, null, 2), skipped: [] };
  }

  const results = await Promise.all(BACKUP_TABLES.map((table) => readTable(db, table.id)));
  const tables: Record<string, BackupRow[]> = {};
  const skipped: string[] = [];
  BACKUP_TABLES.forEach((table, index) => {
    const rows = results[index];
    if (rows) {
      tables[table.id] = rows;
    } else {
      skipped.push(table.label);
    }
  });
  return { content: JSON.stringify({ ...base, tables }, null, 2), skipped };
}

/** Products use the import format so the file can be loaded back. */
export async function buildCsvBackup(
  db: AppDb,
  table: BackupTable,
  settings: LiveStoreSettings,
  role: UserRole,
): Promise<string> {
  if (table === "products" || role !== "admin") {
    return catalogToCsv(await catalogRows(db, settings, role));
  }
  const rows = await readTable(db, table);
  if (!rows) {
    throw new Error("هذا الجدول غير متاح في قاعدة البيانات.");
  }
  if (rows.length === 0) {
    throw new Error("لا توجد بيانات في هذا الجدول للتصدير.");
  }
  return rowsToCsv(rows);
}
