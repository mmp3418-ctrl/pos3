import type { InvoiceIdentitySnapshot } from "@/lib/pos/types";
import { effectiveTaxRate } from "@/lib/settings/options";

export type StoreSnapshot = Readonly<InvoiceIdentitySnapshot>;

export type SnapshotSource = {
  store_name: string;
  logo_url: string | null;
  phone: string | null;
  address: string | null;
  business_activity?: string | null;
  receipt_header?: string | null;
  invoice_header?: string | null;
  invoice_footer?: string | null;
  receipt_footer?: string | null;
  tax_enabled?: boolean;
  tax_rate?: number;
};

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function captureStoreSnapshot(source: SnapshotSource): StoreSnapshot {
  const receiptFooter = text(source.receipt_footer);
  return Object.freeze({
    store_name: source.store_name,
    logo_url: text(source.logo_url),
    activity: text(source.business_activity),
    phone: text(source.phone),
    address: text(source.address),
    receipt_header: text(source.receipt_header),
    invoice_header: text(source.invoice_header),
    receipt_footer: receiptFooter,
    invoice_footer: text(source.invoice_footer) ?? receiptFooter,
    tax_rate: effectiveTaxRate({ tax_enabled: source.tax_enabled, tax_rate: source.tax_rate ?? 0 }),
  });
}

/** Reads a stored snapshot. Fields missing from older snapshots stay undefined. */
export function parseStoreSnapshot(value: unknown): StoreSnapshot | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const row = value as Record<string, unknown>;
  const storeName = text(row.store_name) ?? text(row.name);
  if (!storeName) {
    return null;
  }

  const snapshot: InvoiceIdentitySnapshot = {
    store_name: storeName,
    logo_url: text(row.logo_url),
    phone: text(row.phone),
    address: text(row.address),
    invoice_footer: text(row.invoice_footer),
  };

  const aliasActivity = text(row.business_activity) ?? text(row.business_category);
  if (aliasActivity) {
    snapshot.activity = aliasActivity;
  }
  for (const key of ["activity", "receipt_header", "invoice_header", "receipt_footer"] as const) {
    if (key in row) {
      snapshot[key] = text(row[key]);
    }
  }
  if ("tax_rate" in row) {
    const rate = Number(row.tax_rate);
    snapshot.tax_rate = Number.isFinite(rate) && rate > 0 ? Math.min(rate, 1) : 0;
  }

  return Object.freeze(snapshot);
}
