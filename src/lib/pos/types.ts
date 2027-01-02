export type CafeProduct = {
  id: string;
  name: string;
  price_minor: number;
  wholesale_price_minor: number;
  stock: number;
  category: string;
};

export type CartItem = {
  product_id: string;
  name: string;
  unit_price_minor: number;
  qty: number;
};

export type PaymentMethod = "cash" | "card" | "bank_transfer" | "split";

export type SaleStatus = "completed" | "refunded";

export type SalePayload = {
  id?: string;
  invoice_number?: number | null;
  idempotency_key: string;
  cashier: string;
  created_at: string;
  status?: SaleStatus;
  items: Array<{
    product_id: string;
    name: string;
    qty: number;
    unit_price: string;
    line_total: string;
  }>;
  subtotal: string;
  discount: string;
  total: string;
  payment_method: PaymentMethod;
  cash_amount: string;
  card_amount: string;
  bank_transfer_amount: string;
};
