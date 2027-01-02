import type { MirroredTable } from "@/lib/offline/tables";

type Fields = Record<string, unknown>;

/** Other names a column goes by, in the order they are tried. */
const ALIASES: Partial<Record<MirroredTable, Record<string, string[]>>> = {
  products: { sale_price: ["price", "sell_price"], stock_qty: ["stock", "quantity"] },
  expenses: { notes: ["title", "note"], category: ["title"] },
  customers: { notes: ["note"] },
  shifts: { cashier_id: ["user_id", "opened_by"] },
  stock_movements: { movement_type: ["type", "reason"], qty: ["qty_change", "delta_qty"], notes: ["note"] },
};

/** Dropping these would silently store a wrong record. */
const ESSENTIAL = new Set(["id", "sale_price", "sell_price", "cashier_id", "user_id", "opened_by", "category", "title", "amount", "qty", "qty_change", "delta_qty"]);

function nextAlias(table: MirroredTable, column: string): string | undefined {
  for (const [name, aliases] of Object.entries(ALIASES[table] ?? {})) {
    const chain = [name, ...aliases];
    const at = chain.indexOf(column);
    if (at >= 0) {
      return chain[at + 1];
    }
  }
  return undefined;
}

/**
 * Adjusts `row` after the database refused it. Returns false when the refusal
 * cannot be fixed this way.
 */
export function adaptColumns(table: MirroredTable, row: Fields, error: { code?: string; message?: string }): boolean {
  const message = error.message ?? "";
  if (error.code === "23502") {
    const column = /column "([^"]+)"/.exec(message)?.[1];
    if (column && row[column] === null && ["phone", "notes", "note", "address"].includes(column)) {
      row[column] = "";
      return true;
    }
    return false;
  }
  const missing = error.code === "PGRST204" ? /'([^']+)' column/.exec(message)?.[1] : undefined;
  if (!missing || !(missing in row)) {
    return false;
  }
  const alias = nextAlias(table, missing);
  if (alias && !(alias in row)) {
    row[alias] = row[missing];
  } else if (ESSENTIAL.has(missing) && !alias) {
    return false;
  }
  delete row[missing];
  return true;
}
