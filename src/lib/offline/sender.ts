import { decimal, fixed, lineTotal } from "@/lib/offline/amounts";
import { adaptColumns } from "@/lib/offline/columns";
import { remapItem } from "@/lib/offline/ids";
import type { OperationPayloads, SyncItem } from "@/lib/offline/operations";
import type { Outcome } from "@/lib/offline/queue";
import { asFields, compactShiftArgs, confirmsWrite, isBrokenFunction, isDuplicateAnswer, rpcBody, rpcRejection, saleAnswer, salePayload, saleStatus, saleTotals, shiftAnswer } from "@/lib/offline/rpc-contracts";
import { deadline, describeRemoteError, isMissingFunction, isMissingTable, isTransient, mayHaveApplied, observe, type RemoteResponse } from "@/lib/offline/remote";
import type { MirrorMeta } from "@/lib/offline/store";
import type { MirroredTable } from "@/lib/offline/tables";
import { toLiveWrite } from "@/lib/pos3/rows";
import { createSyncClient } from "@/lib/supabase/client";
import { callPosRpc, formatPosFailure, logPosFailure, sanitizePosPayload, tableEndpoint } from "@/lib/supabasePosClient";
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
  const endpoint = "endpoint" in response && typeof response.endpoint === "string" ? response.endpoint : "sync";
  console.warn("sync rejected", endpoint, code, response.error?.message);
  return new Stop({
    status: code === "23505" ? "conflict" : "failed",
    error: `${formatPosFailure(endpoint, response.error, response.status)} · ${describeRemoteError(response.error, FAILED)}`,
  });
}

async function send<T = unknown>(request: PromiseLike<unknown>, endpoint = "/rest/v1"): Promise<RemoteResponse<T> & { endpoint: string }> {
  const response = observe((await request) as RemoteResponse<T>);
  if (response.error) {
    logPosFailure({
      endpoint,
      status: response.status,
      code: response.error.code,
      message: response.error.message,
    });
  }
  return Object.assign(response, { endpoint });
}

async function must<T = unknown>(request: PromiseLike<unknown>, keyed = true, endpoint = "/rest/v1"): Promise<T | null> {
  const response = await send<T>(request, endpoint);
  if (response.error) {
    throw failure(response, keyed);
  }
  return response.data;
}

const db = () => createSyncClient();
const rpc = (name: string, args: Fields) => callPosRpc(db(), name, args, deadline());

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
  const current = toLiveWrite(table, Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)));
  for (;;) {
    const response = await send(write(current), tableEndpoint(table));
    if (!response.error || !adaptColumns(table, current, response.error)) {
      return response;
    }
  }
}

async function exists(table: MirroredTable, id: string): Promise<boolean> {
  const response = await send(db().from(table).select("id").eq("id", id).abortSignal(deadline()).maybeSingle(), tableEndpoint(table));
  if (response.error) {
    if (isMissingTable(response) || isMissingFunction(response)) {
      return false;
    }
    throw failure(response);
  }
  return response.data !== null;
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

/** Increments both live stock columns once so a return or purchase never double-counts. */
async function bumpStockOnce(productId: string, qtyDelta: string, wholesale?: string): Promise<void> {
  const row = await findRow("products", productId);
  if (!row) {
    return;
  }
  const next = decimal(fixed(row.stock ?? row.quantity ?? row.stock_qty) + fixed(qtyDelta));
  await update("products", productId, {
    stock: next,
    quantity: next,
    ...(wholesale !== undefined ? { wholesale_price: wholesale } : {}),
  });
}

const CODES = { barcode: "هذا الباركود مستخدم لصنف آخر.", sku: "رمز الصنف (SKU) مستخدم لصنف آخر." } as const;

function stripEmptyForeignKeys(fields: Fields): Fields {
  return sanitizePosPayload(fields);
}

async function tryProductRpc(id: string, fields: Fields, openingStock?: string): Promise<boolean> {
  const payload = stripEmptyForeignKeys({ id, ...fields, ...(openingStock !== undefined ? { opening_stock: openingStock, stock_qty: openingStock } : {}) });
  const candidates: Array<[string, Fields]> = [
    ["pos3_upsert_product", { p_payload: payload }],
    ["pos3_upsert_product", payload],
    ["upsert_product_sync", { p_payload: payload }],
    ["upsert_product_sync", payload],
    ["save_product", { p_payload: payload }],
    ["upsert_product", { p_payload: payload }],
    ["save_product", payload],
    ["upsert_product", { p_id: id, ...payload }],
  ];
  for (const [name, args] of candidates) {
    const response = await rpc(name, args);
    if (!response.error) {
      accepted(response.data);
      return true;
    }
    if (!isMissingFunction(response) && !isBrokenFunction(response.error) && response.error?.code !== "PGRST205") {
      throw failure(response);
    }
  }
  const outbox = await rpc("sync_pos_outbox_item", {
    p_payload: { kind: openingStock !== undefined ? "product_create" : "product_update", id, fields: payload, opening_stock: openingStock },
  });
  if (!outbox.error) {
    accepted(outbox.data);
    return true;
  }
  if (!isMissingFunction(outbox) && outbox.error?.code !== "PGRST205") {
    throw failure(outbox);
  }
  return false;
}

async function upsertProductRow(id: string, fields: Fields, openingStock?: string): Promise<void> {
  const row = stripEmptyForeignKeys({
    ...fields,
    id,
    client_sync_id: id,
    ...(openingStock !== undefined ? { stock_qty: openingStock } : {}),
  });
  if (await exists("products", id)) {
    const { id: _id, client_sync_id: _key, ...patch } = row;
    await update("products", id, patch);
    return;
  }
  let response = await adaptive("products", row, (body) =>
    db().from("products").upsert(body, { onConflict: "id" }).abortSignal(deadline()),
  );
  if (response.error?.code === "42P10") {
    response = await adaptive("products", row, (body) =>
      db().from("products").upsert(body, { onConflict: "client_sync_id" }).abortSignal(deadline()),
    );
  }
  if (response.error && !(await exists("products", id))) {
    throw failure(response);
  }
}

/** Product fields with normalized codes. Fails when another product holds one of them. */
async function productFields(id: string, fields: Fields): Promise<Fields> {
  const next = stripEmptyForeignKeys(fields);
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
    const response = await send<unknown[]>(matching.neq("id", id).limit(1).abortSignal(deadline()), tableEndpoint("products"));
    if (response.error?.code === "42703") {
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
  return must<Fields>(db().from(table).select("*").eq("id", id).abortSignal(deadline()).maybeSingle(), true, tableEndpoint(table));
}

const shiftOwner = (shift: Fields) => shift.cashier_id ?? shift.user_id ?? shift.opened_by ?? null;

async function upsertShiftByClientKey(row: Fields): Promise<string> {
  const key = typeof row.client_sync_id === "string" && row.client_sync_id ? row.client_sync_id : String(row.id ?? "");
  const known = (typeof row.id === "string" ? await findRow("shifts", row.id) : null) ?? (key ? await findShiftByKey(key) : null);
  if (known) {
    if (!(row.status === "closed" && known.status === "closed")) {
      const { id: _id, client_sync_id: _key, ...patch } = row;
      await update("shifts", String(known.id), patch);
    }
    return String(known.id);
  }
  let response = await adaptive("shifts", row, (body) =>
    db().from("shifts").upsert(body, { onConflict: "client_sync_id" }).abortSignal(deadline()),
  );
  if (response.error?.code === "42P10" || response.error?.code === "42703") {
    response = await adaptive("shifts", row, (body) =>
      db().from("shifts").upsert(body, { onConflict: "id" }).abortSignal(deadline()),
    );
  }
  if (response.error && !(typeof row.id === "string" && (await findRow("shifts", row.id)))) {
    throw failure(response);
  }
  return String(row.id ?? key);
}

async function findShiftByKey(key: string): Promise<Fields | null> {
  const response = await send<Fields[]>(db().from("shifts").select("*").eq("client_sync_id", key).limit(1).abortSignal(deadline()), tableEndpoint("shifts"));
  if (response.error?.code === "42703") {
    return null;
  }
  if (response.error) {
    throw failure(response);
  }
  return response.data?.[0] ?? null;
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
    const response = await send<Fields[]>(db().from("sales").select("id").eq(column, key).limit(1).abortSignal(deadline()), tableEndpoint("sales"));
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
  const response = await send(db().rpc("create_sale_atomic", { p_payload: {} }, { get: true }).abortSignal(deadline()), "/rest/v1/rpc/create_sale_atomic");
  if (isTransient(response)) {
    return null;
  }
  return !isMissingFunction(response) && !isBrokenFunction(response.error) && response.status !== 404 && response.error?.code !== "42501";
}

async function recordSale(key: string, p: OperationPayloads["sale_complete"], actorId: string | null, full: boolean): Promise<unknown> {
  const base = { p_shift_id: p.shift_id, p_discount: p.discount, p_payment_method: p.payment_method, p_items: p.items, p_customer_id: p.customer_id };
  const payload = sanitizePosPayload(salePayload(key, p, actorId));
  const named = await rpc("pos3_create_sale", { p_payload: payload, p_idempotency_key: key });
  if (!named.error) {
    return confirmed(named.data);
  }
  if (!isMissingFunction(named) && !isBrokenFunction(named.error) && named.error.code !== "PGRST205") {
    if (named.error.code === "23505") {
      const earlier = await recordedSale(key);
      if (earlier) {
        return { sale_id: earlier, duplicate: true };
      }
    }
    if (!/stock|insufficient|المخزون/i.test(named.error.message ?? "")) {
      throw failure(named);
    }
  }
  const atomic = await rpc("create_sale_atomic", { p_payload: payload });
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
  try {
    return await firstKnown([
      ["complete_sale_instant", { ...base, p_idempotency_key: key, p_paid_amount: p.paid_amount, p_store_snapshot: p.store_snapshot, p_occurred_at: p.created_at }, true],
      ["complete_sale_instant_keyed", { ...base, p_idempotency_key: key }, true],
      ["complete_sale_instant", base, false],
      ["complete_sale", { ...base, p_paid_amount: p.paid_amount }, false],
    ]);
  } catch (error) {
    if (!(error instanceof Stop) || error.outcome.status === "retry") {
      throw error;
    }
    const outbox = await rpc("sync_pos_outbox_item", {
      p_payload: sanitizePosPayload({
        kind: "sale_complete",
        idempotency_key: key,
        ...salePayload(key, p, actorId),
      }),
    });
    if (!outbox.error) {
      return confirmed(outbox.data);
    }
    if (!isMissingFunction(outbox) && outbox.error?.code !== "PGRST205") {
      throw failure(outbox);
    }
    return upsertSaleByKey(key, p, actorId);
  }
}

async function upsertSaleByKey(key: string, p: OperationPayloads["sale_complete"], actorId: string | null): Promise<Fields> {
  const earlier = await recordedSale(key);
  if (earlier) {
    return { sale_id: earlier, duplicate: true };
  }
  const totals = saleTotals(p);
  const row: Fields = {
    id: p.id,
    idempotency_key: key,
    client_sync_id: key,
    shift_id: p.shift_id,
    customer_id: p.customer_id,
    cashier_id: actorId,
    discount: p.discount,
    paid_amount: p.paid_amount,
    payment_method: p.payment_method,
    subtotal: totals.subtotal,
    total: totals.total,
    remaining_amount: "0",
    status: "paid",
    created_at: p.created_at,
    store_snapshot: p.store_snapshot,
    items: totals.items,
    invoice_number: p.id.slice(0, 8),
  };
  let response = await adaptive("sales", stripEmptyForeignKeys(row), (body) =>
    db().from("sales").upsert(body, { onConflict: "id" }).abortSignal(deadline()),
  );
  if (response.error?.code === "42P10" || response.error?.code === "42703") {
    response = await adaptive("sales", stripEmptyForeignKeys(row), (body) =>
      db().from("sales").upsert(body, { onConflict: "id" }).abortSignal(deadline()),
    );
  }
  if (response.error && !(response.error.code === "23505" && (await recordedSale(key)))) {
    throw failure(response);
  }
  const saleId = (await recordedSale(key)) ?? p.id;
  for (const line of totals.items) {
    const itemRow = {
      id: `${p.id}:${line.product_id}`,
      sale_id: saleId,
      product_id: line.product_id,
      qty: line.qty,
      unit_price: line.unit_price,
      line_total: line.line_total,
      client_sync_id: `${key}:${line.product_id}`,
    };
    const inserted = await adaptive("sale_items", itemRow, (body) =>
      db().from("sale_items").upsert(body, { onConflict: "id" }).abortSignal(deadline()),
    );
    if (inserted.error && inserted.error.code !== "23505" && inserted.error.code !== "PGRST205" && inserted.error.code !== "42P01") {
      throw failure(inserted);
    }
    await bumpStockOnce(line.product_id, decimal(-fixed(line.qty)));
  }
  if (p.customer_id && fixed(p.paid_amount) < fixed(totals.total)) {
    const customer = await findRow("customers", p.customer_id);
    if (customer) {
      await update("customers", p.customer_id, {
        balance: decimal(fixed(customer.balance) + fixed(totals.total) - fixed(p.paid_amount)),
      });
    }
  }
  return { sale_id: saleId, duplicate: false };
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
  const response = await send<Fields[]>(db().from("sale_items").select("id, product_id").eq("sale_id", p.sale_id).limit(500).abortSignal(deadline()), tableEndpoint("sale_items"));
  if (response.error) {
    if (isMissingTable(response)) {
      return p.items.map((item) => ({ sale_item_id: item.sale_item_id, qty: item.qty, product_id: item.product_id }));
    }
    throw failure(response);
  }
  const lines = response.data ?? [];
  return p.items.map((item) => {
    const match = lines.find((l) => l.id === item.sale_item_id) ?? lines.find((l) => l.product_id === item.product_id);
    return { sale_item_id: match?.id ?? item.sale_item_id, qty: item.qty, product_id: item.product_id ?? match?.product_id };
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
      const fields = await productFields(p.id, p.fields);
      if (!(await tryProductRpc(p.id, fields, p.opening_stock))) {
        await upsertProductRow(p.id, fields, p.opening_stock);
      }
      if (fixed(p.opening_stock) > 0 && !(await exists("stock_movements", p.id))) {
        const response = await adaptive(
          "stock_movements",
          { id: p.id, product_id: p.id, movement_type: "adjustment", qty: p.opening_stock, qty_before: "0", qty_after: p.opening_stock, notes: "رصيد افتتاحي عند إنشاء الصنف", created_by: item.actor_id },
          (body) => db().from("stock_movements").upsert(body, { onConflict: "id", ignoreDuplicates: true }).abortSignal(deadline()),
        );
        if (response.error && response.error.code !== "PGRST205" && response.error.code !== "42P01") {
          throw failure(response);
        }
      }
      return synced({ id: p.id });
    }
    case "product_update": {
      const fields = await productFields(item.payload.id, item.payload.fields);
      if (!(await tryProductRpc(item.payload.id, fields))) {
        await upsertProductRow(item.payload.id, fields);
      }
      return synced();
    }
    case "category_create": {
      const p = item.payload;
      if (!(await exists("categories", p.id))) {
        const response = await adaptive("categories", { id: p.id, name: p.name, is_active: true }, (body) =>
          db().from("categories").upsert(body, { onConflict: "id", ignoreDuplicates: true }).abortSignal(deadline()));
        if (response.error && !isMissingTable(response)) {
          throw failure(response);
        }
      }
      return synced();
    }
    case "category_rename": {
      try {
        await update("categories", item.payload.id, { name: item.payload.name });
      } catch (error) {
        const message =
          error instanceof Stop && error.outcome.status !== "synced" ? error.outcome.error ?? "" : "";
        if (!(error instanceof Stop) || !/PGRST205|42P01/.test(message)) {
          throw error;
        }
      }
      return synced();
    }
    case "category_delete": {
      const response = await send(db().from("categories").delete().eq("id", item.payload.id).abortSignal(deadline()), tableEndpoint("categories"));
      if (response.error && !isMissingTable(response)) {
        throw failure(response);
      }
      return synced();
    }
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
      const attempts = [
        compactShiftArgs({ clientSyncId: p.id, owner: p.user_id, status: "open", openingCash: p.opening_cash }),
        { p_client_sync_id: p.id, p_shift_id: p.id, p_status: "open", p_opening_cash: p.opening_cash, p_occurred_at: p.opened_at },
      ];
      let response = await rpc("upsert_shift_sync", attempts[0]);
      if (response.error && (isMissingFunction(response) || isBrokenFunction(response.error))) {
        response = await rpc("upsert_shift_sync", attempts[1]);
      }
      if (!response.error) {
        const remoteId = shiftAnswer(accepted(response.data)) ?? p.id;
        const remote = (await findRow("shifts", remoteId)) ?? (await findShiftByKey(p.id));
        const owner = remote ? shiftOwner(remote) : null;
        const ours = remote && (owner === p.user_id || remote.id === p.id || remote.client_sync_id === p.id);
        if (ours && remote) {
          if (owner == null) {
            await update("shifts", String(remote.id), { opened_by: p.user_id, cashier_id: p.user_id });
          }
          return synced({ shift_id: String(remote.id) }, mapping(p.id, remote.id));
        }
        if (!remote) {
          return synced({ shift_id: remoteId }, mapping(p.id, remoteId));
        }
      } else if (!isMissingFunction(response) && !isBrokenFunction(response.error)) {
        throw failure(response);
      }
      const openOutbox = await rpc("sync_pos_outbox_item", {
        p_payload: sanitizePosPayload({ ...p, kind: "shift_open" }),
      });
      if (!openOutbox.error) {
        const remoteId = shiftAnswer(accepted(openOutbox.data)) ?? p.id;
        return synced({ shift_id: remoteId }, mapping(p.id, remoteId));
      }
      if (!isMissingFunction(openOutbox) && openOutbox.error?.code !== "PGRST205") {
        throw failure(openOutbox);
      }
      const id = await upsertShiftByClientKey({
        id: p.id,
        client_sync_id: p.id,
        cashier_id: p.user_id,
        opened_by: p.user_id,
        status: "open",
        opening_cash: p.opening_cash,
        opened_at: p.opened_at,
      });
      return synced({ shift_id: id }, mapping(p.id, id));
    }
    case "shift_close": {
      const p = item.payload;
      const currentShift = await findRow("shifts", p.id);
      const closeKey = (typeof currentShift?.client_sync_id === "string" && currentShift.client_sync_id) || p.client_sync_id || p.id;
      const attempts = [
        compactShiftArgs({
          clientSyncId: closeKey,
          owner: p.user_id,
          status: "closed",
          openingCash: p.opening_cash,
          closingCash: p.closing_cash,
          notes: p.notes,
        }),
        {
          p_client_sync_id: closeKey, p_shift_id: p.id, p_status: "closed", p_opening_cash: p.opening_cash,
          p_closing_cash: p.closing_cash, p_notes: p.notes, p_occurred_at: p.closed_at,
        },
      ];
      let response = await rpc("upsert_shift_sync", attempts[0]);
      if (response.error && (isMissingFunction(response) || isBrokenFunction(response.error))) {
        response = await rpc("upsert_shift_sync", attempts[1]);
      }
      if (!response.error) {
        accepted(response.data);
        const current = await findRow("shifts", p.id);
        if (!current || current.status === "closed") {
          return synced(rpcBody(response.data));
        }
      } else if (!isMissingFunction(response) && !isBrokenFunction(response.error)) {
        throw failure(response);
      }
      const closeOutbox = await rpc("sync_pos_outbox_item", {
        p_payload: sanitizePosPayload({ ...p, kind: "shift_close", client_sync_id: closeKey }),
      });
      if (!closeOutbox.error) {
        accepted(closeOutbox.data);
        return synced(rpcBody(closeOutbox.data));
      }
      if (!isMissingFunction(closeOutbox) && closeOutbox.error?.code !== "PGRST205") {
        throw failure(closeOutbox);
      }
      await upsertShiftByClientKey({
        id: p.id,
        client_sync_id: closeKey,
        status: "closed",
        opening_cash: p.opening_cash,
        closing_cash: p.closing_cash,
        closed_at: p.closed_at,
        notes: p.notes,
      });
      return synced({});
    }
    case "sale_complete": {
      const result = await completeSale(keyOf(item), item.payload, item.actor_id, item.attempts > 1, full);
      return synced(result, mapping(item.payload.id, result.sale_id));
    }
    case "sale_refund": {
      const p = item.payload;
      try {
        const result = await keyedOperation(keyOf(item), item.kind, p, async () => {
          const items = await refundLines(p);
          return [
            ["pos3_create_return", { p_sale_id: p.sale_id, p_items: items, p_notes: p.notes, p_idempotency_key: keyOf(item) }, true],
            ["refund_sale", { p_sale_id: p.sale_id, p_items: items, p_notes: p.notes }, false],
            ["refund_sale", { p_sale_id: p.sale_id, p_items: items, p_reason: p.notes }, false],
          ];
        });
        return synced(result, mapping(item.id, result.refund_id));
      } catch (error) {
        if (!(error instanceof Stop) || error.outcome.status === "retry") {
          throw error;
        }
        const restored = new Set<string>();
        for (const line of p.items) {
          const productId = line.product_id;
          if (!productId || restored.has(productId)) {
            continue;
          }
          restored.add(productId);
          const qty = p.items.filter((entry) => entry.product_id === productId).reduce((sum, entry) => sum + fixed(entry.qty), 0);
          await bumpStockOnce(productId, decimal(qty));
        }
        await insertOnce("sale_refunds", item.id, {
          sale_id: p.sale_id,
          items: p.items,
          refund_total: p.items.reduce((sum, line) => sum + fixed(line.qty), 0),
          created_at: new Date().toISOString(),
        });
        return synced({ refund_id: item.id });
      }
    }
    case "customer_create":
      await insertOnce("customers", item.payload.id, { is_active: true, ...item.payload.fields, balance: 0 });
      return synced();
    case "customer_update":
      await update("customers", item.payload.id, item.payload.fields);
      return synced();
    case "customer_payment": {
      const p = item.payload;
      const key = keyOf(item);
      const result = await keyedOperation(key, item.kind, p, async () => [
        ["pos3_record_customer_payment", { p_customer_id: p.customer_id, p_amount: p.amount, p_payment_method: p.payment_method, p_note: p.note, p_idempotency_key: key }, true],
        ["pos3_record_customer_payment", { p_customer_id: p.customer_id, p_amount: p.amount, p_idempotency_key: key }, true],
        ["record_customer_payment", { p_customer_id: p.customer_id, p_amount: p.amount, p_payment_method: p.payment_method, p_note: p.note }, false],
      ]);
      return synced(result, mapping(item.id, result.payment_id));
    }
    case "expense_create": {
      const { id, ...fields } = item.payload;
      await insertOnce("expenses", id, { ...fields, title: fields.notes ?? fields.category, created_by: item.actor_id });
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
      const key = keyOf(item);
      try {
        const result = rpcBody(await firstKnown([
          ["pos3_create_purchase", { p_idempotency_key: key, p_supplier_id: p.supplier_id, p_supplier_name: p.supplier_name ?? null, p_paid_amount: p.paid_amount, p_payment_method: p.payment_method, p_items: p.items, p_created_at: p.created_at }, true],
          ["pos3_create_purchase", { p_payload: { ...p, idempotency_key: key, id: item.id } }, true],
          ["complete_purchase", { p_supplier_id: p.supplier_id, p_paid_amount: p.paid_amount, p_payment_method: p.payment_method, p_items: p.items }, false],
        ]));
        return synced(result, mapping(item.id, result.purchase_id));
      } catch (error) {
        if (!(error instanceof Stop) || error.outcome.status === "retry") {
          throw error;
        }
        const totals = p.items.reduce((sum, line) => sum + fixed(line.qty) * 0 + fixed(line.unit_cost) * 0 + lineTotal(fixed(line.unit_cost), fixed(line.qty)), 0);
        await insertOnce("purchases", item.id, {
          invoice_number: item.id.slice(0, 8),
          supplier_name: p.supplier_name ?? "",
          supplier_id: p.supplier_id,
          items: p.items,
          subtotal: decimal(totals),
          total: decimal(totals),
          created_at: p.created_at,
        });
        const restored = new Set<string>();
        for (const line of p.items) {
          if (restored.has(line.product_id)) {
            continue;
          }
          restored.add(line.product_id);
          const qty = p.items.filter((entry) => entry.product_id === line.product_id).reduce((sum, entry) => sum + fixed(entry.qty), 0);
          const lastCost = p.items.filter((entry) => entry.product_id === line.product_id).at(-1)?.unit_cost;
          await bumpStockOnce(line.product_id, decimal(qty), lastCost);
        }
        return synced({ purchase_id: item.id });
      }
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
