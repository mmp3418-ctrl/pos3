import { fixed, isDecimal } from "@/lib/offline/amounts";

type Row = Record<string, unknown>;
type QueryError = { code: string; message: string; details: string; hint: string };
export type QueryResult = { data: unknown; error: QueryError | null; count: number | null; status: number; statusText: string };
export type RowSource = (table: string) => Promise<Row[] | QueryError>;

export const queryError = (code: string, message: string): QueryError => ({ code, message, details: "", hint: "" });

const same = (a: unknown, b: unknown) => a != null && b != null && String(a) === String(b);

function compare(a: unknown, b: unknown): number {
  if (a == null || b == null) {
    return a == null ? (b == null ? 0 : 1) : -1;
  }
  if (isDecimal(a) && isDecimal(b)) {
    return fixed(a) - fixed(b);
  }
  const left = String(a);
  const right = String(b);
  if (/^\d{4}-\d\d-\d\dT/.test(left) && /^\d{4}-\d\d-\d\dT/.test(right)) {
    return Date.parse(left) - Date.parse(right);
  }
  return left.localeCompare(right, "ar");
}

/** The read-only subset of the Supabase query builder used by the app's loaders. */
export class LocalQuery implements PromiseLike<QueryResult> {
  private readonly source: RowSource;
  private readonly table: string;
  private columns: string[] | null = null;
  private head = false;
  private filters: Array<(row: Row) => boolean> = [];
  private orders: Array<{ column: string; ascending: boolean }> = [];
  private max = Infinity;
  private mode: "many" | "single" | "maybe" = "many";

  constructor(source: RowSource, table: string) {
    this.source = source;
    this.table = table;
  }

  select(columns = "*", options?: { head?: boolean; count?: string }): this {
    const list = columns.split(",").map((c) => c.trim()).filter(Boolean);
    this.columns = list.includes("*") ? null : list;
    this.head = options?.head === true;
    return this;
  }

  private where(test: (row: Row) => boolean): this {
    this.filters.push(test);
    return this;
  }

  eq(column: string, value: unknown): this {
    // Loaders address the single settings row as id = true on every layout.
    if (this.table === "store_settings" && column === "id") {
      return this;
    }
    return this.where((row) => same(row[column], value));
  }

  neq(column: string, value: unknown): this {
    return this.where((row) => row[column] != null && !same(row[column], value));
  }

  lte(column: string, value: unknown): this {
    return this.where((row) => row[column] != null && compare(row[column], value) <= 0);
  }

  in(column: string, values: readonly unknown[]): this {
    const wanted = new Set(values.map(String));
    return this.where((row) => row[column] != null && wanted.has(String(row[column])));
  }

  order(column: string, options?: { ascending?: boolean }): this {
    this.orders.push({ column, ascending: options?.ascending !== false });
    return this;
  }

  limit(count: number): this {
    this.max = count;
    return this;
  }

  retry(): this {
    return this;
  }

  abortSignal(): this {
    return this;
  }

  single(): this {
    this.mode = "single";
    return this;
  }

  maybeSingle(): this {
    this.mode = "maybe";
    return this;
  }

  private async run(): Promise<QueryResult> {
    const fail = (error: QueryError): QueryResult => ({ data: null, error, count: null, status: 400, statusText: "" });
    const rows = await this.source(this.table);
    if (!Array.isArray(rows)) {
      return fail(rows);
    }
    const matched = rows.filter((row) => this.filters.every((test) => test(row)));
    if (this.orders.length > 0) {
      matched.sort((a, b) => {
        for (const { column, ascending } of this.orders) {
          const diff = compare(a[column], b[column]);
          if (diff !== 0) {
            return ascending ? diff : -diff;
          }
        }
        return 0;
      });
    }
    const columns = this.columns;
    const data = matched.slice(0, this.max).map((row) => (columns ? Object.fromEntries(columns.map((c) => [c, row[c] ?? null])) : row));
    const ok = (value: unknown): QueryResult => ({ data: value, error: null, count: matched.length, status: 200, statusText: "OK" });
    if (this.head) {
      return ok(null);
    }
    if (this.mode === "many") {
      return ok(data);
    }
    if (data.length > 1 || (data.length === 0 && this.mode === "single")) {
      return fail(queryError("PGRST116", "expected a single row"));
    }
    return ok(data[0] ?? null);
  }

  then<A = QueryResult, B = never>(onFulfilled?: ((value: QueryResult) => A | PromiseLike<A>) | null, onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    return this.run().then(onFulfilled, onRejected);
  }
}
