import type { DocumentStatus, PaymentMethod } from "@/types/database";

export type CollectionPaymentMethod = Extract<
  PaymentMethod,
  "cash" | "card" | "transfer"
>;

export type CustomersStore = {
  store_name: string;
  currency_code: string;
  locale: string;
  timezone: string;
};

export type CustomerRow = {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  balance_minor: number;
  is_active: boolean;
  created_at: string;
};

export type CustomerSaleRow = {
  id: string;
  invoice_number: string;
  total_minor: number;
  paid_minor: number;
  remaining_minor: number;
  payment_method: PaymentMethod;
  status: DocumentStatus;
  created_at: string;
};

export type CustomerPaymentRow = {
  id: string;
  amount_minor: number;
  payment_method: PaymentMethod;
  notes: string | null;
  sale_id: string | null;
  created_at: string;
};

export type CustomerLedger = {
  sales: CustomerSaleRow[];
  payments: CustomerPaymentRow[];
  payments_unavailable: boolean;
};
