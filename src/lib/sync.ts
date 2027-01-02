import { fetchProducts } from "@/lib/catalog";
import { fetchExpenses, mapExpense, sendExpenseDelete, sendExpenseUpsert, type ExpensePayload } from "@/lib/expenses";
import { readJson, readList, writeJson } from "@/lib/json-store";
import type { CafeProduct, SalePayload } from "@/lib/pos/types";
import { sendProductDelete, sendProductUpsert } from "@/lib/products";
import { fetchPurchases, mapPurchase, sendPurchase, type PurchasePayload } from "@/lib/purchases";
import { fetchReturns, mapReturn, sendReturn, type ReturnPayload } from "@/lib/returns";
import { fetchSales, mapSale, sendSale } from "@/lib/sales";
import { fetchSettings, mapSettings, sendSettings, type CafeSettings } from "@/lib/settings";
import type { OutboxItem } from "@/lib/sync-logic";
import {
  deviceId,
  flushOutbox,
  importOutboxItems,
  MIGRATED_KEY,
  registerSyncHandler,
  startSyncEngine,
} from "@/lib/syncEngine";
import { fetchUsers, sendUser, type CafeUser } from "@/lib/users";

registerSyncHandler("sale", (payload, item) => sendSale(payload as SalePayload, item));
registerSyncHandler("return", (payload, item) => sendReturn(payload as ReturnPayload, item));
registerSyncHandler("purchase", (payload, item) => sendPurchase(payload as PurchasePayload, item));
registerSyncHandler("product_upsert", (payload, item) => sendProductUpsert(payload as CafeProduct, item));
registerSyncHandler("product_delete", (payload, item) => {
  const id = String((payload as { id?: string }).id ?? "");
  return sendProductDelete(id, item);
});
registerSyncHandler("expense_upsert", (payload, item) => sendExpenseUpsert(payload as ExpensePayload, item));
registerSyncHandler("expense_delete", (payload, item) => {
  const id = String((payload as { id?: string }).id ?? "");
  return sendExpenseDelete(id, item);
});
registerSyncHandler("settings", (payload, item) => sendSettings(payload as CafeSettings, item));
registerSyncHandler("user_upsert", (payload, item) => sendUser(payload as { user: CafeUser; password?: string }, item));

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function item(type: OutboxItem["type"], payload: unknown, op_key: string, entity_id: string): OutboxItem {
  return {
    op_key,
    device_id: deviceId(),
    type,
    entity_id,
    payload,
    created_at: new Date().toISOString(),
    attempts: 0,
    last_error: null,
    next_retry_at: 0,
  };
}

function migrateLegacyOutbox(): void {
  if (readJson(MIGRATED_KEY, false)) {
    return;
  }
  const migrated: OutboxItem[] = [];
  for (const row of readList("cafe7070.sales-outbox")) {
    const data = asRecord(row);
    const sale = mapSale(data?.payload ?? row);
    if (sale) {
      migrated.push(item("sale", sale, sale.idempotency_key, sale.idempotency_key));
    }
  }
  for (const row of readList("cafe7070.returns-outbox")) {
    const ret = mapReturn(row);
    if (ret) {
      migrated.push(item("return", ret, ret.idempotency_key, ret.idempotency_key));
    }
  }
  for (const row of readList("cafe7070.purchases-outbox")) {
    const purchase = mapPurchase(row);
    if (purchase) {
      migrated.push(item("purchase", purchase, purchase.idempotency_key, purchase.idempotency_key));
    }
  }
  for (const row of readList("cafe7070.products-outbox")) {
    const data = asRecord(row);
    if (data?.type === "delete") {
      const id = String(data.id ?? "");
      if (id) {
        migrated.push(item("product_delete", { id }, crypto.randomUUID(), id));
      }
    } else if (data?.type === "upsert" && data.product) {
      const product = data.product as CafeProduct;
      if (product.id) {
        migrated.push(item("product_upsert", product, crypto.randomUUID(), product.id));
      }
    }
  }
  for (const row of readList("cafe7070.expenses-outbox")) {
    const data = asRecord(row);
    if (data?.type === "delete") {
      const id = String(data.id ?? "");
      if (id) {
        migrated.push(item("expense_delete", { id }, crypto.randomUUID(), id));
      }
    } else if (data?.type === "upsert") {
      const expense = mapExpense(data.payload);
      if (expense) {
        migrated.push(item("expense_upsert", expense, expense.idempotency_key, expense.id));
      }
    }
  }
  importOutboxItems(migrated);
  writeJson("cafe7070.sales-outbox", []);
  writeJson("cafe7070.returns-outbox", []);
  writeJson("cafe7070.purchases-outbox", []);
  writeJson("cafe7070.products-outbox", []);
  writeJson("cafe7070.expenses-outbox", []);
  writeJson(MIGRATED_KEY, true);
}

async function hydrateTables(): Promise<void> {
  await Promise.all([
    fetchSettings(),
    fetchUsers(),
    fetchProducts(),
    fetchSales(),
    fetchReturns(),
    fetchPurchases(),
    fetchExpenses(),
  ]);
}

export async function syncNow(): Promise<void> {
  await flushOutbox();
  await hydrateTables();
}

export async function startCafeSync(): Promise<() => void> {
  migrateLegacyOutbox();
  return startSyncEngine({
    hydrate: hydrateTables,
    onTableChange: (table) => {
      if (table === "cafe_settings") {
        void fetchSettings();
      } else if (table === "cafe_users") {
        void fetchUsers();
      } else if (table === "cafe_products") {
        void fetchProducts();
      } else if (table === "cafe_sales") {
        void fetchSales();
      } else if (table === "cafe_returns") {
        void fetchReturns();
      } else if (table === "cafe_purchases") {
        void fetchPurchases();
      } else if (table === "cafe_expenses") {
        void fetchExpenses();
      }
    },
  });
}
