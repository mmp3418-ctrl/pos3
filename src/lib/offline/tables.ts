export type Row = Record<string, unknown> & { id: string };

/** Tables mirrored from the database into IndexedDB stores of the same name. */
export const MIRRORED_TABLES = [
  "categories",
  "products",
  "shifts",
  "sales",
  "sale_items",
  "sale_refunds",
  "sale_refund_items",
  "customers",
  "payments",
  "expenses",
  "stock_movements",
  "suppliers",
  "purchases",
] as const;

export type MirroredTable = (typeof MIRRORED_TABLES)[number];

export type Tables = Record<MirroredTable, Map<string, Row>>;

export function emptyTables(): Tables {
  return Object.fromEntries(MIRRORED_TABLES.map((table) => [table, new Map<string, Row>()])) as Tables;
}

export function isMirroredTable(name: string): name is MirroredTable {
  return (MIRRORED_TABLES as readonly string[]).includes(name);
}
