import { toMinor, type AppDb } from "@/lib/data/db";
import { afterSuccessfulMutation } from "@/lib/data/mutate";
import { loadStoreSettings } from "@/lib/data/settings";
import { loadLiveShift, type LiveShift } from "@/lib/data/shifts";
import { getCurrencyScale, minorToDecimalString, parseMoneyInput } from "@/lib/money";
import { submitOperation } from "@/lib/offline/engine";
import { readerFor } from "@/lib/offline/reader";
import { isMissingColumn } from "@/lib/sales/schema";

export type ExpenseRow = {
  id: string;
  category: string;
  amount_minor: number;
  notes: string | null;
  created_at: string;
  shift_id: string | null;
};

export async function loadExpensesModule(
  remote: AppDb,
  userId: string,
): Promise<{
  shift: LiveShift | null;
  expenses: ExpenseRow[];
  currency_code: string;
  locale: string;
  timezone: string;
}> {
  const db = await readerFor(remote, ["shifts", "sales", "expenses"]);
  const store = await loadStoreSettings(db);
  const scale = getCurrencyScale(store.currency_code, store.locale);
  const shift = await loadLiveShift(db, userId, store.currency_code, store.locale);

  const canonical = await db
    .from("expenses")
    .select("id, category, amount, notes, created_at, shift_id")
    .order("created_at", { ascending: false })
    .limit(200);

  const withoutNotes =
    canonical.error && isMissingColumn(canonical.error, "notes")
      ? await db
          .from("expenses")
          .select("id, category, amount, created_at, shift_id")
          .order("created_at", { ascending: false })
          .limit(200)
      : canonical;

  const result =
    withoutNotes.error && isMissingColumn(withoutNotes.error, "shift_id")
      ? await db
          .from("expenses")
          .select("id, category, amount, created_at")
          .order("created_at", { ascending: false })
          .limit(200)
      : withoutNotes;

  if (result.error) {
    throw new Error("تعذر تحميل المصروفات.");
  }

  const rows = (result.data ?? []) as Array<{
    id: string;
    category: string;
    amount: string | number;
    notes?: string | null;
    created_at: string;
    shift_id?: string | null;
  }>;

  return {
    shift,
    expenses: rows.map((expense) => ({
      id: expense.id,
      category: expense.category,
      amount_minor: toMinor(expense.amount, scale),
      notes: expense.notes ?? null,
      created_at: expense.created_at,
      shift_id: expense.shift_id ?? null,
    })),
    currency_code: store.currency_code,
    locale: store.locale,
    timezone: store.timezone,
  };
}

export async function saveExpense(
  db: AppDb,
  input: {
    userId: string;
    shiftId: string | null;
    category: string;
    amount: string;
    notes: string | null;
  },
): Promise<{ error: string | null }> {
  const category = input.category.trim();
  if (!category) {
    return { error: "أدخل تصنيف المصروف." };
  }

  const store = await loadStoreSettings(await readerFor(db, [], { localOnly: true }));
  const scale = getCurrencyScale(store.currency_code, store.locale);
  const amountMinor = parseMoneyInput(input.amount, scale);
  if (amountMinor === null || amountMinor <= 0) {
    return { error: "أدخل مبلغ مصروف أكبر من صفر." };
  }

  const payload = {
    created_by: input.userId,
    shift_id: input.shiftId,
    category,
    amount: minorToDecimalString(amountMinor, scale),
    notes: input.notes,
  };

  const local = await submitOperation(
    (id, at) => ({
      kind: "expense_create",
      payload: { id, shift_id: input.shiftId, category, amount: payload.amount, notes: input.notes, created_at: at },
    }),
    { standalone: !input.shiftId },
  );
  if (local) {
    return { error: local.error };
  }

  const first = await db.from("expenses").insert(payload);
  const withoutNotes =
    first.error && isMissingColumn(first.error, "notes")
      ? await db.from("expenses").insert({
          created_by: payload.created_by,
          shift_id: payload.shift_id,
          category: payload.category,
          amount: payload.amount,
        })
      : first;
  const result =
    withoutNotes.error && isMissingColumn(withoutNotes.error, "shift_id")
      ? await db.from("expenses").insert({
          created_by: payload.created_by,
          category: payload.category,
          amount: payload.amount,
        })
      : withoutNotes;

  if (result.error) {
    return { error: "تعذر حفظ المصروف." };
  }

  await afterSuccessfulMutation("save_expense");
  return { error: null };
}
