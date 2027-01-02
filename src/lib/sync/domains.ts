export const SYNC_DOMAINS = [
  "products",
  "categories",
  "sales",
  "customers",
  "suppliers",
  "purchases",
  "shifts",
  "expenses",
  "settings",
  "profiles",
  "reports",
  "all",
] as const;

export type SyncDomain = (typeof SYNC_DOMAINS)[number];

export const MUTATION_DOMAINS = {
  complete_sale: ["sales", "products", "customers", "shifts", "reports"],
  refund_sale: ["sales", "products", "customers", "reports"],
  adjust_stock: ["products", "reports"],
  save_product: ["products", "reports"],
  save_category: ["categories", "products"],
  save_customer: ["customers", "reports"],
  record_customer_payment: ["customers", "sales", "reports"],
  complete_purchase: ["purchases", "products", "suppliers", "reports"],
  record_supplier_payment: ["suppliers", "purchases", "reports"],
  save_supplier: ["suppliers"],
  open_shift: ["shifts"],
  close_shift: ["shifts", "expenses", "reports"],
  save_expense: ["expenses", "shifts", "reports"],
  update_settings: ["settings", "all"],
} as const satisfies Record<string, readonly SyncDomain[]>;

export type MutationName = keyof typeof MUTATION_DOMAINS;

export function domainsForMutation(mutation: MutationName): SyncDomain[] {
  return [...MUTATION_DOMAINS[mutation]];
}

export function tableToDomains(table: string): SyncDomain[] {
  switch (table) {
    case "store_settings":
    case "pos3_settings":
      return ["settings", "all"];
    case "profiles":
    case "pos_users":
    case "pos3_users":
      return ["profiles"];
    case "products":
    case "pos3_products":
    case "stock_movements":
      return ["products", "reports"];
    case "categories":
      return ["categories", "products"];
    case "sales":
    case "pos3_sales":
    case "sale_items":
    case "sale_refunds":
    case "pos3_returns":
      return ["sales", "products", "customers", "shifts", "reports"];
    case "customers":
    case "pos3_customers":
      return ["customers", "reports"];
    case "suppliers":
      return ["suppliers", "reports"];
    case "purchases":
    case "pos3_purchases":
    case "purchase_items":
      return ["purchases", "products", "suppliers", "reports"];
    case "shifts":
    case "pos3_shifts":
      return ["shifts", "expenses", "reports"];
    case "expenses":
    case "pos3_expenses":
      return ["expenses", "shifts", "reports"];
    case "payments":
      return ["customers", "suppliers", "sales", "purchases", "reports"];
    default:
      return ["all"];
  }
}
