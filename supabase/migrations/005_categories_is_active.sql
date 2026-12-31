-- Align live databases that were created before some catalog columns existed.
-- Safe to re-run.

ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS sku text;

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

DO $$
BEGIN
  ALTER TABLE public.products
    ADD CONSTRAINT products_sku_unique UNIQUE (sku);
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN duplicate_table THEN NULL;
END
$$;

DROP POLICY IF EXISTS categories_cashier_select_active ON public.categories;
CREATE POLICY categories_cashier_select_active
  ON public.categories
  FOR SELECT
  TO authenticated
  USING (public.is_staff() AND is_active = true);
