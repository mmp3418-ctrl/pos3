import { decimal, fixed, isDecimal } from "@/lib/offline/amounts";
import type { MirroredTable, Row, Tables } from "@/lib/offline/tables";

/** One local change. Deltas are kept apart from values so they can be reapplied to fresh data. */
export type Effect = {
  table: MirroredTable;
  id: string;
  insert?: Row;
  remove?: Row;
  set?: Record<string, unknown>;
  previous?: Record<string, unknown>;
  add?: Record<string, number>;
};

function shift(row: Row, add: Record<string, number>, sign: 1 | -1): Row {
  const next = { ...row };
  for (const [column, delta] of Object.entries(add)) {
    next[column] = decimal(fixed(row[column]) + sign * delta);
  }
  return next;
}

export function applyEffect(tables: Tables, effect: Effect): void {
  const table = tables[effect.table];
  if (effect.insert) {
    table.set(effect.id, { ...effect.insert });
    return;
  }
  if (effect.remove) {
    table.delete(effect.id);
    return;
  }
  const row = table.get(effect.id);
  if (row) {
    table.set(effect.id, shift({ ...row, ...effect.set }, effect.add ?? {}, 1));
  }
}

const sameValue = (a: unknown, b: unknown) =>
  (a ?? null) === (b ?? null) ||
  (isDecimal(a) && isDecimal(b) && fixed(a) === fixed(b)) ||
  (typeof a === "object" && a !== null && JSON.stringify(a) === JSON.stringify(b));

/** Undoes a change. Values that a later change replaced are left alone. */
export function revertEffect(tables: Tables, effect: Effect): void {
  const table = tables[effect.table];
  if (effect.insert) {
    table.delete(effect.id);
    return;
  }
  if (effect.remove) {
    table.set(effect.id, { ...effect.remove });
    return;
  }
  const row = table.get(effect.id);
  if (row) {
    const restored = Object.entries(effect.previous ?? {}).filter(([key]) => !effect.set || !(key in effect.set) || sameValue(row[key], effect.set[key]));
    table.set(effect.id, shift({ ...row, ...Object.fromEntries(restored) }, effect.add ?? {}, -1));
  }
}

/** Applies changes as they are recorded, so later steps see earlier ones. */
export class EffectLog {
  readonly effects: Effect[] = [];
  private readonly tables: Tables;

  constructor(tables: Tables) {
    this.tables = tables;
  }

  private record(effect: Effect): void {
    applyEffect(this.tables, effect);
    this.effects.push(effect);
  }

  get(table: MirroredTable, id: unknown): Row | undefined {
    return typeof id === "string" ? this.tables[table].get(id) : undefined;
  }

  all(table: MirroredTable): Row[] {
    return [...this.tables[table].values()];
  }

  insert(table: MirroredTable, row: Row): void {
    this.record({ table, id: row.id, insert: row });
  }

  remove(table: MirroredTable, row: Row): void {
    this.record({ table, id: row.id, remove: row });
  }

  update(table: MirroredTable, id: string, set: Record<string, unknown>, add?: Record<string, number>): void {
    const row = this.tables[table].get(id);
    if (!row) {
      return;
    }
    const previous = Object.fromEntries(Object.keys(set).map((key) => [key, row[key] ?? null]));
    this.record({ table, id, set, previous, ...(add ? { add } : {}) });
  }
}
