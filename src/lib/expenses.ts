import { toCafeDate } from "@/lib/dates";
import { fromMinor, toMinor } from "@/lib/money";
import { emitEvent, subscribeEvent } from "@/lib/realtime";
import { callRpc, fetchTable } from "@/lib/rpc";
import { readList, writeJson } from "@/lib/json-store";
import { mergeByKey, pickRemoteOrCache } from "@/lib/sync-logic";
import { commitOp, deviceId, pendingOf } from "@/lib/syncEngine";

export const EXPENSES_KEY = "cafe7070.expenses";
export const EXPENSES_OUTBOX_KEY = "cafe7070.expenses-outbox";
export const EXPENSES_CHANGED_EVENT = "cafe7070-expenses-changed";

export type ExpenseCategory = "operating" | "rent" | "maintenance" | "supplies" | "other";
export type ExpensePayment = "cash" | "card" | "bank_transfer";

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  operating: "تشغيلي",
  rent: "إيجار",
  maintenance: "صيانة",
  supplies: "مستلزمات",
  other: "أخرى",
};

export const EXPENSE_PAYMENT_LABELS: Record<ExpensePayment, string> = {
  cash: "نقداً",
  card: "بطاقة",
  bank_transfer: "تحويل مصرفي",
};

export type ExpensePayload = {
  id: string;
  idempotency_key: string;
  title: string;
  category: ExpenseCategory;
  amount: string;
  payment_method: ExpensePayment;
  date: string;
  notes: string;
  created_at: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function mapCategory(value: unknown): ExpenseCategory {
  return value === "rent" || value === "maintenance" || value === "supplies" || value === "other" ? value : "operating";
}

function mapPayment(value: unknown): ExpensePayment {
  return value === "card" || value === "bank_transfer" ? value : "cash";
}

export function mapExpense(row: unknown): ExpensePayload | null {
  const data = asRecord(row) ?? asRecord(asRecord(row)?.payload);
  if (!data) {
    return null;
  }
  const title = String(data.title ?? data.statement ?? data.name ?? "").trim();
  const amount = toMinor(data.amount as string | number | undefined);
  const id = String(data.id ?? data.idempotency_key ?? "").trim();
  if (!id || !title || amount === null) {
    return null;
  }
  return {
    id,
    idempotency_key: String(data.idempotency_key ?? id),
    title,
    category: mapCategory(data.category),
    amount: fromMinor(amount),
    payment_method: mapPayment(data.payment_method),
    date: toCafeDate(String(data.date ?? data.created_at ?? Date.now())),
    notes: String(data.notes ?? ""),
    created_at: String(data.created_at ?? new Date().toISOString()),
  };
}

export function readExpenses(): ExpensePayload[] {
  return readList(EXPENSES_KEY)
    .map(mapExpense)
    .filter((row): row is ExpensePayload => Boolean(row))
    .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));
}

function writeExpenses(rows: ExpensePayload[]): ExpensePayload[] {
  writeJson(EXPENSES_KEY, rows);
  emitEvent(EXPENSES_CHANGED_EVENT);
  return rows;
}

export async function sendExpenseUpsert(
  payload: ExpensePayload,
  meta?: { op_key: string; device_id: string },
): Promise<{ ok: boolean; error: string | null }> {
  const op_key = meta?.op_key?.trim() || payload.idempotency_key;
  const device_id = meta?.device_id?.trim() || deviceId();
  return callRpc("cafe_upsert_expense", [
    { p_payload: { ...payload, idempotency_key: payload.idempotency_key, op_key, device_id } },
  ]);
}

export async function sendExpenseDelete(
  id: string,
  meta?: { op_key: string; device_id: string },
): Promise<{ ok: boolean; error: string | null }> {
  const op_key = meta?.op_key?.trim() || id;
  const device_id = meta?.device_id?.trim() || deviceId();
  return callRpc("cafe_delete_expense", [
    { p_id: id },
    { p_payload: { id, idempotency_key: op_key, op_key, device_id } },
  ]);
}

export async function saveExpenseLocally(input: {
  id?: string;
  title: string;
  category: ExpenseCategory;
  amount_minor: number;
  payment_method: ExpensePayment;
  date: string;
  notes: string;
}): Promise<{ payload: ExpensePayload; synced: boolean; error: string | null }> {
  const existing = input.id ? readExpenses().find((row) => row.id === input.id) : undefined;
  const payload: ExpensePayload = {
    id: input.id?.trim() || crypto.randomUUID(),
    idempotency_key: existing?.idempotency_key || crypto.randomUUID(),
    title: input.title.trim(),
    category: input.category,
    amount: fromMinor(input.amount_minor),
    payment_method: input.payment_method,
    date: input.date,
    notes: input.notes.trim(),
    created_at: existing?.created_at || new Date().toISOString(),
  };
  const current = readExpenses();
  writeExpenses(
    current.some((row) => row.id === payload.id)
      ? current.map((row) => (row.id === payload.id ? payload : row))
      : [payload, ...current],
  );
  const result = await commitOp({
    type: "expense_upsert",
    payload,
    op_key: payload.idempotency_key,
    entity_id: payload.id,
  });
  return { payload, synced: result.synced, error: result.error };
}

export async function deleteExpenseLocally(id: string): Promise<{ rows: ExpensePayload[]; synced: boolean; error: string | null }> {
  const next = writeExpenses(readExpenses().filter((row) => row.id !== id));
  const result = await commitOp({
    type: "expense_delete",
    payload: { id },
    op_key: crypto.randomUUID(),
    entity_id: id,
  });
  return { rows: next, synced: result.synced, error: result.error };
}

export async function fetchExpenses(): Promise<ExpensePayload[]> {
  const cached = readExpenses();
  const result = await fetchTable("cafe_expenses");
  const remote = pickRemoteOrCache(result, cached, mapExpense);
  const pendingUpserts = pendingOf("expense_upsert")
    .map((item) => mapExpense(item.payload))
    .filter((row): row is ExpensePayload => Boolean(row));
  const deleted = new Set(pendingOf("expense_delete").map((item) => String(asRecord(item.payload)?.id ?? item.entity_id)));
  const merged = mergeByKey(remote, pendingUpserts, (row) => row.id).filter((row) => !deleted.has(row.id));
  return writeExpenses(merged);
}

export function subscribeExpenses(onChange: () => void): () => void {
  return subscribeEvent(EXPENSES_CHANGED_EVENT, onChange);
}
