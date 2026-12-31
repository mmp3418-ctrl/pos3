import { instanceKey } from "@/lib/instance";
import type { SyncItem } from "@/lib/offline/operations";

export const OUTBOX_STATUSES = ["pending", "syncing", "failed", "synced"] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

export type OutboxRecord = {
  id: string;
  instance_id: string;
  entity: string;
  op: string;
  payload: Record<string, unknown>;
  idempotency_key: string;
  status: OutboxStatus;
  attempts: number;
  last_error: string | null;
  created_at: string;
};

const ENTITY_BY_KIND: Record<string, string> = {
  product_create: "products",
  product_update: "products",
  category_create: "categories",
  category_rename: "categories",
  category_delete: "categories",
  stock_adjust: "products",
  shift_open: "shifts",
  shift_close: "shifts",
  sale_complete: "sales",
  sale_refund: "sales",
  customer_create: "customers",
  customer_update: "customers",
  customer_payment: "customers",
  expense_create: "expenses",
  supplier_create: "suppliers",
  supplier_payment: "suppliers",
  purchase_complete: "purchases",
};

function outboxStatus(status: SyncItem["status"]): OutboxStatus {
  return status === "conflict" ? "failed" : status;
}

/** Maps a queued operation onto the instance-scoped outbox contract. */
export function toOutboxRecord(item: SyncItem, instanceId: string = instanceKey): OutboxRecord {
  return {
    id: item.id,
    instance_id: instanceId,
    entity: ENTITY_BY_KIND[item.kind] ?? item.kind,
    op: item.kind,
    payload: { ...item.payload },
    idempotency_key: item.idempotency_key || item.id,
    status: outboxStatus(item.status),
    attempts: item.attempts,
    last_error: item.error,
    created_at: item.created_at,
  };
}

export function extraOutboxRecord(input: {
  id: string;
  entity: string;
  op: string;
  payload: Record<string, unknown>;
  idempotency_key: string;
  status?: OutboxStatus;
  attempts?: number;
  last_error?: string | null;
  created_at?: string;
}): OutboxRecord {
  return {
    id: input.id,
    instance_id: instanceKey,
    entity: input.entity,
    op: input.op,
    payload: input.payload,
    idempotency_key: input.idempotency_key,
    status: input.status ?? "pending",
    attempts: input.attempts ?? 0,
    last_error: input.last_error ?? null,
    created_at: input.created_at ?? new Date().toISOString(),
  };
}

export function redactOutboxPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const next = { ...payload };
  for (const key of ["password", "p_password", "newPassword", "p_new_password"]) {
    if (key in next) {
      next[key] = "[redacted]";
    }
  }
  return next;
}
