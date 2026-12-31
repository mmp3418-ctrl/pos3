export type CatalogCategory = {
  id: string;
  name: string;
  is_active: boolean;
};

export type CatalogProduct = {
  id: string;
  category_id: string | null;
  name: string;
  barcode: string | null;
  sku?: string | null;
  cost_price_minor: number;
  sale_price_minor: number;
  wholesale_price_minor: number;
  stock_qty_milli: number;
  min_stock_alert_milli: number;
  is_active: boolean;
  allow_backorder: boolean;
};

export type CatalogStore = {
  store_name: string;
  logo_url: string | null;
  currency_code: string;
  locale: string;
};
