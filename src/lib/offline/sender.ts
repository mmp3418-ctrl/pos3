import { fixed } from "@/lib/offline/amounts";
import { adaptColumns } from "@/lib/offline/columns";
import { remapItem } from "@/lib/offline/ids";
import type { OperationPayloads, SyncItem } from "@/lib/offline/operations";
import type { Outcome } from "@/lib/offline/queue";
import { asFields, compactShiftArgs, confirmsWrite, isBrokenFunction, isDuplicateAnswer, rpcBody, rpcRejection, saleAnswer, salePayload, saleStatus, shiftAnswer } from "@/lib/offline/rpc-contracts";
import { deadline, describeRemoteError, isMissingFunction, isTransient, mayHaveApplied, observe, type RemoteResponse } from "@/lib/offline/remote";
import type { MirrorMeta } from "@/lib/offline/store";
import type { MirroredTable } from "@/lib/offline/tables";
import { createSyncClient } from "@/lib/supabase/client";
import { normalizeBarcodeInput } from "@/lib/utils";

type Fields = Record<string, unknown>;
type Sent = { outcome: Outcome; ids?: Record<string, string> };

const NETWORK = "تعذر الوصول إلى الخادم. ستتم إعادة المحاولة تلقائيًا.";
const UNCERTAIN = "انقطع الاتصال أثناء الإرسال وقد تكون العملية سُجّلت. راجع السجل قبل إعادة المحاولة.";
const FAILED = "رفضت قاعدة البيانات هذه العملية.";
const SESSION_EXPIRED = "انتهت الجلسة. سجّل الدخول مجددًا لإكمال المزامنة.";
const UNCONFIRMED = "لم يؤكد الخادم استلام العملية. ستتم إعادة المحاولة تلقائيًا.";
const RELOADING = "دوال المزامنة غير متاحة مؤقتًا في الخادم. ستتم إعادة المحاولة تلقائيًا.";

const keyOf = (item: SyncItem) => item.idempotency_key || item.id;

class Stop {
  readonly outcome: Outcome;
  constructor(outcome: Outcome) {
    this.outcome = outcome;
  }
}

function failure(response: RemoteResponse, keyed = true): Stop {
  if (isTransient(response)) {
    return !keyed && mayHaveApplied(response)
      ? new Stop({ status: "retry", error: UNCERTAIN, uncertain: true })
      : new Stop({ status: "retry", error: NETWORK });
  }
  const code = response.error?.code ?? "";
  if (code === "28000" || code === "PGRST301" || code === "PGRST303" || response.status === 401) {
    return new Stop({ status: "retry", error: SESSION_EXPIRED, final: true });
  }
  console.warn("sync rejected", code, response.error?.message);
  return new Stop({ status: code === "23505" ? "conflict" : "failed", error: describeRemoteError(response.error, FAILED) });
}

async function send<T = unknown>(request: PromiseLike<unknown>): Promise<RemoteResponse<T>> {
  return observe((await request) as RemoteResponse<T>);
}

async function must<T = unknown>(request: PromiseLike<unknown>, keyed = true): Promise<T | null> {
  const response = await send<T>(request);
  if (response.error) {
    throw failure(response, keyed);
  }
  return response.data;
}

const db = () => createSyncClient();
const rpc = (name: string, args: Fields) => send(db().rpc(name, args).abortSignal(deadline()));

/** Some functions report failure inside a successful response. */
function accepted(data: unknown): unknown {
  if (isDuplicateAnswer(data)) {
    return data;
  }
  const rejection = rpcRejection(data, FAILED);
  if (rejection) {
    throw new Stop({ status: "failed", error: rejection });
  }
  return data;
}

/** For functions that always answer with an object. An empty answer confirms nothing. */
function confirmed(data: unknown): unknown {
  accepted(data);
  if (!confirmsWrite(data) && !(typeof data === "string" && data)) {
    throw new Stop({ status: "retry", error: UNCONFIRMED });
  }
  return data;
}

/** Tries each signature in turn until the database knows one. */
async function firstKnown(candidates: Array<[string, Fields, boolean]>): Promise<unknown> {
  let last: RemoteResponse | null = null;
  for (const [name, args, keyed] of candidates) {
    last = await rpc(name, args);
    if (!last.error) {
      return accepted(last.data);
    }
    if (!isMissingFunction(last)) {
      throw failure(last, keyed);
    }
  }
  throw failure(last ?? { data: null, error: null, status: 404 });
}

/** Writes a row, dropping or renaming columns this database does not have. */
async function adaptive(table: MirroredTable, row: Fields, write: (row: Fields) => PromiseLike<unknown>): Promise<RemoteResponse> {
  const current = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined));
  for (;;) {
    const response = await send(write(current));
    if (!response.error || !adaptColumns(table, current, response.error)) {
      return response;
    }
  }
}

async function exists(table: MirroredTable, id: string): Promise<boolean> {
  return (await must(db().from(table).select("id").eq("id", id).abortSignal(deadline()).maybeSingle())) !== null;
}

/** Inserts once. Falls back to the primary key where client_sync_id has no unique index. */
async function insertOnce(table: MirroredTable, id: string, fields: Fields): Promise<void> {
  if (await exists(table, id)) {
    return;
  }
  const upsert = (row: Fields, onConflict: string) =>
    adaptive(table, row, (body) => db().from(table).upsert(body, { onConflict, ignoreDuplicates: true }).abortSignal(deadline()));
  let response = await upsert({ ...fields, id, client_sync_id: id }, "client_sync_id");
  if (response.error?.code === "42P10" || (response.error?.code === "42703" && response.error.message?.includes("client_sync_id"))) {
    response = await upsert({ ...fields, id, client_sync_id: id }, "id");
  }
  if (response.error && !(response.error.code === "23505" && (await exists(table, id)))) {
    throw failure(response);
  }
}

async function update(table: MirroredTable, id: string, fields: Fields): Promise<void> {
  let empty = Object.keys(fields).length === 0;
  if (empty) {
    return;
  }
  const response = await adaptive(table, fields, (body) => {
    // Every changed field is one this database does not store.
    empty = Object.keys(body).length === 0;
    return empty ? Promise.resolve({ data: [], error: null, status: 200 }) : db().from(table).update(body).eq("id", id).select("id").abortSignal(deadline());
  });
  if (empty) {
    return;
  }
  if (response.error) {
    throw failure(response);
  }
  if (!Array.isArray(response.data) || response.data.length === 0) {
    throw new Stop({ status: "failed", error: "السجل غير موجود في قاعدة البيانات أو لا تملك صلاحية تعديله." });
  }
}

const CODES = { barcode: "هذا الباركود مستخدم لصنف آخر.", sku: "رمز الصنف (SKU) مستخدم لصنف آخر." } as const;

/** Product fields with normalized codes. Fails when another product holds one of them. */
async function productFields(id: string, fields: Fields): Promise<Fields> {
  const next = { ...fields };
  for (const key of ["barcode", "sku"] as const) {
    if (fields[key] === undefined) {
      continue;
    }
    const code = normalizeBarcodeInput(typeof fields[key] === "string" ? (fields[key] as string) : "");
    next[key] = code || null;
    if (!code) {
      continue;
    }
    // Case-insensitive, for codes stored before they were normalized.
    const lookup = db().from("products").select("id");
    // PostgREST reads * as a wildcard in patterns.
    const matching = code.includes("*") ? lookup.eq(key, code) : lookup.ilike(key, code.replace(/[\\%_]/g, "\\$&"));
    const response = await send<unknown[]>(matching.neq("id", id).limit(1).abortSignal(deadline()));
    if (key === "sku" && response.error?.code === "42703") {
      continue;
    }
    if (response.error) {
      throw failure(response);
    }
    if (response.data && response.data.length > 0) {
      throw new Stop({ status: "conflict", error: CODES[key] });
    }
  }
  return next;
}

async function findRow(table: MirroredTable, id: string): Promise<Fields | null> {
  return must<Fields>(db().from(table).select("*").eq("id", id).abortSignal(deadline()).maybeSingle());
}

const shiftOwner = (shift: Fields) => shift.cashier_id ?? shift.user_id ?? shift.opened_by ?? null;

async function findShiftByKey(key: string): Promise<Fields | null> {
  const response = await send<Fields[]>(db().from("shifts").select("*").eq("client_sync_id", key).limit(1).abortSignal(deadline()));
  if (response.error?.code === "42703") {
    return null;
  }
  if (response.error) {
    throw failure(response);
  }
  return response.data?.[0] ?? null;
}

/**
 * Opens a shift where the app's own upsert_shift_sync is absent. The compact
 * schema's function rewrites a shift it already knows and hands back any open
 * shift, so it is called only for a new shift and its answer is checked.
 */
async function openShiftLegacy(p: OperationPayloads["shift_open"]): Promise<string> {
  const known = (await findRow("shifts", p.id)) ?? (await findShiftByKey(p.id));
  if (known) {
    return String(known.id);
  }
  const open = (await must<Fields[]>(db().from("shifts").select("*").eq("status", "open").limit(200).abortSignal(deadline()))) ?? [];
  const mine = open.find((s) => shiftOwner(s) === p.user_id);
  if (mine) {
    return String(mine.id);
  }
  if (open.length === 0) {
    const answer = await rpc("upsert_shift_sync", compactShiftArgs({ clientSyncId: p.id, owner: p.user_id, status: "open", openingCash: p.opening_cash }));
    if (answer.error && !isMissingFunction(answer) && !isBrokenFunction(answer.error)) {
      throw failure(answer);
    }
    if (!answer.error) {
      accepted(answer.data);
      const id = shiftAnswer(answer.data);
      const shift = (id ? await findRow("shifts", id) : null) ?? (await findShiftByKey(p.id));
      if (shift && shiftOwner(shift) === p.user_id) {
        return String(shift.id);
      }
      if (shift && shiftOwner(shift) === null && shift.client_sync_id === p.id) {
        await update("shifts", String(shift.id), { opened_by: p.user_id });
        return String(shift.id);
      }
    }
  }
  const row: Fields = { id: p.id, client_sync_id: p.id, cashier_id: p.user_id, status: "open", opening_cash: p.opening_cash, opened_at: p.opened_at };
  let response = await adaptive("shifts", row, (body) => db().from("shifts").insert(body).abortSignal(deadline()));
  if (response.error?.code === "23502" && /opened_by/.test(response.error.message ?? "")) {
    response = await adaptive("shifts", { ...row, opened_by: p.user_id }, (body) => db().from("shifts").insert(body).abortSignal(deadline()));
  }
  if (response.error && !(await findRow("shifts", p.id))) {
    throw failure(response);
  }
  return p.id;
}

async function closeShiftLegacy(p: OperationPayloads["shift_close"], local: Fields): Promise<void> {
  const shift = await findRow("shifts", p.id);
  if (!shift) {
    throw new Stop({ status: "failed", error: "الوردية غير موجودة في قاعدة البيانات." });
  }
  if (shift.status === "closed") {
    return;
  }
  const compact = "opened_by" in shift && !("cashier_id" in shift);
  // Given an unknown key, the compact schema's function would insert another shift.
  if (compact && typeof shift.client_sync_id === "string" && shift.client_sync_id && typeof shift.opened_by === "string") {
    const answer = await rpc("upsert_shift_sync", compactShiftArgs({
      clientSyncId: shift.client_sync_id, owner: shift.opened_by, status: "closed",
      openingCash: shift.opening_cash, closingCash: p.closing_cash, notes: p.notes || shift.notes,
    }));
    if (answer.error && !isMissingFunction(answer) && !isBrokenFunction(answer.error)) {
      throw failure(answer);
    }
    if (!answer.error) {
      accepted(answer.data);
      if ((await findRow("shifts", p.id))?.status === "closed") {
        return;
      }
    }
  }
  for (const args of [{ p_shift_id: p.id, p_closing_cash: p.closing_cash, p_notes: p.notes }, { p_shift_id: p.id, p_actual_cash: p.closing_cash }]) {
    const response = await rpc("close_shift", args);
    if (!response.error) {
      accepted(response.data);
      return;
    }
    if (!isMissingFunction(response)) {
      throw failure(response);
    }
  }
  // Only the compact schema, which has no closing function, is written directly.
  if (!compact) {
    throw failure({ data: null, error: { code: "PGRST202" }, status: 404 });
  }
  const totals = Object.fromEntries(["expected_cash", "difference", "sales_total"].filter((key) => key in shift && local[key] != null).map((key) => [key, local[key]]));
  const response = await adaptive(
    "shifts",
    { ...totals, status: "closed", closing_cash: p.closing_cash, closed_at: p.closed_at, ...(p.notes ? { notes: p.notes } : {}) },
    (body) => db().from("shifts").update(body).eq("id", p.id).eq("status", "open").select("id").abortSignal(deadline()),
  );
  if (response.error) {
    throw failure(response);
  }
  if ((!Array.isArray(response.data) || response.data.length === 0) && (await findRow("shifts", p.id))?.status !== "closed") {
    throw new Stop({ status: "failed", error: "تعذر إغلاق الوردية في قاعدة البيانات." });
  }
}

async function saleRow(id: string): Promise<Fields> {
  const sale = (await findRow("sales", id)) ?? {};
  return {
    sale_id: id,
    invoice_number: String(sale.invoice_number ?? ""),
    subtotal: sale.subtotal,
    discount: sale.discount,
    total: sale.total,
    paid_amount: sale.paid_amount ?? sale.total,
    remaining_amount: sale.remaining_amount ?? 0,
    status: saleStatus(sale.status),
    payment_method: sale.payment_method,
  };
}

/** The id of a sale already recorded under this key. */
async function recordedSale(key: string): Promise<string | null> {
  for (const column of ["idempotency_key", "client_sync_id"]) {
    const response = await send<Fields[]>(db().from("sales").select("id").eq(column, key).limit(1).abortSignal(deadline()));
    if (response.error && !["42703", "22P02", "42501"].includes(response.error.code ?? "")) {
      throw failure(response);
    }
    const id = response.data?.[0]?.id;
    if (typeof id === "string") {
      return id;
    }
  }
  return null;
}

/** Whether create_sale_atomic is installed. A read-only call never records a sale. */
export async function hasAtomicSale(): Promise<boolean | null> {
  const response = await send(db().rpc("create_sale_atomic", { p_payload: {} }, { get: true }).abortSignal(deadline()));
  if (isTransient(response)) {
    return null;
  }
  return !isMissingFunction(response) && !isBrokenFunction(response.error) && response.status !== 404 && response.error?.code !== "42501";
}

async function recordSale(key: string, p: OperationPayloads["sale_complete"], actorId: string | null, full: boolean): Promise<unknown> {
  const base = { p_shift_id: p.shift_id, p_discount: p.discount, p_payment_method: p.payment_method, p_items: p.items, p_customer_id: p.customer_id };
  const atomic = await rpc("create_sale_atomic", { p_payload: salePayload(key, p, actorId) });
  const stockRejected = (value: unknown) => /stock|insufficient|المخزون/i.test(typeof value === "string" ? value : JSON.stringify(value ?? ""));
  if (!atomic.error) {
    try {
      return confirmed(atomic.data);
    } catch (error) {
      const outcomeError = error instanceof Stop && "error" in error.outcome ? error.outcome.error : "";
      if (!(error instanceof Stop) || (!stockRejected(outcomeError) && !stockRejected(atomic.data))) {
        throw error;
      }
    }
  } else {
    if (full && isMissingFunction(atomic)) {
      throw new Stop({ status: "retry", error: RELOADING });
    }
    // Recorded under this key by an earlier attempt.
    if (atomic.error.code === "23505") {
      const earlier = await recordedSale(key);
      if (earlier) {
        return { sale_id: earlier, duplicate: true };
      }
    }
    // A raised error rolls the whole sale back, so the next function may try.
    if (!isMissingFunction(atomic) && !isBrokenFunction(atomic.error) && !stockRejected(atomic.error.message)) {
      throw failure(atomic);
    }
  }
  return firstKnown([
    ["complete_sale_instant", { ...base, p_idempotency_key: key, p_paid_amount: p.paid_amount, p_store_snapshot: p.store_snapshot, p_occurred_at: p.created_at }, true],
    ["complete_sale_instant_keyed", { ...base, p_idempotency_key: key }, true],
    ["complete_sale_instant", base, false],
    ["complete_sale", { ...base, p_paid_amount: p.paid_amount }, false],
  ]);
}

async function completeSale(key: string, p: OperationPayloads["sale_complete"], actorId: string | null, repeated: boolean, full: boolean): Promise<Fields> {
  const earlier = repeated ? await recordedSale(key) : null;
  if (earlier) {
    return saleRow(earlier);
  }
  const data = await recordSale(key, p, actorId, full);
  const answer = saleAnswer(data);
  const { fields } = answer;
  const id = answer.id ?? (await recordedSale(key).catch(() => {
    console.warn("recorded sale could not be looked up");
    return null;
  }));
  if (!id) {
    if (full) {
      throw new Stop({ status: "retry", error: UNCONFIRMED });
    }
    if (isDuplicateAnswer(data)) {
      return { ...fields, sale_id: p.id, status: saleStatus(fields.status) };
    }
    throw new Stop({ status: "conflict", error: UNCERTAIN, uncertain: true });
  }
  if (fields.invoice_number != null && fields.total != null && fields.paid_amount != null && saleStatus(fields.status) === fields.status) {
    return { ...fields, sale_id: id, invoice_number: String(fields.invoice_number) };
  }
  try {
    return await saleRow(id);
  } catch (error) {
    // The sale is recorded; only its details are missing.
    console.warn("sale details unavailable after sync", error instanceof Stop ? error.outcome.status : error);
    return { ...fields, sale_id: id, status: saleStatus(fields.status) };
  }
}

async function refundLines(p: OperationPayloads["sale_refund"]): Promise<Fields[]> {
  const lines = (await must<Fields[]>(db().from("sale_items").select("id, product_id").eq("sale_id", p.sale_id).limit(500).abortSignal(deadline()))) ?? [];
  return p.items.map((item) => {
    const match = lines.find((l) => l.id === item.sale_item_id) ?? lines.find((l) => l.product_id === item.product_id);
    return { sale_item_id: match?.id ?? item.sale_item_id, qty: item.qty };
  });
}

async function keyedOperation(key: string, kind: string, payload: Fields, legacy: () => Promise<Array<[string, Fields, boolean]>>): Promise<Fields> {
  const response = await rpc("sync_operation", { p_key: key, p_kind: kind, p_payload: payload });
  if (!response.error) {
    return rpcBody(confirmed(response.data));
  }
  if (!isMissingFunction(response)) {
    throw failure(response);
  }
  return rpcBody(await firstKnown(await legacy()));
}

const synced = (result: Fields | null = null, ids?: Record<string, string>): Sent => ({ outcome: { status: "synced", result }, ids });
const mapping = (local: string, remote: unknown) => (typeof remote === "string" && remote && remote !== local ? { [local]: remote } : undefined);

const OWN_FUNCTION = new Set<SyncItem["kind"]>(["shift_open", "shift_close", "sale_complete"]);

const CREATES: Partial<Record<SyncItem["kind"], MirroredTable>> = {
  product_create: "products",
  category_create: "categories",
  customer_create: "customers",
  supplier_create: "suppliers",
  expense_create: "expenses",
};

async function dispatchFull(item: SyncItem): Promise<Sent> {
  const key = keyOf(item);
  const response = await rpc("sync_operation", { p_key: key, p_kind: item.kind, p_payload: { ...item.payload, idempotency_key: key, client_sync_id: item.client_sync_id || key } });
  if (response.error) {
    // The function was there moments ago; the schema cache is likely reloading.
    if (isMissingFunction(response)) {
      throw new Stop({ status: "retry", error: RELOADING });
    }
    const table = CREATES[item.kind];
    const id = (item.payload as Fields).id;
    if (response.error.code === "23505" && table && typeof id === "string" && (await exists(table, id))) {
      return synced({ id, duplicate: true });
    }
    throw failure(response);
  }
  const result = asFields(rpcBody(confirmed(response.data)));
  return synced(result, mapping(item.id, result.refund_id ?? result.payment_id ?? result.purchase_id ?? result.id));
}

async function dispatch(item: SyncItem, full: boolean): Promise<Sent> {
  if (full && !OWN_FUNCTION.has(item.kind)) {
    return dispatchFull(item);
  }
  switch (item.kind) {
    case "product_create": {
      const p = item.payload;
      await insertOnce("products", p.id, { ...(await productFields(p.id, p.fields)), stock_qty: p.opening_stock });
      if (fixed(p.opening_stock) > 0 && !(await exists("stock_movements", p.id))) {
        const response = await adaptive(
          "stock_movements",
          { id: p.id, product_id: p.id, movement_type: "adjustment", qty: p.opening_stock, qty_before: "0", qty_after: p.opening_stock, notes: "رصيد افتتاحي عند إنشاء الصنف", created_by: item.actor_id },
          (body) => db().from("stock_movements").upsert(body, { onConflict: "id", ignoreDuplicates: true }).abortSignal(deadline()),
        );
        if (response.error) {
          throw failure(response);
        }
      }
      return synced({ id: p.id });
    }
    case "product_update":
      await update("products", item.payload.id, await productFields(item.payload.id, item.payload.fields));
      return synced();
    case "category_create": {
      const p = item.payload;
      if (!(await exists("categories", p.id))) {
        const response = await adaptive("categories", { id: p.id, name: p.name, is_active: true }, (body) =>
          db().from("categories").upsert(body, { onConflict: "id", ignoreDuplicates: true }).abortSignal(deadline()));
        if (response.error) {
          throw failure(response);
        }
      }
      return synced();
    }
    case "category_rename":
      await update("categories", item.payload.id, { name: item.payload.name });
      return synced();
    case "category_delete":
      await must(db().from("categories").delete().eq("id", item.payload.id).abortSignal(deadline()));
      return synced();
    case "stock_adjust": {
      const p = item.payload;
      const result = await keyedOperation(keyOf(item), item.kind, p, async () => [
        ["adjust_stock", { p_product_id: p.product_id, p_qty_delta: p.qty, p_movement_type: p.type, p_notes: p.notes }, false],
        ["adjust_stock", { p_product_id: p.product_id, p_qty_change: p.qty, p_type: p.type === "sale_return" ? "return" : p.type, p_note: p.notes }, false],
      ]);
      return synced(result);
    }
    case "shift_open": {
      const p = item.payload;
      const response = await rpc("upsert_shift_sync", { p_client_sync_id: p.id, p_shift_id: p.id, p_status: "open", p_opening_cash: p.opening_cash, p_occurred_at: p.opened_at });
      if (response.error && !isMissingFunction(response)) {
        throw failure(response);
      }
      if (full) {
        if (response.error) {
          throw new Stop({ status: "retry", error: RELOADING });
        }
        confirmed(response.data);
      }
      const id = response.error ? await openShiftLegacy(p) : (shiftAnswer(accepted(response.data)) ?? p.id);
      return synced({ shift_id: id }, mapping(p.id, id));
    }
    case "shift_close": {
      const p = item.payload;
      const response = await rpc("upsert_shift_sync", {
        p_client_sync_id: p.client_sync_id, p_shift_id: p.id, p_status: "closed", p_opening_cash: p.opening_cash,
        p_closing_cash: p.closing_cash, p_notes: p.notes, p_occurred_at: p.closed_at,
      });
      if (response.error) {
        if (!isMissingFunction(response)) {
          throw failure(response);
        }
        if (full) {
          throw new Stop({ status: "retry", error: RELOADING });
        }
        await closeShiftLegacy(p, item.effects[0]?.set ?? {});
        return synced({});
      }
      return synced(rpcBody(full ? confirmed(response.data) : accepted(response.data)));
    }
    case "sale_complete": {
      const result = await completeSale(keyOf(item), item.payload, item.actor_id, item.attempts > 1, full);
      return synced(result, mapping(item.payload.id, result.sale_id));
    }
    case "sale_refund": {
      const p = item.payload;
      const result = await keyedOperation(keyOf(item), item.kind, p, async () => {
        const items = await refundLines(p);
        return [
          ["refund_sale", { p_sale_id: p.sale_id, p_items: items, p_notes: p.notes }, false],
          ["refund_sale", { p_sale_id: p.sale_id, p_items: items, p_reason: p.notes }, false],
        ];
      });
      return synced(result, mapping(item.id, result.refund_id));
    }
    case "customer_create":
      await insertOnce("customers", item.payload.id, { is_active: true, ...item.payload.fields, balance: 0 });
      return synced();
    case "customer_update":
      await update("customers", item.payload.id, item.payload.fields);
      return synced();
    case "customer_payment": {
      const p = item.payload;
      const result = await keyedOperation(keyOf(item), item.kind, p, async () => [
        ["record_customer_payment", { p_customer_id: p.customer_id, p_amount: p.amount, p_payment_method: p.payment_method, p_note: p.note }, false],
      ]);
      return synced(result, mapping(item.id, result.payment_id));
    }
    case "expense_create": {
      const { id, ...fields } = item.payload;
      await insertOnce("expenses", id, { ...fields, created_by: item.actor_id });
      return synced();
    }
    case "supplier_create":
      await insertOnce("suppliers", item.payload.id, { is_active: true, ...item.payload.fields, balance: 0 });
      return synced();
    case "supplier_payment": {
      const p = item.payload;
      const result = rpcBody(await firstKnown([
        ["record_supplier_payment", { p_supplier_id: p.supplier_id, p_amount: p.amount, p_payment_method: p.payment_method, p_note: p.note }, false],
      ]));
      return synced(result, mapping(item.id, result.payment_id));
    }
    case "purchase_complete": {
      const p = item.payload;
      const result = rpcBody(await firstKnown([
        ["complete_purchase", { p_supplier_id: p.supplier_id, p_paid_amount: p.paid_amount, p_payment_method: p.payment_method, p_items: p.items }, false],
      ]));
      return synced(result, mapping(item.id, result.purchase_id));
    }
  }
}

/** Operations that may reach a function without deduplication. */
export const UNKEYED_KINDS: ReadonlySet<SyncItem["kind"]> = new Set(["sale_complete", "sale_refund", "customer_payment", "stock_adjust"]);

/** Sends one queued operation to the database. */
export async function sendOperation(item: SyncItem, ids: MirrorMeta["ids"], full = false): Promise<Sent> {
  try {
    return await dispatch(remapItem(item, ids), full);
  } catch (error) {
    if (error instanceof Stop) {
      return { outcome: error.outcome };
    }
    const thrown = { data: null, error: { message: error instanceof Error ? `${error.name}: ${error.message}` : String(error) }, status: -1 };
    if (isTransient(thrown)) {
      const keyed = full || !(UNKEYED_KINDS.has(item.kind) || item.kind === "purchase_complete" || item.kind === "supplier_payment");
      return { outcome: failure(thrown, keyed).outcome };
    }
    console.error("sync failed", item.kind, error);
    return { outcome: { status: "failed", error: FAILED } };
  }
}
