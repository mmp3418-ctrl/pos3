import { allocateCustomerPayment, isCollectionAmountValid } from "@/lib/customers/payment-math";
import { decimal, fixed, isDecimal, lineTotal, roundDiv } from "@/lib/offline/amounts";
import { EffectLog, type Effect } from "@/lib/offline/effects";
import type { MirroredTable, Row, Tables } from "@/lib/offline/tables";
import type { MutationName } from "@/lib/sync/domains";
import { normalizeBarcodeInput } from "@/lib/utils";
import type { UserRole } from "@/types/database";

type Fields = Record<string, unknown>;
type SaleLine = { product_id: string; qty: string | number; unit_price: string | number };
/** product_id lets the database find a line created on this device. */
type RefundLine = { sale_item_id: string; qty: string | number; product_id?: string };

export type OperationPayloads = {
  product_create: { id: string; fields: Fields; opening_stock: string };
  product_update: { id: string; fields: Fields };
  category_create: { id: string; name: string };
  category_rename: { id: string; name: string };
  category_delete: { id: string };
  stock_adjust: { product_id: string; qty: string; type: "adjustment" | "sale_return"; notes: string };
  shift_open: { id: string; user_id: string; opening_cash: string; opened_at: string };
  shift_close: { id: string; client_sync_id: string; user_id: string; opening_cash: string; closing_cash: string; closed_at: string; notes: string | null };
  sale_complete: {
    id: string;
    shift_id: string;
    customer_id: string | null;
    discount: string;
    paid_amount: string;
    payment_method: string;
    items: SaleLine[];
    store_snapshot: Fields | null;
    created_at: string;
  };
  sale_refund: { sale_id: string; items: RefundLine[]; notes: string | null };
  customer_create: { id: string; fields: Fields };
  customer_update: { id: string; fields: Fields };
  customer_payment: { customer_id: string; amount: string; payment_method: string; note: string | null };
  expense_create: { id: string; shift_id: string | null; category: string; amount: string; notes: string | null; created_at: string };
  supplier_create: { id: string; fields: Fields };
  supplier_payment: { supplier_id: string; amount: string; payment_method: string; note: string | null };
  purchase_complete: {
    supplier_id: string | null;
    supplier_name?: string | null;
    paid_amount: string;
    payment_method: string;
    items: Array<{ product_id: string; qty: string; unit_cost: string }>;
    created_at: string;
  };
};

export type OperationKind = keyof OperationPayloads;
export type Operation = { [K in OperationKind]: { kind: K; payload: OperationPayloads[K] } }[OperationKind];

export type SyncStatus = "pending" | "syncing" | "synced" | "failed" | "conflict";

export type SyncItem = Operation & {
  id: string;
  /** Deduplication keys sent to the database. Absent on items queued by earlier versions, which used `id`. */
  idempotency_key?: string;
  client_sync_id?: string;
  seq: number;
  label: string;
  actor_id: string;
  status: SyncStatus;
  attempts: number;
  /** Runs that ended in a temporary failure, and when the next automatic one is due. */
  retry_count?: number;
  next_retry_at?: string | null;
  error: string | null;
  created_at: string;
  synced_at?: string;
  /** Records this operation creates, and records it relies on. */
  creates: string[];
  refs: string[];
  effects: Effect[];
  /** A request without server-side deduplication may have been applied. */
  uncertain?: boolean;
  result?: Fields | null;
};

export type Actor = { id: string; role: UserRole };
export type PlanContext = { id: string; actor: Actor; now: string; newId: () => string };

export const OPERATION_MUTATION: Record<OperationKind, MutationName> = {
  product_create: "save_product",
  product_update: "save_product",
  category_create: "save_category",
  category_rename: "save_category",
  category_delete: "save_category",
  stock_adjust: "adjust_stock",
  shift_open: "open_shift",
  shift_close: "close_shift",
  sale_complete: "complete_sale",
  sale_refund: "refund_sale",
  customer_create: "save_customer",
  customer_update: "save_customer",
  customer_payment: "record_customer_payment",
  expense_create: "save_expense",
  supplier_create: "save_supplier",
  supplier_payment: "record_supplier_payment",
  purchase_complete: "complete_purchase",
};

export class OperationRejected extends Error {}

function reject(message: string): never {
  throw new OperationRejected(message);
}

function need(log: EffectLog, table: MirroredTable, id: unknown, message: string): Row {
  return log.get(table, id) ?? reject(message);
}

function money(value: unknown, message: string, allowZero = true): number {
  if (!isDecimal(value)) {
    reject(message);
  }
  const parsed = fixed(value);
  if (parsed < 0 || (!allowZero && parsed === 0) || !Number.isSafeInteger(parsed)) {
    reject(message);
  }
  return parsed;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function requireAdmin(actor: Actor, message: string): void {
  if (actor.role !== "admin") {
    reject(message);
  }
}

const ADMIN_PRODUCTS = "إضافة المنتجات وتعديلها متاحة للمدير فقط.";
const ADMIN_PURCHASES = "المشتريات والموردون متاحون للمدير فقط.";
const OPENING_NOTE = "رصيد افتتاحي عند إنشاء الصنف";

function moveStock(
  log: EffectLog,
  ctx: PlanContext,
  productId: string,
  delta: number,
  type: string,
  reference: { type: string; id: string | null; notes?: string | null },
  before?: number,
): void {
  const product = need(log, "products", productId, "الصنف غير موجود.");
  const start = before ?? fixed(product.stock_qty);
  if (before === undefined) {
    log.update("products", productId, {}, { stock_qty: delta });
  }
  log.insert("stock_movements", {
    id: ctx.newId(),
    product_id: productId,
    movement_type: type,
    qty: decimal(delta),
    qty_before: decimal(start),
    qty_after: decimal(start + delta),
    reference_type: reference.type,
    reference_id: reference.id,
    notes: reference.notes ?? null,
    created_by: ctx.actor.id,
    created_at: ctx.now,
  });
}

const CODE_KEYS = ["barcode", "sku"] as const;
const AMOUNT_KEYS = new Set(["cost_price", "sale_price", "wholesale_price", "min_stock_alert"]);

/**
 * Product fields as they are stored. An update keeps only what differs from
 * `current`, so it cannot undo changes another device made to other fields.
 */
export function normalizeProductFields(fields: Fields, current?: Row): Fields {
  const next: Fields = { ...fields };
  if (typeof next.name === "string") {
    next.name = next.name.trim();
  }
  for (const key of CODE_KEYS) {
    if (next[key] !== undefined) {
      next[key] = normalizeBarcodeInput(text(next[key])) || null;
    }
  }
  if ("category_id" in next) {
    next.category_id = next.category_id || null;
  }
  if (!current) {
    return next;
  }
  const unchanged = (key: string, value: unknown) => {
    if (value === undefined) {
      return true;
    }
    if (!(key in current)) {
      return false;
    }
    if (AMOUNT_KEYS.has(key)) {
      return isDecimal(value) && fixed(value) === fixed(current[key]);
    }
    if ((CODE_KEYS as readonly string[]).includes(key)) {
      return (normalizeBarcodeInput(text(current[key])) || null) === value;
    }
    const plain = (v: unknown) => (typeof v === "string" ? v.trim() || null : (v ?? null));
    return plain(value) === plain(current[key]);
  };
  return Object.fromEntries(Object.entries(next).filter(([key, value]) => !unchanged(key, value)));
}

function checkProduct(log: EffectLog, id: string, fields: Fields): void {
  if ("name" in fields && !text(fields.name)) {
    reject("أدخل اسم المنتج.");
  }
  for (const key of ["cost_price", "sale_price", "wholesale_price", "min_stock_alert"]) {
    if (fields[key] !== undefined) {
      money(fields[key], "أدخل أسعارًا وكميات صحيحة.");
    }
  }
  const taken = (key: "barcode" | "sku") => {
    const code = normalizeBarcodeInput(text(fields[key]));
    return code !== "" && log.all("products").some((row) => row.id !== id && normalizeBarcodeInput(text(row[key])) === code);
  };
  if (taken("barcode")) {
    reject("هذا الباركود مستخدم لصنف آخر.");
  }
  if (taken("sku")) {
    reject("رمز الصنف (SKU) مستخدم لصنف آخر.");
  }
  if (fields.category_id) {
    need(log, "categories", fields.category_id, "التصنيف غير موجود.");
  }
}

function checkCategory(log: EffectLog, id: string, name: string): void {
  if (!text(name)) {
    reject("أدخل اسم التصنيف.");
  }
  if (log.all("categories").some((row) => row.id !== id && text(row.name) === text(name))) {
    reject("اسم التصنيف مستخدم بالفعل.");
  }
}

const shiftSales = (log: EffectLog, shift: Row) =>
  log.all("sales").filter((sale) => sale.shift_id === shift.id && !["void", "draft"].includes(String(sale.status)));

export function expectedCash(log: EffectLog, shift: Row): number {
  const sales = shiftSales(log, shift)
    .filter((sale) => sale.payment_method === "cash" || sale.payment_method === "mixed")
    .reduce((sum, sale) => sum + fixed(sale.paid_amount), 0);
  const expenses = log
    .all("expenses")
    .filter((expense) => expense.shift_id === shift.id)
    .reduce((sum, expense) => sum + fixed(expense.amount), 0);
  return fixed(shift.opening_cash) + sales - expenses;
}

const shortId = (id: string) => id.slice(0, 8);
export const localInvoiceNumber = (id: string) => `محلي-${shortId(id)}`;

function planSale(log: EffectLog, ctx: PlanContext, p: OperationPayloads["sale_complete"]): void {
  const shift = need(log, "shifts", p.shift_id, "الوردية غير موجودة.");
  if (shift.status !== "open") {
    reject("لا يمكن البيع على وردية مغلقة.");
  }
  if (ctx.actor.role !== "admin" && shift.cashier_id !== ctx.actor.id) {
    reject("لا يمكن البيع على وردية مستخدم آخر.");
  }
  if (!["cash", "card", "transfer", "mixed"].includes(p.payment_method)) {
    reject("طريقة الدفع هذه غير متاحة.");
  }
  if (p.items.length === 0) {
    reject("أضف صنفًا واحدًا على الأقل.");
  }
  if (p.customer_id) {
    need(log, "customers", p.customer_id, "العميل غير موجود.");
  }

  const lines = new Map<string, { qty: number; price: number }>();
  for (const item of p.items) {
    const qty = money(item.qty, "كمية الصنف يجب أن تكون أكبر من صفر.", false);
    const price = money(item.unit_price, "سعر البيع غير صالح.");
    lines.set(item.product_id, { qty: (lines.get(item.product_id)?.qty ?? 0) + qty, price });
  }

  let subtotal = 0;
  for (const [productId, line] of lines) {
    const product = need(log, "products", productId, "الصنف غير موجود.");
    if (product.is_active === false) {
      reject(`لا يمكن بيع صنف غير نشط: ${product.name}`);
    }
    if (ctx.actor.role !== "admin" && fixed(product.sale_price) !== line.price) {
      reject(`تغيّر سعر الصنف: ${product.name}. أعد إضافته إلى السلة.`);
    }
    const total = lineTotal(line.price, line.qty);
    subtotal += total;
    log.insert("sale_items", {
      id: ctx.newId(),
      client_sync_id: `${ctx.id}:${productId}`,
      sale_id: p.id,
      product_id: productId,
      qty: decimal(line.qty),
      unit_price: decimal(line.price),
      unit_cost: decimal(fixed(product.cost_price)),
      line_total: decimal(total),
      created_at: p.created_at,
    });
    moveStock(log, ctx, productId, -line.qty, "sale", { type: "sale", id: p.id });
  }

  const discount = money(p.discount, "قيمة الخصم غير صالحة.");
  if (discount > subtotal) {
    reject("الخصم لا يمكن أن يتجاوز المجموع الفرعي.");
  }
  const total = subtotal - discount;
  if (money(p.paid_amount, "المبلغ المدفوع غير صالح.") !== total) {
    reject("المبلغ المحتسب لا يطابق إجمالي السلة.");
  }
  log.insert("sales", {
    id: p.id,
    idempotency_key: ctx.id,
    client_sync_id: ctx.id,
    invoice_number: localInvoiceNumber(p.id),
    customer_id: p.customer_id,
    shift_id: p.shift_id,
    cashier_id: ctx.actor.id,
    created_by: ctx.actor.id,
    subtotal: decimal(subtotal),
    discount: decimal(discount),
    total: decimal(total),
    paid_amount: decimal(total),
    remaining_amount: decimal(0),
    payment_method: p.payment_method,
    status: "paid",
    store_snapshot: p.store_snapshot,
    created_at: p.created_at,
  });
}

function planRefund(log: EffectLog, ctx: PlanContext, p: OperationPayloads["sale_refund"]): string {
  const sale = need(log, "sales", p.sale_id, "الفاتورة غير موجودة.");
  if (ctx.actor.role !== "admin" && sale.cashier_id !== ctx.actor.id) {
    reject("لا يمكن إرجاع فاتورة مستخدم آخر.");
  }
  if (["void", "refunded", "draft"].includes(String(sale.status))) {
    reject("لا يمكن إرجاع هذه الفاتورة في حالتها الحالية.");
  }
  if (p.items.length === 0) {
    reject("حدد كمية مرتجع لصنف واحد على الأقل.");
  }

  const items = log.all("sale_items").filter((item) => item.sale_id === sale.id);
  const prior = log.all("sale_refunds").filter((refund) => refund.sale_id === sale.id);
  const priorIds = new Set(prior.map((refund) => refund.id));
  const returned = new Map<string, number>();
  for (const line of log.all("sale_refund_items")) {
    if (priorIds.has(String(line.refund_id))) {
      const key = String(line.sale_item_id);
      returned.set(key, (returned.get(key) ?? 0) + fixed(line.qty));
    }
  }

  const requested = new Map<string, number>();
  for (const line of p.items) {
    const qty = money(line.qty, "كمية المرتجع يجب أن تكون أكبر من صفر.", false);
    requested.set(line.sale_item_id, (requested.get(line.sale_item_id) ?? 0) + qty);
  }

  let subtotal = 0;
  for (const [itemId, qty] of requested) {
    const item = items.find((row) => row.id === itemId) ?? reject("بند الفاتورة غير موجود.");
    const done = returned.get(itemId) ?? 0;
    if (qty > fixed(item.qty) - done) {
      reject("كمية المرتجع تتجاوز الكمية المتبقية القابلة للإرجاع.");
    }
    returned.set(itemId, done + qty);
    const total = lineTotal(fixed(item.unit_price), qty);
    subtotal += total;
    log.insert("sale_refund_items", {
      id: ctx.newId(),
      refund_id: ctx.id,
      sale_item_id: itemId,
      product_id: item.product_id,
      qty: decimal(qty),
      unit_price: decimal(fixed(item.unit_price)),
      line_total: decimal(total),
      created_at: ctx.now,
    });
    if (log.get("products", item.product_id)) {
      moveStock(log, ctx, String(item.product_id), qty, "sale_return", {
        type: "sale_refund",
        id: ctx.id,
        notes: `مرتجع فاتورة ${sale.invoice_number}`,
      });
    }
  }

  const sum = (key: string) => prior.reduce((acc, refund) => acc + fixed(refund[key]), 0);
  const saleSubtotal = fixed(sale.subtotal);
  let discount = saleSubtotal > 0 ? Math.min(subtotal, roundDiv(fixed(sale.discount) * subtotal, saleSubtotal)) : 0;
  let total = subtotal - discount;
  const left = fixed(sale.total) - sum("total");
  const full = items.every((item) => (returned.get(item.id) ?? 0) >= fixed(item.qty));
  if (full || total > left) {
    total = Math.min(left, subtotal);
    discount = subtotal - total;
  }
  if (total < 0) {
    reject("قيمة المرتجع غير صالحة.");
  }
  const debt = Math.min(total, Math.max(0, fixed(sale.remaining_amount) - sum("debt_reduction")));
  const cash = total - debt;
  if (cash > fixed(sale.paid_amount) - sum("cash_refund")) {
    reject("قيمة المرتجع النقدي تتجاوز المبلغ المدفوع المتبقي.");
  }

  log.insert("sale_refunds", {
    id: ctx.id,
    sale_id: sale.id,
    refund_number: `محلي-${shortId(ctx.id)}`,
    subtotal: decimal(subtotal),
    discount: decimal(discount),
    total: decimal(total),
    cash_refund: decimal(cash),
    debt_reduction: decimal(debt),
    notes: p.notes,
    created_by: ctx.actor.id,
    created_at: ctx.now,
  });
  if (debt > 0 && log.get("customers", sale.customer_id)) {
    log.update("customers", String(sale.customer_id), {}, { balance: -debt });
  }
  log.update("sales", sale.id, { status: full ? "refunded" : "partial_refund" });
  return String(sale.invoice_number);
}

function planPayment(log: EffectLog, ctx: PlanContext, p: OperationPayloads["customer_payment"]): string {
  const customer = need(log, "customers", p.customer_id, "العميل غير موجود.");
  if (customer.is_active === false) {
    reject("لا يمكن التحصيل من عميل غير نشط.");
  }
  if (!["cash", "card", "transfer"].includes(p.payment_method)) {
    reject("طريقة التحصيل غير صالحة.");
  }
  const amount = money(p.amount, "مبلغ التحصيل يجب أن يكون أكبر من صفر.", false);
  if (!isCollectionAmountValid(amount, fixed(customer.balance))) {
    reject("مبلغ التحصيل يتجاوز رصيد العميل الحالي.");
  }
  log.insert("payments", {
    id: ctx.id,
    sale_id: null,
    customer_id: customer.id,
    amount: decimal(amount),
    payment_method: p.payment_method,
    direction: "in",
    created_by: ctx.actor.id,
    notes: p.note,
    created_at: ctx.now,
  });
  log.update("customers", customer.id, {}, { balance: -amount });

  const open = log
    .all("sales")
    .filter((sale) => sale.customer_id === customer.id && fixed(sale.remaining_amount) > 0)
    .filter((sale) => !["void", "draft", "refunded"].includes(String(sale.status)))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.id.localeCompare(b.id));
  const applied = allocateCustomerPayment(open.map((sale) => fixed(sale.remaining_amount)), amount);
  open.forEach((sale, index) => {
    if (applied[index] > 0) {
      const settled = applied[index] === fixed(sale.remaining_amount);
      log.update(
        "sales",
        sale.id,
        { status: settled ? "paid" : "partially_paid" },
        { paid_amount: applied[index], remaining_amount: -applied[index] },
      );
    }
  });
  return String(customer.name);
}

function planPurchase(log: EffectLog, ctx: PlanContext, p: OperationPayloads["purchase_complete"]): void {
  if (p.items.length === 0) {
    reject("أضف صنفًا واحدًا على الأقل.");
  }
  if (!["cash", "card", "transfer", "credit", "mixed"].includes(p.payment_method)) {
    reject("طريقة دفع الشراء غير صالحة.");
  }
  if (p.supplier_id && need(log, "suppliers", p.supplier_id, "المورد غير موجود أو غير نشط.").is_active === false) {
    reject("المورد غير موجود أو غير نشط.");
  }
  let total = 0;
  for (const item of p.items) {
    const qty = money(item.qty, "كمية الشراء غير صالحة.", false);
    const cost = money(item.unit_cost, "تكلفة الشراء غير صالحة.");
    total += lineTotal(cost, qty);
    moveStock(log, ctx, item.product_id, qty, "purchase", { type: "purchase", id: ctx.id, notes: "توريد مشتريات" });
    log.update("products", item.product_id, { cost_price: decimal(cost) });
  }
  const paid = money(p.paid_amount, "المبلغ المدفوع غير صالح.");
  if (paid > total) {
    reject("المبلغ المدفوع لا يمكن أن يتجاوز إجمالي الشراء.");
  }
  if (paid < total && !p.supplier_id && !text(p.supplier_name)) {
    reject("الشراء الآجل يتطلب تحديد مورد.");
  }
  log.insert("purchases", {
    id: ctx.id,
    client_sync_id: ctx.id,
    invoice_number: localInvoiceNumber(ctx.id),
    supplier_id: p.supplier_id,
    supplier_name: text(p.supplier_name) || null,
    created_by: ctx.actor.id,
    subtotal: decimal(total),
    total: decimal(total),
    paid_amount: decimal(paid),
    remaining_amount: decimal(total - paid),
    payment_method: p.payment_method,
    status: paid === total ? "paid" : paid === 0 ? "issued" : "partially_paid",
    created_at: p.created_at,
  });
  if (p.supplier_id && paid < total) {
    log.update("suppliers", p.supplier_id, {}, { balance: total - paid });
  }
}

function planSupplierPayment(log: EffectLog, ctx: PlanContext, p: OperationPayloads["supplier_payment"]): string {
  const supplier = need(log, "suppliers", p.supplier_id, "المورد غير موجود.");
  if (!["cash", "card", "transfer"].includes(p.payment_method)) {
    reject("طريقة السداد غير صالحة.");
  }
  const amount = money(p.amount, "مبلغ السداد يجب أن يكون أكبر من صفر.", false);
  if (amount > fixed(supplier.balance)) {
    reject("مبلغ السداد يتجاوز رصيد المورد الحالي.");
  }
  log.insert("payments", {
    id: ctx.id,
    sale_id: null,
    customer_id: null,
    supplier_id: supplier.id,
    amount: decimal(amount),
    payment_method: p.payment_method,
    direction: "out",
    created_by: ctx.actor.id,
    notes: p.note,
    created_at: ctx.now,
  });
  log.update("suppliers", supplier.id, {}, { balance: -amount });
  const open = log
    .all("purchases")
    .filter((row) => row.supplier_id === supplier.id && fixed(row.remaining_amount) > 0)
    .filter((row) => !["void", "draft", "refunded"].includes(String(row.status)))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.id.localeCompare(b.id));
  const applied = allocateCustomerPayment(open.map((row) => fixed(row.remaining_amount)), amount);
  open.forEach((row, index) => {
    if (applied[index] > 0) {
      log.update(
        "purchases",
        row.id,
        { status: applied[index] === fixed(row.remaining_amount) ? "paid" : "partially_paid" },
        { paid_amount: applied[index], remaining_amount: -applied[index] },
      );
    }
  });
  return String(supplier.name);
}

export type Plan = { label: string; effects: Effect[]; creates: string[]; refs: string[] };

/** Validates an operation against local data and applies it to `tables`. */
export function planOperation(tables: Tables, operation: Operation, ctx: PlanContext): Plan {
  const log = new EffectLog(tables);
  const { actor, now } = ctx;
  let label = "";
  const refs: Array<unknown> = [];

  switch (operation.kind) {
    case "product_create": {
      const p = operation.payload;
      requireAdmin(actor, ADMIN_PRODUCTS);
      checkProduct(log, p.id, { name: "", ...p.fields });
      const stock = money(p.opening_stock, "أدخل كمية صحيحة لا تقل عن صفر.");
      log.insert("products", {
        category_id: null,
        barcode: null,
        sku: null,
        cost_price: decimal(0),
        wholesale_price: decimal(0),
        min_stock_alert: decimal(0),
        is_active: true,
        allow_backorder: false,
        ...normalizeProductFields(p.fields),
        id: p.id,
        client_sync_id: p.id,
        stock_qty: decimal(stock),
        created_at: now,
      });
      if (stock > 0) {
        moveStock(log, ctx, p.id, stock, "adjustment", { type: "opening", id: p.id, notes: OPENING_NOTE }, 0);
      }
      refs.push(p.fields.category_id);
      label = `إضافة منتج: ${text(p.fields.name)}`;
      break;
    }
    case "product_update": {
      const p = operation.payload;
      requireAdmin(actor, ADMIN_PRODUCTS);
      const product = need(log, "products", p.id, "الصنف غير موجود.");
      checkProduct(log, p.id, p.fields);
      log.update("products", p.id, normalizeProductFields(p.fields));
      refs.push(p.id, p.fields.category_id);
      label = `تعديل منتج: ${text(p.fields.name) || text(product.name)}`;
      break;
    }
    case "category_create": {
      const p = operation.payload;
      requireAdmin(actor, ADMIN_PRODUCTS);
      checkCategory(log, p.id, p.name);
      log.insert("categories", { id: p.id, name: p.name, is_active: true, created_at: now });
      label = `إضافة تصنيف: ${p.name}`;
      break;
    }
    case "category_rename": {
      const p = operation.payload;
      requireAdmin(actor, ADMIN_PRODUCTS);
      need(log, "categories", p.id, "التصنيف غير موجود.");
      checkCategory(log, p.id, p.name);
      log.update("categories", p.id, { name: p.name });
      refs.push(p.id);
      label = `تعديل تصنيف: ${p.name}`;
      break;
    }
    case "category_delete": {
      const p = operation.payload;
      requireAdmin(actor, ADMIN_PRODUCTS);
      const category = need(log, "categories", p.id, "التصنيف غير موجود.");
      for (const product of log.all("products").filter((row) => row.category_id === p.id)) {
        log.update("products", product.id, { category_id: null });
      }
      log.remove("categories", category);
      refs.push(p.id);
      label = `حذف تصنيف: ${text(category.name)}`;
      break;
    }
    case "stock_adjust": {
      const p = operation.payload;
      requireAdmin(actor, "تعديل المخزون متاح للمدير فقط.");
      const product = need(log, "products", p.product_id, "الصنف غير موجود.");
      const delta = isDecimal(p.qty) ? fixed(p.qty) : 0;
      if (delta === 0) {
        reject("كمية التعديل يجب ألا تساوي صفرًا.");
      }
      if (!["adjustment", "sale_return"].includes(p.type) || (p.type === "sale_return" && delta < 0)) {
        reject("نوع حركة المخزون غير صالح.");
      }
      if (!text(p.notes)) {
        reject("ملاحظة حركة المخزون مطلوبة.");
      }
      if (fixed(product.stock_qty) + delta < 0) {
        reject(`المخزون غير كافٍ للصنف: ${product.name}`);
      }
      moveStock(log, ctx, p.product_id, delta, p.type, { type: "stock_adjustment", id: null, notes: p.notes });
      refs.push(p.product_id);
      label = `تسوية مخزون: ${text(product.name)}`;
      break;
    }
    case "shift_open": {
      const p = operation.payload;
      money(p.opening_cash, "أدخل رصيد افتتاح صالحًا.");
      if (log.all("shifts").some((row) => row.cashier_id === p.user_id && row.status === "open")) {
        reject("توجد وردية مفتوحة بالفعل.");
      }
      log.insert("shifts", {
        id: p.id,
        client_sync_id: p.id,
        cashier_id: p.user_id,
        user_id: p.user_id,
        opened_by: p.user_id,
        status: "open",
        opening_cash: p.opening_cash,
        closing_cash: null,
        expected_cash: null,
        opened_at: p.opened_at,
        closed_at: null,
        notes: null,
      });
      label = "فتح وردية";
      break;
    }
    case "shift_close": {
      const p = operation.payload;
      const shift = need(log, "shifts", p.id, "الوردية غير موجودة.");
      if (shift.status !== "open") {
        reject("الوردية مغلقة بالفعل.");
      }
      if (actor.role !== "admin" && shift.cashier_id !== actor.id) {
        reject("لا يمكن إغلاق وردية مستخدم آخر.");
      }
      const closing = money(p.closing_cash, "أدخل نقد الإغلاق الفعلي.");
      const expected = expectedCash(log, shift);
      log.update("shifts", p.id, {
        status: "closed",
        closing_cash: decimal(closing),
        expected_cash: decimal(expected),
        difference: decimal(closing - expected),
        sales_total: decimal(shiftSales(log, shift).reduce((sum, sale) => sum + fixed(sale.total), 0)),
        closed_at: p.closed_at,
        notes: p.notes,
      });
      refs.push(p.id);
      label = "إغلاق وردية";
      break;
    }
    case "sale_complete": {
      const p = operation.payload;
      planSale(log, ctx, p);
      refs.push(p.shift_id, p.customer_id, ...p.items.map((item) => item.product_id));
      label = `فاتورة بيع ${localInvoiceNumber(p.id)}`;
      break;
    }
    case "sale_refund": {
      const p = operation.payload;
      label = `مرتجع فاتورة ${planRefund(log, ctx, p)}`;
      refs.push(p.sale_id);
      break;
    }
    case "customer_create": {
      const p = operation.payload;
      if (!text(p.fields.name)) {
        reject("أدخل اسم العميل.");
      }
      log.insert("customers", {
        phone: null,
        address: null,
        notes: null,
        is_active: true,
        ...p.fields,
        id: p.id,
        client_sync_id: p.id,
        balance: decimal(0),
        created_at: now,
      });
      label = `إضافة عميل: ${text(p.fields.name)}`;
      break;
    }
    case "customer_update": {
      const p = operation.payload;
      const customer = need(log, "customers", p.id, "العميل غير موجود.");
      if ("name" in p.fields && !text(p.fields.name)) {
        reject("أدخل اسم العميل.");
      }
      log.update("customers", p.id, p.fields);
      refs.push(p.id);
      label = `تعديل عميل: ${text(p.fields.name) || text(customer.name)}`;
      break;
    }
    case "customer_payment": {
      const p = operation.payload;
      label = `تحصيل دين: ${planPayment(log, ctx, p)}`;
      refs.push(p.customer_id);
      break;
    }
    case "expense_create": {
      const p = operation.payload;
      if (!text(p.category)) {
        reject("أدخل تصنيف المصروف.");
      }
      money(p.amount, "أدخل مبلغ مصروف أكبر من صفر.", false);
      if (p.shift_id) {
        const shift = need(log, "shifts", p.shift_id, "الوردية غير موجودة.");
        if (actor.role !== "admin" && (shift.status !== "open" || shift.cashier_id !== actor.id)) {
          reject("لا يمكن تسجيل مصروف على هذه الوردية.");
        }
      }
      log.insert("expenses", { ...p, client_sync_id: p.id, created_by: actor.id });
      refs.push(p.shift_id);
      label = `مصروف: ${p.category}`;
      break;
    }
    case "supplier_create": {
      const p = operation.payload;
      requireAdmin(actor, ADMIN_PURCHASES);
      if (!text(p.fields.name)) {
        reject("أدخل اسم المورد.");
      }
      log.insert("suppliers", {
        phone: null,
        address: null,
        notes: null,
        is_active: true,
        ...p.fields,
        id: p.id,
        client_sync_id: p.id,
        balance: decimal(0),
        created_at: now,
      });
      label = `إضافة مورد: ${text(p.fields.name)}`;
      break;
    }
    case "supplier_payment": {
      requireAdmin(actor, ADMIN_PURCHASES);
      label = `سداد مورد: ${planSupplierPayment(log, ctx, operation.payload)}`;
      refs.push(operation.payload.supplier_id);
      break;
    }
    case "purchase_complete": {
      const p = operation.payload;
      requireAdmin(actor, ADMIN_PURCHASES);
      planPurchase(log, ctx, p);
      refs.push(p.supplier_id, ...p.items.map((item) => item.product_id));
      label = `فاتورة شراء ${localInvoiceNumber(ctx.id)}`;
      break;
    }
  }

  return {
    label,
    effects: log.effects,
    creates: log.effects.flatMap((effect) => (effect.insert ? [effect.id] : [])),
    refs: [...new Set(refs.filter((ref): ref is string => typeof ref === "string" && ref !== ""))],
  };
}
