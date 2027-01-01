export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type UserRole = "admin" | "cashier";
export type PaymentMethod = "cash" | "card" | "transfer" | "credit" | "mixed";
export type DocumentStatus =
  | "draft"
  | "issued"
  | "paid"
  | "partially_paid"
  | "void"
  | "refunded"
  | "partial_refund";
export type ShiftStatus = "open" | "closed";
export type StockMovementType =
  | "sale"
  | "purchase"
  | "adjustment"
  | "sale_return"
  | "purchase_return";
export type PaymentDirection = "in" | "out";

export type StoreSettings = {
  id: boolean | string;
  store_name: string;
  logo_url: string | null;
  phone: string | null;
  address: string | null;
  currency_code: string;
  locale: string;
  timezone: string;
  tax_rate: number;
  receipt_header: string | null;
  receipt_footer: string | null;
  invoice_prefix?: string;
  invoice_header?: string | null;
  invoice_footer?: string | null;
  show_discount_on_invoice?: boolean;
  show_tax_on_invoice?: boolean;
  hardware_config?: Json;
  enabled_routes?: Json;
  theme_palette?: string;
  theme_accent?: string;
  setup_completed?: boolean;
  setup_recreate_admin?: boolean;
  business_activity?: string | null;
  color_mode?: string;
  tax_enabled?: boolean;
  rounding_rule?: string;
  low_stock_alert_enabled?: boolean;
  receipt_copies?: number;
  show_sku_on_receipt?: boolean;
  created_at: string;
  updated_at: string;
};

export type Profile = {
  id: string;
  full_name: string | null;
  username?: string | null;
  permissions?: Json;
  role: UserRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type Category = {
  id: string;
  name: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type Product = {
  id: string;
  category_id: string | null;
  name: string;
  barcode: string | null;
  sku: string | null;
  cost_price: number;
  sale_price: number;
  wholesale_price?: number | string;
  allow_backorder?: boolean;
  stock_qty: number;
  min_stock_alert: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type Customer = {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  balance: number;
  is_active: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type Supplier = {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  balance: number;
  is_active: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type Shift = {
  id: string;
  cashier_id: string;
  user_id?: string;
  status: ShiftStatus;
  opening_cash: number;
  closing_cash: number | null;
  expected_cash: number | null;
  opened_at: string;
  closed_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type Sale = {
  id: string;
  invoice_number: string;
  store_snapshot?: Json | null;
  customer_id: string | null;
  shift_id: string;
  cashier_id: string;
  created_by?: string | null;
  subtotal: number;
  discount: number;
  total: number;
  paid_amount: number;
  remaining_amount: number;
  payment_method: PaymentMethod;
  status: DocumentStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type SaleItem = {
  id: string;
  sale_id: string;
  product_id: string;
  qty: number;
  unit_price: number;
  unit_cost: number;
  line_total: number;
  total?: number;
  created_at: string;
};

export type Purchase = {
  id: string;
  invoice_number: string;
  supplier_id: string | null;
  created_by: string;
  subtotal: number;
  discount: number;
  total: number;
  paid_amount: number;
  remaining_amount: number;
  payment_method: PaymentMethod;
  status: DocumentStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type PurchaseItem = {
  id: string;
  purchase_id: string;
  product_id: string;
  qty: number;
  unit_cost: number;
  line_total: number;
  created_at: string;
};

export type Expense = {
  id: string;
  shift_id: string | null;
  created_by: string;
  category: string;
  amount: number;
  notes: string | null;
  created_at: string;
};

export type Payment = {
  id: string;
  sale_id: string | null;
  purchase_id: string | null;
  customer_id: string | null;
  supplier_id: string | null;
  amount: number;
  payment_method: PaymentMethod;
  direction: PaymentDirection;
  created_by: string;
  notes: string | null;
  created_at: string;
};

export type StockMovement = {
  id: string;
  product_id: string;
  movement_type: StockMovementType;
  qty: number;
  qty_before: number;
  qty_after: number;
  reference_type: string | null;
  reference_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
};

export type CompleteSaleItemInput = {
  product_id: string;
  qty: number;
  unit_price: number | string;
};

export type CompleteSaleArgs = {
  p_customer_id: string | null;
  p_shift_id: string;
  p_discount: number | string;
  p_paid_amount: number | string;
  p_payment_method: PaymentMethod;
  p_items: CompleteSaleItemInput[];
};

export type CompleteSaleInstantArgs = {
  p_shift_id: string;
  p_discount: number | string;
  p_payment_method: PaymentMethod;
  p_items: CompleteSaleItemInput[];
  p_customer_id?: string | null;
};

export type CompleteSaleInstantKeyedArgs = CompleteSaleInstantArgs & {
  p_idempotency_key: string;
};

export type InvoiceIdentitySnapshotRow = {
  sale_id: string;
  invoice_number: string;
  store_name: string;
  logo_url: string | null;
  phone: string | null;
  address: string | null;
  invoice_footer: string | null;
  store_snapshot?: Json | null;
  created_at: string;
};

export type DocumentSnapshotType = "sale" | "refund" | "payment" | "statement";

export type DocumentStoreSnapshotRow = {
  document_type: DocumentSnapshotType;
  document_key: string;
  store_snapshot: Json;
  created_by: string | null;
  created_at: string;
};

export type SetupStatusResult = {
  setup_completed: boolean;
  recreate_admin: boolean;
  has_admin: boolean;
};

export type SaleIdempotencyKeyRow = {
  idempotency_key: string;
  sale_id: string;
  cashier_id: string;
  created_at: string;
};

export type AdjustStockArgs = {
  p_product_id: string;
  p_qty_delta: number | string;
  p_movement_type: Extract<StockMovementType, "adjustment" | "sale_return">;
  p_notes: string;
};

export type AdjustStockResult = {
  movement_id: string;
  product_id: string;
  qty_before: number;
  qty_after: number;
  qty_delta: number;
  movement_type: Extract<StockMovementType, "adjustment" | "sale_return">;
};

export type SaleRefund = {
  id: string;
  sale_id: string;
  refund_number: string;
  subtotal: number;
  discount: number;
  total: number;
  cash_refund: number;
  debt_reduction: number;
  notes: string | null;
  created_by: string;
  created_at: string;
};

export type SaleRefundItem = {
  id: string;
  refund_id: string;
  sale_item_id: string;
  product_id: string;
  qty: number;
  unit_price: number;
  line_total: number;
  created_at: string;
};

export type RefundSaleItemInput = {
  sale_item_id: string;
  qty: number | string;
};

export type RefundSaleArgs = {
  p_sale_id: string;
  p_items: RefundSaleItemInput[];
  p_notes?: string | null;
};

export type RefundSaleResult = {
  refund_id: string;
  refund_number: string;
  sale_id: string;
  subtotal: number;
  discount: number;
  total: number;
  cash_refund: number;
  debt_reduction: number;
  status: Extract<DocumentStatus, "refunded" | "partial_refund">;
};

export type RecordCustomerPaymentArgs = {
  p_customer_id: string;
  p_amount: number | string;
  p_payment_method: Extract<PaymentMethod, "cash" | "card" | "transfer">;
  p_note?: string | null;
};

export type RecordCustomerPaymentResult = {
  payment_id: string;
  customer_id: string;
  amount: number;
  balance: number;
  payment_method: Extract<PaymentMethod, "cash" | "card" | "transfer">;
};

export type CompletePurchaseItemInput = {
  product_id: string;
  qty: number | string;
  unit_cost: number | string;
};

export type CompletePurchaseArgs = {
  p_supplier_id: string | null;
  p_paid_amount: number | string;
  p_payment_method: PaymentMethod;
  p_items: CompletePurchaseItemInput[];
};

export type CompletePurchaseResult = {
  purchase_id: string;
  invoice_number: string;
  total: number;
  paid_amount: number;
  remaining_amount: number;
};

export type RecordSupplierPaymentArgs = {
  p_supplier_id: string;
  p_amount: number | string;
  p_payment_method: Extract<PaymentMethod, "cash" | "card" | "transfer">;
  p_note?: string | null;
};

export type CloseShiftArgs = {
  p_shift_id: string;
  p_closing_cash: number | string;
  p_notes?: string | null;
};

export type CloseShiftResult = {
  shift_id: string;
  expected_cash: number;
  closing_cash: number;
  difference: number;
};

export type CompleteSaleResult = {
  sale_id: string;
  invoice_number: string;
  subtotal: number;
  discount: number;
  total: number;
  paid_amount: number;
  remaining_amount: number;
  status: DocumentStatus;
  payment_method: PaymentMethod;
};

type TableDefinition<Row, Insert, Update> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};

export type Database = {
  public: {
    Tables: {
      store_settings: TableDefinition<
        StoreSettings,
        Partial<StoreSettings> & Pick<StoreSettings, "store_name">,
        Partial<StoreSettings>
      >;
      profiles: TableDefinition<
        Profile,
        Pick<Profile, "id"> & Partial<Omit<Profile, "id">>,
        Partial<Omit<Profile, "id">>
      >;
      categories: TableDefinition<
        Category,
        Pick<Category, "name"> & Partial<Omit<Category, "name">>,
        Partial<Omit<Category, "id">>
      >;
      products: TableDefinition<
        Product,
        Pick<Product, "name"> &
          Partial<
            Omit<
              Product,
              "name" | "cost_price" | "sale_price" | "stock_qty" | "min_stock_alert"
            >
          > & {
            cost_price?: number | string;
            sale_price?: number | string;
            wholesale_price?: number | string;
            allow_backorder?: boolean;
            stock_qty?: number | string;
            min_stock_alert?: number | string;
          },
        Partial<
          Omit<
            Product,
            "id" | "cost_price" | "sale_price" | "stock_qty" | "min_stock_alert"
          >
        > & {
          cost_price?: number | string;
          sale_price?: number | string;
          wholesale_price?: number | string;
          allow_backorder?: boolean;
          stock_qty?: number | string;
          min_stock_alert?: number | string;
        }
      >;
      customers: TableDefinition<
        Customer,
        Pick<Customer, "name"> & Partial<Omit<Customer, "name">>,
        Partial<Omit<Customer, "id">>
      >;
      suppliers: TableDefinition<
        Supplier,
        Pick<Supplier, "name"> & Partial<Omit<Supplier, "name">>,
        Partial<Omit<Supplier, "id">>
      >;
      shifts: TableDefinition<
        Shift,
        Pick<Shift, "cashier_id"> &
          Partial<Omit<Shift, "cashier_id" | "opening_cash">> & {
            opening_cash?: number | string;
          },
        Partial<Omit<Shift, "id">>
      >;
      sales: TableDefinition<
        Sale,
        Pick<
          Sale,
          | "invoice_number"
          | "shift_id"
          | "cashier_id"
          | "subtotal"
          | "total"
          | "payment_method"
        > &
          Partial<Sale>,
        Partial<Omit<Sale, "id">>
      >;
      sale_items: TableDefinition<
        SaleItem,
        Pick<
          SaleItem,
          "sale_id" | "product_id" | "qty" | "unit_price" | "unit_cost" | "line_total"
        > &
          Partial<SaleItem>,
        Partial<Omit<SaleItem, "id">>
      >;
      purchases: TableDefinition<
        Purchase,
        Pick<Purchase, "invoice_number" | "created_by"> & Partial<Purchase>,
        Partial<Omit<Purchase, "id">>
      >;
      purchase_items: TableDefinition<
        PurchaseItem,
        Pick<
          PurchaseItem,
          "purchase_id" | "product_id" | "qty" | "unit_cost" | "line_total"
        > &
          Partial<PurchaseItem>,
        Partial<Omit<PurchaseItem, "id">>
      >;
      expenses: TableDefinition<
        Expense,
        Pick<Expense, "created_by" | "category"> &
          Partial<Omit<Expense, "created_by" | "category" | "amount">> & {
            amount: number | string;
          },
        Partial<Omit<Expense, "id" | "amount">> & {
          amount?: number | string;
        }
      >;
      payments: TableDefinition<
        Payment,
        Pick<Payment, "amount" | "payment_method" | "created_by"> & Partial<Payment>,
        Partial<Omit<Payment, "id">>
      >;
      sale_refunds: TableDefinition<
        SaleRefund,
        Pick<
          SaleRefund,
          | "sale_id"
          | "refund_number"
          | "subtotal"
          | "total"
          | "created_by"
        > &
          Partial<SaleRefund>,
        Partial<Omit<SaleRefund, "id">>
      >;
      sale_refund_items: TableDefinition<
        SaleRefundItem,
        Pick<
          SaleRefundItem,
          "refund_id" | "sale_item_id" | "product_id" | "qty" | "unit_price" | "line_total"
        > &
          Partial<SaleRefundItem>,
        Partial<Omit<SaleRefundItem, "id">>
      >;
      invoice_identity_snapshots: TableDefinition<
        InvoiceIdentitySnapshotRow,
        Pick<InvoiceIdentitySnapshotRow, "sale_id" | "invoice_number" | "store_name"> &
          Partial<InvoiceIdentitySnapshotRow>,
        Partial<Omit<InvoiceIdentitySnapshotRow, "sale_id">>
      >;
      document_store_snapshots: TableDefinition<
        DocumentStoreSnapshotRow,
        DocumentStoreSnapshotRow,
        Partial<DocumentStoreSnapshotRow>
      >;
      sale_idempotency_keys: TableDefinition<
        SaleIdempotencyKeyRow,
        Pick<SaleIdempotencyKeyRow, "idempotency_key" | "sale_id" | "cashier_id"> &
          Partial<SaleIdempotencyKeyRow>,
        Partial<Omit<SaleIdempotencyKeyRow, "idempotency_key">>
      >;
      stock_movements: TableDefinition<
        StockMovement,
        Pick<StockMovement, "product_id" | "movement_type"> &
          Partial<Omit<StockMovement, "product_id" | "movement_type" | "qty" | "qty_before" | "qty_after">> & {
            qty: number | string;
            qty_before: number | string;
            qty_after: number | string;
          },
        Partial<Omit<StockMovement, "id">>
      >;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      verify_pos_login: {
        Args: { p_username: string; p_password: string };
        Returns: Json;
      };
      authenticate_pos_user: {
        Args: { p_username: string; p_password: string };
        Returns: Json;
      };
      pos_login: {
        Args: { p_username: string; p_password: string };
        Returns: Json;
      };
      create_pos_user: {
        Args: {
          p_username: string;
          p_password: string;
          p_full_name: string;
          p_role: UserRole;
          p_permissions: Json | null;
        };
        Returns: Json;
      };
      has_pos_users: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      list_pos_users: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      update_pos_user: {
        Args: {
          p_target_id: string;
          p_actor_id: string;
          p_full_name?: string;
          p_permissions?: Json;
          p_new_password?: string;
          p_is_active?: boolean;
          p_role?: UserRole;
        };
        Returns: Json;
      };
      change_pos_user_password: {
        Args: {
          p_target_id?: string;
          p_user_id?: string;
          p_actor_id?: string;
          p_current_password?: string;
          p_new_password: string;
        };
        Returns: Json;
      };
      reset_pos_user_password: {
        Args: {
          p_target_id?: string;
          p_user_id?: string;
          p_actor_id?: string;
          p_new_password: string;
        };
        Returns: Json;
      };
      upsert_store_settings_sync: {
        Args: { p_payload: Json };
        Returns: Json;
      };
      upsert_store_settings: {
        Args: { p_payload?: Json; p_settings?: Json; p_values?: Json };
        Returns: Json;
      };
      save_store_settings: {
        Args: { p_payload?: Json; p_settings?: Json; p_values?: Json };
        Returns: Json;
      };
      end_pos_session: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      create_pos_logo_ticket: {
        Args: { p_extension: string };
        Returns: string;
      };
      get_setup_status: {
        Args: Record<PropertyKey, never>;
        Returns: SetupStatusResult;
      };
      complete_store_setup: {
        Args: { p_admin_id: string; p_values: Json };
        Returns: undefined;
      };
      reset_system: {
        Args: { p_confirmation: string; p_keep_profiles: boolean };
        Returns: Json;
      };
      freeze_document_snapshot: {
        Args: { p_document_type: DocumentSnapshotType; p_document_key: string };
        Returns: Json;
      };
      complete_sale: {
        Args: CompleteSaleArgs;
        Returns: CompleteSaleResult;
      };
      complete_sale_instant: {
        Args: CompleteSaleInstantArgs;
        Returns: CompleteSaleResult;
      };
      create_sale_atomic: {
        Args: { p_payload: Json };
        Returns: Json;
      };
      complete_sale_instant_keyed: {
        Args: CompleteSaleInstantKeyedArgs;
        Returns: CompleteSaleResult;
      };
      freeze_invoice_identity: {
        Args: { p_sale_id: string };
        Returns: undefined;
      };
      adjust_stock: {
        Args: AdjustStockArgs;
        Returns: AdjustStockResult;
      };
      refund_sale: {
        Args: RefundSaleArgs;
        Returns: RefundSaleResult;
      };
      record_customer_payment: {
        Args: RecordCustomerPaymentArgs;
        Returns: RecordCustomerPaymentResult;
      };
      complete_purchase: {
        Args: CompletePurchaseArgs;
        Returns: CompletePurchaseResult;
      };
      record_supplier_payment: {
        Args: RecordSupplierPaymentArgs;
        Returns: RecordCustomerPaymentResult;
      };
      close_shift: {
        Args: CloseShiftArgs;
        Returns: CloseShiftResult;
      };
      is_admin: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      is_staff: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
    };
    Enums: {
      user_role: UserRole;
      payment_method: PaymentMethod;
      document_status: DocumentStatus;
      shift_status: ShiftStatus;
      stock_movement_type: StockMovementType;
      payment_direction: PaymentDirection;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};
