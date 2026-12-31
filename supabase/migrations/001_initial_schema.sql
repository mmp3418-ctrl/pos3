-- =============================================================================
-- منظومة المتجر — المخطط الابتدائي
-- Single-tenant Arabic POS / store management schema
-- Idempotent: safe to paste into the Supabase SQL Editor more than once.
-- Money uses NUMERIC(14, 3) because LYD has 3 decimal places. Never use float.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------

DO $$
BEGIN
  CREATE TYPE public.user_role AS ENUM ('admin', 'cashier');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE public.payment_method AS ENUM ('cash', 'card', 'transfer', 'credit', 'mixed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE public.document_status AS ENUM (
    'draft',
    'issued',
    'paid',
    'partially_paid',
    'void',
    'refunded'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE public.shift_status AS ENUM ('open', 'closed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE public.stock_movement_type AS ENUM (
    'sale',
    'purchase',
    'adjustment',
    'sale_return',
    'purchase_return'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE public.payment_direction AS ENUM ('in', 'out');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- -----------------------------------------------------------------------------
-- Shared helpers
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = timezone('utc', now());
  RETURN NEW;
END;
$$;

CREATE SEQUENCE IF NOT EXISTS public.sale_invoice_seq
  AS bigint
  START WITH 1
  INCREMENT BY 1
  MINVALUE 1
  NO CYCLE;

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.store_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  store_name text NOT NULL,
  logo_url text,
  phone text,
  address text,
  currency_code text NOT NULL DEFAULT 'LYD',
  locale text NOT NULL DEFAULT 'ar-LY',
  timezone text NOT NULL DEFAULT 'Africa/Tripoli',
  tax_rate numeric(7, 4) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0),
  receipt_header text,
  receipt_footer text,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT store_settings_currency_code_check CHECK (char_length(currency_code) = 3)
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  full_name text,
  role public.user_role NOT NULL DEFAULT 'cashier',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE TABLE IF NOT EXISTS public.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT categories_name_not_blank CHECK (char_length(btrim(name)) > 0),
  CONSTRAINT categories_name_unique UNIQUE (name)
);

CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid REFERENCES public.categories (id) ON DELETE SET NULL,
  name text NOT NULL,
  barcode text,
  sku text,
  cost_price numeric(14, 3) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
  sale_price numeric(14, 3) NOT NULL DEFAULT 0 CHECK (sale_price >= 0),
  stock_qty numeric(14, 3) NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  min_stock_alert numeric(14, 3) NOT NULL DEFAULT 0 CHECK (min_stock_alert >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT products_name_not_blank CHECK (char_length(btrim(name)) > 0),
  CONSTRAINT products_barcode_not_blank CHECK (barcode IS NULL OR char_length(btrim(barcode)) > 0),
  CONSTRAINT products_sku_not_blank CHECK (sku IS NULL OR char_length(btrim(sku)) > 0),
  CONSTRAINT products_barcode_unique UNIQUE (barcode),
  CONSTRAINT products_sku_unique UNIQUE (sku)
);

CREATE TABLE IF NOT EXISTS public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  phone text,
  address text,
  balance numeric(14, 3) NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT customers_name_not_blank CHECK (char_length(btrim(name)) > 0)
);

CREATE TABLE IF NOT EXISTS public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  phone text,
  address text,
  balance numeric(14, 3) NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT suppliers_name_not_blank CHECK (char_length(btrim(name)) > 0)
);

CREATE TABLE IF NOT EXISTS public.shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cashier_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  status public.shift_status NOT NULL DEFAULT 'open',
  opening_cash numeric(14, 3) NOT NULL DEFAULT 0 CHECK (opening_cash >= 0),
  closing_cash numeric(14, 3) CHECK (closing_cash IS NULL OR closing_cash >= 0),
  expected_cash numeric(14, 3),
  opened_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  closed_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT shifts_closed_state_check CHECK (
    (status = 'open' AND closed_at IS NULL)
    OR (status = 'closed' AND closed_at IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS public.sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number text NOT NULL,
  customer_id uuid REFERENCES public.customers (id) ON DELETE RESTRICT,
  shift_id uuid NOT NULL REFERENCES public.shifts (id) ON DELETE RESTRICT,
  cashier_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  subtotal numeric(14, 3) NOT NULL CHECK (subtotal >= 0),
  discount numeric(14, 3) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total numeric(14, 3) NOT NULL CHECK (total >= 0),
  paid_amount numeric(14, 3) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  remaining_amount numeric(14, 3) NOT NULL DEFAULT 0 CHECK (remaining_amount >= 0),
  payment_method public.payment_method NOT NULL,
  status public.document_status NOT NULL DEFAULT 'issued',
  notes text,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT sales_invoice_number_unique UNIQUE (invoice_number),
  CONSTRAINT sales_discount_not_above_subtotal CHECK (discount <= subtotal),
  CONSTRAINT sales_total_matches CHECK (total = subtotal - discount),
  CONSTRAINT sales_paid_not_above_total CHECK (paid_amount <= total),
  CONSTRAINT sales_remaining_matches CHECK (remaining_amount = total - paid_amount)
);

CREATE TABLE IF NOT EXISTS public.sale_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid NOT NULL REFERENCES public.sales (id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products (id) ON DELETE RESTRICT,
  qty numeric(14, 3) NOT NULL CHECK (qty > 0),
  unit_price numeric(14, 3) NOT NULL CHECK (unit_price >= 0),
  unit_cost numeric(14, 3) NOT NULL CHECK (unit_cost >= 0),
  line_total numeric(14, 3) NOT NULL CHECK (line_total >= 0),
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT sale_items_line_total_matches CHECK (line_total = round(qty * unit_price, 3))
);

CREATE TABLE IF NOT EXISTS public.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number text NOT NULL,
  supplier_id uuid REFERENCES public.suppliers (id) ON DELETE RESTRICT,
  created_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  subtotal numeric(14, 3) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount numeric(14, 3) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total numeric(14, 3) NOT NULL DEFAULT 0 CHECK (total >= 0),
  paid_amount numeric(14, 3) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  remaining_amount numeric(14, 3) NOT NULL DEFAULT 0 CHECK (remaining_amount >= 0),
  payment_method public.payment_method NOT NULL DEFAULT 'cash',
  status public.document_status NOT NULL DEFAULT 'draft',
  notes text,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT purchases_invoice_number_unique UNIQUE (invoice_number),
  CONSTRAINT purchases_discount_not_above_subtotal CHECK (discount <= subtotal),
  CONSTRAINT purchases_paid_not_above_total CHECK (paid_amount <= total)
);

CREATE TABLE IF NOT EXISTS public.purchase_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES public.purchases (id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products (id) ON DELETE RESTRICT,
  qty numeric(14, 3) NOT NULL CHECK (qty > 0),
  unit_cost numeric(14, 3) NOT NULL CHECK (unit_cost >= 0),
  line_total numeric(14, 3) NOT NULL CHECK (line_total >= 0),
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT purchase_items_line_total_matches CHECK (line_total = round(qty * unit_cost, 3))
);

CREATE TABLE IF NOT EXISTS public.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id uuid REFERENCES public.shifts (id) ON DELETE RESTRICT,
  created_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  category text NOT NULL,
  amount numeric(14, 3) NOT NULL CHECK (amount > 0),
  notes text,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT expenses_category_not_blank CHECK (char_length(btrim(category)) > 0)
);

CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid REFERENCES public.sales (id) ON DELETE RESTRICT,
  purchase_id uuid REFERENCES public.purchases (id) ON DELETE RESTRICT,
  customer_id uuid REFERENCES public.customers (id) ON DELETE RESTRICT,
  supplier_id uuid REFERENCES public.suppliers (id) ON DELETE RESTRICT,
  amount numeric(14, 3) NOT NULL CHECK (amount > 0),
  payment_method public.payment_method NOT NULL,
  direction public.payment_direction NOT NULL DEFAULT 'in',
  created_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  notes text,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT payments_one_document_check CHECK (
    (sale_id IS NOT NULL AND purchase_id IS NULL)
    OR (sale_id IS NULL AND purchase_id IS NOT NULL)
    OR (sale_id IS NULL AND purchase_id IS NULL AND (customer_id IS NOT NULL OR supplier_id IS NOT NULL))
  )
);

CREATE TABLE IF NOT EXISTS public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products (id) ON DELETE RESTRICT,
  movement_type public.stock_movement_type NOT NULL,
  qty numeric(14, 3) NOT NULL CHECK (qty <> 0),
  qty_before numeric(14, 3) NOT NULL CHECK (qty_before >= 0),
  qty_after numeric(14, 3) NOT NULL CHECK (qty_after >= 0),
  reference_type text,
  reference_id uuid,
  notes text,
  created_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT stock_movements_qty_after_matches CHECK (qty_after = qty_before + qty)
);

-- -----------------------------------------------------------------------------
-- Indexes
-- -----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS profiles_role_idx ON public.profiles (role);
CREATE INDEX IF NOT EXISTS products_category_id_idx ON public.products (category_id);
CREATE INDEX IF NOT EXISTS products_is_active_idx ON public.products (is_active);
CREATE INDEX IF NOT EXISTS products_name_idx ON public.products (name);
CREATE INDEX IF NOT EXISTS customers_phone_idx ON public.customers (phone);
CREATE INDEX IF NOT EXISTS customers_is_active_idx ON public.customers (is_active);
CREATE INDEX IF NOT EXISTS suppliers_is_active_idx ON public.suppliers (is_active);
CREATE INDEX IF NOT EXISTS shifts_cashier_id_idx ON public.shifts (cashier_id);
CREATE INDEX IF NOT EXISTS shifts_status_idx ON public.shifts (status);
CREATE UNIQUE INDEX IF NOT EXISTS shifts_one_open_per_cashier_idx
  ON public.shifts (cashier_id)
  WHERE status = 'open';
CREATE INDEX IF NOT EXISTS sales_shift_id_idx ON public.sales (shift_id);
CREATE INDEX IF NOT EXISTS sales_cashier_id_idx ON public.sales (cashier_id);
CREATE INDEX IF NOT EXISTS sales_customer_id_idx ON public.sales (customer_id);
CREATE INDEX IF NOT EXISTS sales_created_at_idx ON public.sales (created_at DESC);
CREATE INDEX IF NOT EXISTS sale_items_sale_id_idx ON public.sale_items (sale_id);
CREATE INDEX IF NOT EXISTS sale_items_product_id_idx ON public.sale_items (product_id);
CREATE INDEX IF NOT EXISTS purchases_supplier_id_idx ON public.purchases (supplier_id);
CREATE INDEX IF NOT EXISTS purchases_created_by_idx ON public.purchases (created_by);
CREATE INDEX IF NOT EXISTS purchase_items_purchase_id_idx ON public.purchase_items (purchase_id);
CREATE INDEX IF NOT EXISTS purchase_items_product_id_idx ON public.purchase_items (product_id);
CREATE INDEX IF NOT EXISTS expenses_shift_id_idx ON public.expenses (shift_id);
CREATE INDEX IF NOT EXISTS expenses_created_by_idx ON public.expenses (created_by);
CREATE INDEX IF NOT EXISTS payments_sale_id_idx ON public.payments (sale_id);
CREATE INDEX IF NOT EXISTS payments_purchase_id_idx ON public.payments (purchase_id);
CREATE INDEX IF NOT EXISTS stock_movements_product_id_created_at_idx
  ON public.stock_movements (product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS stock_movements_reference_idx
  ON public.stock_movements (reference_type, reference_id);

-- -----------------------------------------------------------------------------
-- updated_at triggers
-- -----------------------------------------------------------------------------

DROP TRIGGER IF EXISTS store_settings_set_updated_at ON public.store_settings;
CREATE TRIGGER store_settings_set_updated_at
  BEFORE UPDATE ON public.store_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS products_set_updated_at ON public.products;
CREATE TRIGGER products_set_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS profiles_set_updated_at ON public.profiles;
CREATE TRIGGER profiles_set_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS categories_set_updated_at ON public.categories;
CREATE TRIGGER categories_set_updated_at
  BEFORE UPDATE ON public.categories
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS customers_set_updated_at ON public.customers;
CREATE TRIGGER customers_set_updated_at
  BEFORE UPDATE ON public.customers
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS suppliers_set_updated_at ON public.suppliers;
CREATE TRIGGER suppliers_set_updated_at
  BEFORE UPDATE ON public.suppliers
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS shifts_set_updated_at ON public.shifts;
CREATE TRIGGER shifts_set_updated_at
  BEFORE UPDATE ON public.shifts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS sales_set_updated_at ON public.sales;
CREATE TRIGGER sales_set_updated_at
  BEFORE UPDATE ON public.sales
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS purchases_set_updated_at ON public.purchases;
CREATE TRIGGER purchases_set_updated_at
  BEFORE UPDATE ON public.purchases
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Auth profile bootstrap
-- Role is taken only from app_metadata (admin-controlled), never from user_metadata.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role public.user_role := 'cashier';
  v_requested_role text;
BEGIN
  v_requested_role := NEW.raw_app_meta_data ->> 'role';

  IF v_requested_role IN ('admin', 'cashier') THEN
    v_role := v_requested_role::public.user_role;
  END IF;

  INSERT INTO public.profiles (id, full_name, role)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(btrim(NEW.raw_user_meta_data ->> 'full_name'), ''), NEW.email),
    v_role
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

INSERT INTO public.profiles (id, full_name, role)
SELECT
  users.id,
  COALESCE(NULLIF(btrim(users.raw_user_meta_data ->> 'full_name'), ''), users.email),
  CASE
    WHEN users.raw_app_meta_data ->> 'role' IN ('admin', 'cashier')
      THEN (users.raw_app_meta_data ->> 'role')::public.user_role
    ELSE 'cashier'::public.user_role
  END
FROM auth.users AS users
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.protect_profile_privileges()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT public.is_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'لا يمكن تعديل صلاحيات الحساب';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- is_admin is defined below; recreate the trigger after helper functions exist.

-- -----------------------------------------------------------------------------
-- Authorization helpers
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'admin'
      AND is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role IN ('admin', 'cashier')
      AND is_active = true
  );
$$;

DROP TRIGGER IF EXISTS profiles_protect_privileges ON public.profiles;
CREATE TRIGGER profiles_protect_privileges
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_privileges();

-- -----------------------------------------------------------------------------
-- Atomic sale RPC
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.complete_sale(
  p_customer_id uuid,
  p_shift_id uuid,
  p_discount numeric,
  p_paid_amount numeric,
  p_payment_method public.payment_method,
  p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_role public.user_role;
  v_shift public.shifts%ROWTYPE;
  v_item jsonb;
  v_product public.products%ROWTYPE;
  v_product_id uuid;
  v_qty numeric(14, 3);
  v_unit_price numeric(14, 3);
  v_line_total numeric(14, 3);
  v_subtotal numeric(14, 3) := 0;
  v_discount numeric(14, 3);
  v_total numeric(14, 3);
  v_paid_amount numeric(14, 3);
  v_remaining numeric(14, 3);
  v_status public.document_status;
  v_sale_id uuid;
  v_invoice_number text;
  v_stock_before numeric(14, 3);
  v_needed record;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لإتمام البيع';
  END IF;

  SELECT role
    INTO v_role
  FROM public.profiles
  WHERE id = v_user_id
    AND is_active = true;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'الحساب غير مفعّل أو غير موجود';
  END IF;

  IF p_shift_id IS NULL THEN
    RAISE EXCEPTION 'يجب تحديد الوردية';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'يجب إضافة صنف واحد على الأقل';
  END IF;

  IF p_discount IS NULL OR p_discount < 0 THEN
    RAISE EXCEPTION 'قيمة الخصم غير صالحة';
  END IF;

  IF p_paid_amount IS NULL OR p_paid_amount < 0 THEN
    RAISE EXCEPTION 'المبلغ المدفوع غير صالح';
  END IF;

  IF p_payment_method IS NULL THEN
    RAISE EXCEPTION 'طريقة الدفع مطلوبة';
  END IF;

  v_discount := round(p_discount, 3);
  v_paid_amount := round(p_paid_amount, 3);

  SELECT *
    INTO v_shift
  FROM public.shifts
  WHERE id = p_shift_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الوردية غير موجودة';
  END IF;

  IF v_shift.status <> 'open' THEN
    RAISE EXCEPTION 'لا يمكن البيع على وردية مغلقة';
  END IF;

  IF v_role = 'cashier' AND v_shift.cashier_id <> v_user_id THEN
    RAISE EXCEPTION 'لا يمكن البيع على وردية مستخدم آخر';
  END IF;

  DROP TABLE IF EXISTS tmp_complete_sale_items;
  CREATE TEMP TABLE tmp_complete_sale_items (
    product_id uuid PRIMARY KEY,
    qty numeric(14, 3) NOT NULL,
    unit_price numeric(14, 3) NOT NULL,
    unit_cost numeric(14, 3) NOT NULL,
    line_total numeric(14, 3) NOT NULL
  ) ON COMMIT DROP;

  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(p_items)
  LOOP
    BEGIN
      v_product_id := (v_item ->> 'product_id')::uuid;
      v_qty := round((v_item ->> 'qty')::numeric, 3);
      v_unit_price := round((v_item ->> 'unit_price')::numeric, 3);
    EXCEPTION
      WHEN others THEN
        RAISE EXCEPTION 'بيانات الأصناف غير صالحة';
    END;

    IF v_product_id IS NULL OR v_qty IS NULL OR v_unit_price IS NULL THEN
      RAISE EXCEPTION 'كل صنف يحتاج product_id و qty و unit_price';
    END IF;

    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'كمية الصنف يجب أن تكون أكبر من صفر';
    END IF;

    IF v_unit_price < 0 THEN
      RAISE EXCEPTION 'سعر البيع لا يمكن أن يكون سالبًا';
    END IF;

    INSERT INTO tmp_complete_sale_items (product_id, qty, unit_price, unit_cost, line_total)
    VALUES (v_product_id, v_qty, v_unit_price, 0, 0)
    ON CONFLICT (product_id) DO UPDATE
      SET qty = tmp_complete_sale_items.qty + EXCLUDED.qty,
          unit_price = EXCLUDED.unit_price;
  END LOOP;

  FOR v_needed IN
    SELECT product_id, qty, unit_price
    FROM tmp_complete_sale_items
    ORDER BY product_id
  LOOP
    SELECT *
      INTO v_product
    FROM public.products
    WHERE id = v_needed.product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'الصنف غير موجود';
    END IF;

    IF v_product.is_active IS NOT TRUE THEN
      RAISE EXCEPTION 'لا يمكن بيع صنف غير نشط: %', v_product.name;
    END IF;

    IF v_product.stock_qty < v_needed.qty THEN
      RAISE EXCEPTION 'المخزون غير كافٍ للصنف: %', v_product.name;
    END IF;

    IF v_role = 'cashier' AND v_needed.unit_price <> v_product.sale_price THEN
      RAISE EXCEPTION 'تعديل سعر البيع متاح للمدير فقط';
    END IF;

    v_line_total := round(v_needed.qty * v_needed.unit_price, 3);

    UPDATE tmp_complete_sale_items
    SET unit_cost = v_product.cost_price,
        line_total = v_line_total
    WHERE product_id = v_needed.product_id;

    v_subtotal := v_subtotal + v_line_total;
  END LOOP;

  v_subtotal := round(v_subtotal, 3);

  IF v_discount > v_subtotal THEN
    RAISE EXCEPTION 'الخصم لا يمكن أن يتجاوز المجموع الفرعي';
  END IF;

  v_total := round(v_subtotal - v_discount, 3);

  IF v_paid_amount > v_total THEN
    RAISE EXCEPTION 'المبلغ المدفوع لا يمكن أن يتجاوز إجمالي الفاتورة';
  END IF;

  v_remaining := round(v_total - v_paid_amount, 3);

  IF (p_payment_method = 'credit' OR v_remaining > 0) AND p_customer_id IS NULL THEN
    RAISE EXCEPTION 'البيع الآجل أو الجزئي يتطلب تحديد عميل';
  END IF;

  IF p_customer_id IS NOT NULL THEN
    PERFORM 1
    FROM public.customers
    WHERE id = p_customer_id
      AND is_active = true
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'العميل غير موجود أو غير نشط';
    END IF;
  END IF;

  IF v_remaining = 0 THEN
    v_status := 'paid';
  ELSIF v_paid_amount = 0 THEN
    v_status := 'issued';
  ELSE
    v_status := 'partially_paid';
  END IF;

  v_invoice_number := 'INV-' || lpad(nextval('public.sale_invoice_seq')::text, 6, '0');

  INSERT INTO public.sales (
    invoice_number,
    customer_id,
    shift_id,
    cashier_id,
    subtotal,
    discount,
    total,
    paid_amount,
    remaining_amount,
    payment_method,
    status
  )
  VALUES (
    v_invoice_number,
    p_customer_id,
    p_shift_id,
    v_user_id,
    v_subtotal,
    v_discount,
    v_total,
    v_paid_amount,
    v_remaining,
    p_payment_method,
    v_status
  )
  RETURNING id INTO v_sale_id;

  INSERT INTO public.sale_items (
    sale_id,
    product_id,
    qty,
    unit_price,
    unit_cost,
    line_total
  )
  SELECT
    v_sale_id,
    product_id,
    qty,
    unit_price,
    unit_cost,
    line_total
  FROM tmp_complete_sale_items;

  FOR v_needed IN
    SELECT product_id, qty
    FROM tmp_complete_sale_items
    ORDER BY product_id
  LOOP
    SELECT stock_qty
      INTO v_stock_before
    FROM public.products
    WHERE id = v_needed.product_id;

    UPDATE public.products
    SET stock_qty = stock_qty - v_needed.qty
    WHERE id = v_needed.product_id
      AND stock_qty >= v_needed.qty;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'تعذر خصم المخزون بسبب تعارض متزامن';
    END IF;

    INSERT INTO public.stock_movements (
      product_id,
      movement_type,
      qty,
      qty_before,
      qty_after,
      reference_type,
      reference_id,
      created_by
    )
    VALUES (
      v_needed.product_id,
      'sale',
      -v_needed.qty,
      v_stock_before,
      v_stock_before - v_needed.qty,
      'sale',
      v_sale_id,
      v_user_id
    );
  END LOOP;

  IF v_paid_amount > 0 THEN
    INSERT INTO public.payments (
      sale_id,
      customer_id,
      amount,
      payment_method,
      direction,
      created_by
    )
    VALUES (
      v_sale_id,
      p_customer_id,
      v_paid_amount,
      p_payment_method,
      'in',
      v_user_id
    );
  END IF;

  IF p_customer_id IS NOT NULL AND (p_payment_method = 'credit' OR v_remaining > 0) THEN
    UPDATE public.customers
    SET balance = balance + v_remaining
    WHERE id = p_customer_id;
  END IF;

  RETURN jsonb_build_object(
    'sale_id', v_sale_id,
    'invoice_number', v_invoice_number,
    'subtotal', v_subtotal,
    'discount', v_discount,
    'total', v_total,
    'paid_amount', v_paid_amount,
    'remaining_amount', v_remaining,
    'status', v_status,
    'payment_method', p_payment_method
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.adjust_stock(
  p_product_id uuid,
  p_qty_delta numeric,
  p_movement_type public.stock_movement_type,
  p_notes text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_product public.products%ROWTYPE;
  v_delta numeric(14, 3);
  v_notes text;
  v_qty_after numeric(14, 3);
  v_movement_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لتعديل المخزون';
  END IF;

  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'تعديل المخزون متاح للمدير فقط';
  END IF;

  IF p_product_id IS NULL THEN
    RAISE EXCEPTION 'يجب تحديد الصنف';
  END IF;

  IF p_qty_delta IS NULL THEN
    RAISE EXCEPTION 'كمية التعديل غير صالحة';
  END IF;

  v_delta := round(p_qty_delta, 3);

  IF v_delta = 0 THEN
    RAISE EXCEPTION 'كمية التعديل يجب ألا تساوي صفرًا';
  END IF;

  IF p_movement_type IS NULL OR p_movement_type NOT IN ('adjustment', 'sale_return') THEN
    RAISE EXCEPTION 'نوع حركة المخزون غير صالح';
  END IF;

  IF p_movement_type = 'sale_return' AND v_delta < 0 THEN
    RAISE EXCEPTION 'مرتجع البيع يجب أن يزيد المخزون';
  END IF;

  v_notes := nullif(btrim(coalesce(p_notes, '')), '');
  IF v_notes IS NULL THEN
    RAISE EXCEPTION 'ملاحظة حركة المخزون مطلوبة';
  END IF;

  SELECT *
    INTO v_product
  FROM public.products
  WHERE id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الصنف غير موجود';
  END IF;

  v_qty_after := round(v_product.stock_qty + v_delta, 3);

  IF v_qty_after < 0 THEN
    RAISE EXCEPTION 'المخزون غير كافٍ للصنف: %', v_product.name;
  END IF;

  UPDATE public.products
  SET stock_qty = v_qty_after
  WHERE id = v_product.id
    AND stock_qty = v_product.stock_qty;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'تعذر تحديث المخزون بسبب تعارض متزامن';
  END IF;

  INSERT INTO public.stock_movements (
    product_id,
    movement_type,
    qty,
    qty_before,
    qty_after,
    reference_type,
    notes,
    created_by
  )
  VALUES (
    v_product.id,
    p_movement_type,
    v_delta,
    v_product.stock_qty,
    v_qty_after,
    'stock_adjustment',
    v_notes,
    v_user_id
  )
  RETURNING id INTO v_movement_id;

  RETURN jsonb_build_object(
    'movement_id', v_movement_id,
    'product_id', v_product.id,
    'qty_before', v_product.stock_qty,
    'qty_after', v_qty_after,
    'qty_delta', v_delta,
    'movement_type', p_movement_type
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------

ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

-- store_settings
DROP POLICY IF EXISTS store_settings_admin_all ON public.store_settings;
CREATE POLICY store_settings_admin_all
  ON public.store_settings
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS store_settings_staff_select ON public.store_settings;
CREATE POLICY store_settings_staff_select
  ON public.store_settings
  FOR SELECT
  TO authenticated
  USING (public.is_staff());

-- profiles
DROP POLICY IF EXISTS profiles_admin_all ON public.profiles;
CREATE POLICY profiles_admin_all
  ON public.profiles
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS profiles_select_own ON public.profiles;
CREATE POLICY profiles_select_own
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = auth.uid() AND public.is_staff());

DROP POLICY IF EXISTS profiles_update_own_name ON public.profiles;
CREATE POLICY profiles_update_own_name
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = auth.uid() AND public.is_staff())
  WITH CHECK (id = auth.uid() AND public.is_staff());

-- categories
DROP POLICY IF EXISTS categories_admin_all ON public.categories;
CREATE POLICY categories_admin_all
  ON public.categories
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS categories_cashier_select_active ON public.categories;
CREATE POLICY categories_cashier_select_active
  ON public.categories
  FOR SELECT
  TO authenticated
  USING (public.is_staff() AND is_active = true);

-- products
DROP POLICY IF EXISTS products_admin_all ON public.products;
CREATE POLICY products_admin_all
  ON public.products
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS products_cashier_select_active ON public.products;
CREATE POLICY products_cashier_select_active
  ON public.products
  FOR SELECT
  TO authenticated
  USING (public.is_staff() AND is_active = true);

-- customers
DROP POLICY IF EXISTS customers_admin_all ON public.customers;
CREATE POLICY customers_admin_all
  ON public.customers
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS customers_cashier_select_active ON public.customers;
CREATE POLICY customers_cashier_select_active
  ON public.customers
  FOR SELECT
  TO authenticated
  USING (public.is_staff() AND is_active = true);

-- suppliers: admin only
DROP POLICY IF EXISTS suppliers_admin_all ON public.suppliers;
CREATE POLICY suppliers_admin_all
  ON public.suppliers
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- shifts
DROP POLICY IF EXISTS shifts_admin_all ON public.shifts;
CREATE POLICY shifts_admin_all
  ON public.shifts
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS shifts_cashier_select_own ON public.shifts;
CREATE POLICY shifts_cashier_select_own
  ON public.shifts
  FOR SELECT
  TO authenticated
  USING (public.is_staff() AND cashier_id = auth.uid());

DROP POLICY IF EXISTS shifts_cashier_insert_own ON public.shifts;
CREATE POLICY shifts_cashier_insert_own
  ON public.shifts
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_staff()
    AND cashier_id = auth.uid()
    AND status = 'open'
  );

-- sales
DROP POLICY IF EXISTS sales_admin_all ON public.sales;
CREATE POLICY sales_admin_all
  ON public.sales
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS sales_cashier_select_own ON public.sales;
CREATE POLICY sales_cashier_select_own
  ON public.sales
  FOR SELECT
  TO authenticated
  USING (public.is_staff() AND cashier_id = auth.uid());

DROP POLICY IF EXISTS sales_cashier_insert_own ON public.sales;
CREATE POLICY sales_cashier_insert_own
  ON public.sales
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_staff()
    AND cashier_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.shifts
      WHERE shifts.id = shift_id
        AND shifts.cashier_id = auth.uid()
        AND shifts.status = 'open'
    )
  );

-- Cashiers must not update or delete sales. No UPDATE/DELETE policies for cashiers.

-- sale_items
DROP POLICY IF EXISTS sale_items_admin_all ON public.sale_items;
CREATE POLICY sale_items_admin_all
  ON public.sale_items
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS sale_items_cashier_select_own ON public.sale_items;
CREATE POLICY sale_items_cashier_select_own
  ON public.sale_items
  FOR SELECT
  TO authenticated
  USING (
    public.is_staff()
    AND EXISTS (
      SELECT 1
      FROM public.sales
      WHERE sales.id = sale_id
        AND sales.cashier_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS sale_items_cashier_insert_own ON public.sale_items;
CREATE POLICY sale_items_cashier_insert_own
  ON public.sale_items
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_staff()
    AND EXISTS (
      SELECT 1
      FROM public.sales
      WHERE sales.id = sale_id
        AND sales.cashier_id = auth.uid()
    )
  );

-- purchases / purchase_items: admin only. Cashiers have no policies.

DROP POLICY IF EXISTS purchases_admin_all ON public.purchases;
CREATE POLICY purchases_admin_all
  ON public.purchases
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS purchase_items_admin_all ON public.purchase_items;
CREATE POLICY purchase_items_admin_all
  ON public.purchase_items
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- expenses
DROP POLICY IF EXISTS expenses_admin_all ON public.expenses;
CREATE POLICY expenses_admin_all
  ON public.expenses
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS expenses_cashier_insert ON public.expenses;
CREATE POLICY expenses_cashier_insert
  ON public.expenses
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_staff()
    AND created_by = auth.uid()
    AND (
      shift_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.shifts
        WHERE shifts.id = shift_id
          AND shifts.cashier_id = auth.uid()
          AND shifts.status = 'open'
      )
    )
  );

DROP POLICY IF EXISTS expenses_cashier_select_own ON public.expenses;
CREATE POLICY expenses_cashier_select_own
  ON public.expenses
  FOR SELECT
  TO authenticated
  USING (public.is_staff() AND created_by = auth.uid());

-- payments
DROP POLICY IF EXISTS payments_admin_all ON public.payments;
CREATE POLICY payments_admin_all
  ON public.payments
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS payments_cashier_select_own_sales ON public.payments;
CREATE POLICY payments_cashier_select_own_sales
  ON public.payments
  FOR SELECT
  TO authenticated
  USING (
    public.is_staff()
    AND sale_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.sales
      WHERE sales.id = sale_id
        AND sales.cashier_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS payments_cashier_insert_own_sales ON public.payments;
CREATE POLICY payments_cashier_insert_own_sales
  ON public.payments
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_staff()
    AND created_by = auth.uid()
    AND sale_id IS NOT NULL
    AND purchase_id IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.sales
      WHERE sales.id = sale_id
        AND sales.cashier_id = auth.uid()
    )
  );

-- stock_movements: admin full access. Cashiers cannot read purchase-related history.
DROP POLICY IF EXISTS stock_movements_admin_all ON public.stock_movements;
CREATE POLICY stock_movements_admin_all
  ON public.stock_movements
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS stock_movements_cashier_select_sales ON public.stock_movements;
CREATE POLICY stock_movements_cashier_select_sales
  ON public.stock_movements
  FOR SELECT
  TO authenticated
  USING (
    public.is_staff()
    AND movement_type = 'sale'
    AND created_by = auth.uid()
  );

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO authenticated, anon;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;

REVOKE ALL ON SEQUENCE public.sale_invoice_seq FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.complete_sale(uuid, uuid, numeric, numeric, public.payment_method, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_sale(uuid, uuid, numeric, numeric, public.payment_method, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.adjust_stock(uuid, numeric, public.stock_movement_type, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_stock(uuid, numeric, public.stock_movement_type, text) TO authenticated;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_staff() TO authenticated;

-- -----------------------------------------------------------------------------
-- Seed default store settings
-- -----------------------------------------------------------------------------

INSERT INTO public.store_settings (
  id,
  store_name,
  logo_url,
  phone,
  address,
  currency_code,
  locale,
  timezone,
  tax_rate,
  receipt_header,
  receipt_footer
)
VALUES (
  true,
  'متجر المنظومة',
  NULL,
  NULL,
  'ليبيا',
  'LYD',
  'ar-LY',
  'Africa/Tripoli',
  0,
  'متجر المنظومة',
  'شكرًا لتعاملكم معنا'
)
ON CONFLICT (id) DO NOTHING;
