-- Align older live POS tables with the sales/refund schema used by the app.
-- Safe to re-run. Adds missing columns, backfills them, and restores cashier RLS.

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS store_name text,
  ADD COLUMN IF NOT EXISTS currency_code text,
  ADD COLUMN IF NOT EXISTS locale text,
  ADD COLUMN IF NOT EXISTS timezone text,
  ADD COLUMN IF NOT EXISTS tax_rate numeric(7, 4),
  ADD COLUMN IF NOT EXISTS receipt_header text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz;

UPDATE public.store_settings
SET
  store_name = coalesce(nullif(btrim(store_name), ''), 'متجر المنظومة'),
  currency_code = coalesce(nullif(btrim(currency_code), ''), 'LYD'),
  locale = coalesce(nullif(btrim(locale), ''), 'ar-LY'),
  timezone = coalesce(nullif(btrim(timezone), ''), 'Africa/Tripoli'),
  tax_rate = coalesce(tax_rate, 0),
  created_at = coalesce(created_at, timezone('utc', now())),
  updated_at = coalesce(updated_at, timezone('utc', now()))
WHERE true;

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT timezone('utc', now());

ALTER TABLE public.shifts
  ADD COLUMN IF NOT EXISTS cashier_id uuid,
  ADD COLUMN IF NOT EXISTS closing_cash numeric(14, 3),
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'shifts'
      AND column_name = 'user_id'
  ) THEN
    UPDATE public.shifts
    SET cashier_id = user_id
    WHERE cashier_id IS NULL
      AND user_id IS NOT NULL;
  END IF;
END
$$;

UPDATE public.shifts
SET
  created_at = coalesce(created_at, opened_at, timezone('utc', now())),
  updated_at = coalesce(updated_at, timezone('utc', now()))
WHERE true;

ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS cashier_id uuid,
  ADD COLUMN IF NOT EXISTS remaining_amount numeric(14, 3),
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sales'
      AND column_name = 'created_by'
  ) THEN
    UPDATE public.sales
    SET cashier_id = created_by
    WHERE cashier_id IS NULL
      AND created_by IS NOT NULL;
  END IF;
END
$$;

UPDATE public.sales
SET
  remaining_amount = coalesce(remaining_amount, greatest(total - paid_amount, 0)),
  updated_at = coalesce(updated_at, created_at, timezone('utc', now()))
WHERE true;

ALTER TABLE public.sale_items
  ADD COLUMN IF NOT EXISTS line_total numeric(14, 3),
  ADD COLUMN IF NOT EXISTS created_at timestamptz;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sale_items'
      AND column_name = 'total'
  ) THEN
    UPDATE public.sale_items
    SET line_total = total
    WHERE line_total IS NULL
      AND total IS NOT NULL;
  END IF;
END
$$;

UPDATE public.sale_items
SET
  line_total = coalesce(line_total, round(qty * unit_price, 3)),
  created_at = coalesce(created_at, timezone('utc', now()))
WHERE true;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS sale_id uuid,
  ADD COLUMN IF NOT EXISTS purchase_id uuid,
  ADD COLUMN IF NOT EXISTS customer_id uuid,
  ADD COLUMN IF NOT EXISTS supplier_id uuid,
  ADD COLUMN IF NOT EXISTS direction public.payment_direction,
  ADD COLUMN IF NOT EXISTS notes text;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'payments'
      AND column_name = 'note'
  ) THEN
    UPDATE public.payments
    SET notes = note
    WHERE notes IS NULL
      AND note IS NOT NULL;
  END IF;
END
$$;

UPDATE public.payments
SET direction = coalesce(direction, 'in')
WHERE true;

ALTER TABLE public.stock_movements
  ADD COLUMN IF NOT EXISTS movement_type public.stock_movement_type,
  ADD COLUMN IF NOT EXISTS qty numeric(14, 3),
  ADD COLUMN IF NOT EXISTS qty_before numeric(14, 3),
  ADD COLUMN IF NOT EXISTS qty_after numeric(14, 3),
  ADD COLUMN IF NOT EXISTS reference_type text,
  ADD COLUMN IF NOT EXISTS notes text;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'stock_movements'
      AND column_name = 'type'
  ) THEN
    UPDATE public.stock_movements
    SET movement_type = CASE
      WHEN type IN ('sale', 'purchase', 'adjustment', 'sale_return', 'purchase_return')
        THEN type::public.stock_movement_type
      ELSE 'adjustment'::public.stock_movement_type
    END
    WHERE movement_type IS NULL;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'stock_movements'
      AND column_name = 'note'
  ) THEN
    UPDATE public.stock_movements
    SET notes = note
    WHERE notes IS NULL
      AND note IS NOT NULL;
  END IF;
END
$$;

UPDATE public.stock_movements
SET
  qty = coalesce(qty, 0.001),
  qty_before = coalesce(qty_before, 0),
  qty_after = coalesce(qty_after, coalesce(qty, 0.001))
WHERE qty IS NULL
   OR qty_before IS NULL
   OR qty_after IS NULL;

DO $$
BEGIN
  ALTER TABLE public.sales
    ADD CONSTRAINT sales_cashier_id_fkey
    FOREIGN KEY (cashier_id) REFERENCES public.profiles (id) ON DELETE RESTRICT;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  ALTER TABLE public.shifts
    ADD CONSTRAINT shifts_cashier_id_fkey
    FOREIGN KEY (cashier_id) REFERENCES public.profiles (id) ON DELETE RESTRICT;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE INDEX IF NOT EXISTS sales_cashier_id_idx ON public.sales (cashier_id);
CREATE INDEX IF NOT EXISTS shifts_cashier_id_idx ON public.shifts (cashier_id);

CREATE OR REPLACE FUNCTION public.sync_sale_cashier_columns()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.remaining_amount IS NULL THEN
    NEW.remaining_amount := greatest(NEW.total - NEW.paid_amount, 0);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sales_sync_cashier_columns ON public.sales;
CREATE TRIGGER sales_sync_cashier_columns
  BEFORE INSERT OR UPDATE ON public.sales
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_sale_cashier_columns();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sales'
      AND column_name = 'created_by'
  ) THEN
    CREATE OR REPLACE FUNCTION public.sync_sale_created_by_columns()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $fn$
    BEGIN
      IF NEW.cashier_id IS NULL AND NEW.created_by IS NOT NULL THEN
        NEW.cashier_id := NEW.created_by;
      END IF;

      IF NEW.created_by IS NULL AND NEW.cashier_id IS NOT NULL THEN
        NEW.created_by := NEW.cashier_id;
      END IF;

      RETURN NEW;
    END;
    $fn$;

    DROP TRIGGER IF EXISTS sales_sync_created_by_columns ON public.sales;
    CREATE TRIGGER sales_sync_created_by_columns
      BEFORE INSERT OR UPDATE ON public.sales
      FOR EACH ROW
      EXECUTE FUNCTION public.sync_sale_created_by_columns();
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.sync_shift_cashier_columns()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.cashier_id IS NULL AND NEW.user_id IS NOT NULL THEN
    NEW.cashier_id := NEW.user_id;
  END IF;

  IF NEW.user_id IS NULL AND NEW.cashier_id IS NOT NULL THEN
    NEW.user_id := NEW.cashier_id;
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'shifts'
      AND column_name = 'user_id'
  ) THEN
    DROP TRIGGER IF EXISTS shifts_sync_cashier_columns ON public.shifts;
    CREATE TRIGGER shifts_sync_cashier_columns
      BEFORE INSERT OR UPDATE ON public.shifts
      FOR EACH ROW
      EXECUTE FUNCTION public.sync_shift_cashier_columns();
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.sync_sale_item_totals()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.line_total IS NULL AND NEW.total IS NOT NULL THEN
    NEW.line_total := NEW.total;
  END IF;

  IF NEW.total IS NULL AND NEW.line_total IS NOT NULL THEN
    NEW.total := NEW.line_total;
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sale_items'
      AND column_name = 'total'
  ) THEN
    DROP TRIGGER IF EXISTS sale_items_sync_totals ON public.sale_items;
    CREATE TRIGGER sale_items_sync_totals
      BEFORE INSERT OR UPDATE ON public.sale_items
      FOR EACH ROW
      EXECUTE FUNCTION public.sync_sale_item_totals();
  END IF;
END
$$;

ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shifts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sales_admin_all ON public.sales;
CREATE POLICY sales_admin_all
  ON public.sales
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DO $$
BEGIN
  DROP POLICY IF EXISTS sales_cashier_select_own ON public.sales;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sales'
      AND column_name = 'created_by'
  ) THEN
    CREATE POLICY sales_cashier_select_own
      ON public.sales
      FOR SELECT
      TO authenticated
      USING (
        public.is_staff()
        AND coalesce(cashier_id, created_by) = auth.uid()
      );
  ELSE
    CREATE POLICY sales_cashier_select_own
      ON public.sales
      FOR SELECT
      TO authenticated
      USING (public.is_staff() AND cashier_id = auth.uid());
  END IF;
END
$$;

DROP POLICY IF EXISTS sale_items_admin_all ON public.sale_items;
CREATE POLICY sale_items_admin_all
  ON public.sale_items
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DO $$
BEGIN
  DROP POLICY IF EXISTS sale_items_cashier_select_own ON public.sale_items;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sales'
      AND column_name = 'created_by'
  ) THEN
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
            AND coalesce(sales.cashier_id, sales.created_by) = auth.uid()
        )
      );
  ELSE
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
  END IF;
END
$$;

DROP POLICY IF EXISTS shifts_admin_all ON public.shifts;
CREATE POLICY shifts_admin_all
  ON public.shifts
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DO $$
BEGIN
  DROP POLICY IF EXISTS shifts_cashier_select_own ON public.shifts;
  DROP POLICY IF EXISTS shifts_cashier_insert_own ON public.shifts;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'shifts'
      AND column_name = 'user_id'
  ) THEN
    CREATE POLICY shifts_cashier_select_own
      ON public.shifts
      FOR SELECT
      TO authenticated
      USING (public.is_staff() AND coalesce(cashier_id, user_id) = auth.uid());

    CREATE POLICY shifts_cashier_insert_own
      ON public.shifts
      FOR INSERT
      TO authenticated
      WITH CHECK (
        public.is_staff()
        AND coalesce(cashier_id, user_id) = auth.uid()
        AND status = 'open'
      );
  ELSE
    CREATE POLICY shifts_cashier_select_own
      ON public.shifts
      FOR SELECT
      TO authenticated
      USING (public.is_staff() AND cashier_id = auth.uid());

    CREATE POLICY shifts_cashier_insert_own
      ON public.shifts
      FOR INSERT
      TO authenticated
      WITH CHECK (
        public.is_staff()
        AND cashier_id = auth.uid()
        AND status = 'open'
      );
  END IF;
END
$$;
