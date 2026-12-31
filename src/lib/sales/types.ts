import type { DocumentStatus, PaymentMethod } from "@/types/database";

export type SaleListStatusFilter = "all" | "completed" | "refunded" | "partial_refund";

export type SalesStore = {
  store_name: string;
  logo_url: string | null;
  currency_code: string;
  locale: string;
  timezone: string;
  phone: string | null;
  address: string | null;
  receipt_header: string | null;
  receipt_footer: string | null;
};

export type SaleListRow = {
  id: string;
  invoice_number: string;
  customer_id: string | null;
  cashier_id: string;
  customer_name: string | null;
  cashier_name: string;
  subtotal_minor: number;
  discount_minor: number;
  total_minor: number;
  paid_minor: number;
  remaining_minor: number;
  refunded_minor: number;
  payment_method: PaymentMethod;
  status: DocumentStatus;
  display_status: Exclude<SaleListStatusFilter, "all">;
  created_at: string;
};

export type SaleDetailItem = {
  id: string;
  product_id: string;
  name: string;
  qty_milli: number;
  refunded_qty_milli: number;
  remaining_qty_milli: number;
  unit_price_minor: number;
  line_total_minor: number;
};

export type SaleDetails = {
  sale: SaleListRow;
  items: SaleDetailItem[];
};
