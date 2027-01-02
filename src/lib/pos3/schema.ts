/** Live POS 3 tables, RPCs, and the logical names the app still uses locally. */

export const POS3_STORE_NAME = "محل احمد لمواد التنظيف";

export const LIVE_TABLES = {
  products: "pos3_products",
  customers: "pos3_customers",
  sales: "pos3_sales",
  shifts: "pos3_shifts",
  expenses: "pos3_expenses",
  purchases: "pos3_purchases",
  sale_refunds: "pos3_returns",
  store_settings: "pos3_settings",
  pos_users: "pos3_users",
} as const;

export type LogicalTable = keyof typeof LIVE_TABLES;

export const POS3_REALTIME_TABLES = [
  "pos3_products",
  "pos3_customers",
  "pos3_sales",
  "pos3_returns",
  "pos3_shifts",
  "pos3_expenses",
  "pos3_purchases",
  "pos3_settings",
  "pos3_users",
] as const;

export const POS3_RPC = {
  login: ["pos3_authenticate_user", "pos3_login", "authenticate_pos_user", "verify_pos_login", "pos_login"],
  sale: ["pos3_create_sale", "create_sale_atomic", "complete_sale_instant", "sync_pos_outbox_item"],
  purchase: ["pos3_create_purchase", "complete_purchase"],
  payment: ["pos3_record_customer_payment", "record_customer_payment"],
  refund: ["pos3_create_return", "refund_sale"],
  shift: ["pos3_open_shift", "pos3_close_shift", "upsert_shift_sync"],
  settings: ["pos3_save_settings", "upsert_store_settings_sync", "upsert_store_settings", "save_store_settings"],
} as const;

const REVERSE_LIVE = Object.fromEntries(
  Object.entries(LIVE_TABLES).map(([logical, live]) => [live, logical]),
) as Record<string, LogicalTable>;

/** PostgREST relation for an internal/mirrored table name. */
export function liveTable(name: string): string {
  return (LIVE_TABLES as Record<string, string>)[name] ?? name;
}

/** Internal name for a live pos3_* relation, used by tests and Realtime routing. */
export function logicalTable(name: string): string {
  return REVERSE_LIVE[name] ?? name;
}

export function isPos3LiveTable(name: string): boolean {
  return name.startsWith("pos3_") || name in LIVE_TABLES;
}
