import type { PaymentMethod } from "@/types/database";

export type PosProduct = {
  id: string;
  category_id: string | null;
  name: string;
  barcode: string | null;
  sku: string | null;
  sale_price_minor: number;
  wholesale_price_minor: number;
  cost_price_minor: number;
  stock_qty: number;
  is_active: boolean;
};

export type PosCategory = {
  id: string;
  name: string;
};

export type PosCustomer = {
  id: string;
  name: string;
  phone: string | null;
  balance_minor: number;
};

export type PosStore = {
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

export type CartItem = {
  product_id: string;
  name: string;
  barcode: string | null;
  unit_price_minor: number;
  qty: number;
  line_total_minor?: number;
};

export type HeldCart = {
  id: string;
  held_at: string;
  items: CartItem[];
  discount_input: string;
  customer_id: string | null;
  payment_method: PaymentMethod;
  paid_input: string;
};

export type InvoiceIdentitySnapshot = {
  store_name: string;
  logo_url: string | null;
  phone: string | null;
  address: string | null;
  invoice_footer: string | null;
  activity?: string | null;
  receipt_header?: string | null;
  invoice_header?: string | null;
  receipt_footer?: string | null;
  tax_rate?: number;
};

export type CompletedReceipt = {
  invoice_number: string;
  created_at: string;
  cashier_name: string;
  customer_name: string | null;
  items: CartItem[];
  subtotal_minor: number;
  discount_minor: number;
  total_minor: number;
  paid_minor: number;
  tendered_minor: number;
  change_minor: number;
  remaining_minor: number;
  payment_method: PaymentMethod;
  store_snapshot?: InvoiceIdentitySnapshot | null;
  pending_sync?: boolean;
};
