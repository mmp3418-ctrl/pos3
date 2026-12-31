-- Invoice display settings, public branding helper, and store logo storage.
-- Safe to re-run.

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS receipt_header text,
  ADD COLUMN IF NOT EXISTS invoice_prefix text NOT NULL DEFAULT 'INV-',
  ADD COLUMN IF NOT EXISTS invoice_header text,
  ADD COLUMN IF NOT EXISTS invoice_footer text,
  ADD COLUMN IF NOT EXISTS show_discount_on_invoice boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS show_tax_on_invoice boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.apply_sale_invoice_prefix()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prefix text;
  v_digits text;
BEGIN
  SELECT COALESCE(NULLIF(btrim(invoice_prefix), ''), 'INV-')
    INTO v_prefix
  FROM public.store_settings
  LIMIT 1;

  v_digits := substring(COALESCE(NEW.invoice_number, '') FROM '([0-9]+)$');
  IF v_digits IS NOT NULL AND v_digits <> '' THEN
    NEW.invoice_number := v_prefix || lpad(v_digits, 6, '0');
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sales_apply_invoice_prefix ON public.sales;
CREATE TRIGGER sales_apply_invoice_prefix
BEFORE INSERT ON public.sales
FOR EACH ROW
EXECUTE FUNCTION public.apply_sale_invoice_prefix();

CREATE OR REPLACE FUNCTION public.get_public_store_branding()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'name', COALESCE(
      NULLIF(btrim(COALESCE(to_jsonb(s)->>'name', to_jsonb(s)->>'store_name')), ''),
      'متجر المنظومة'
    ),
    'logo_url', s.logo_url
  )
  FROM public.store_settings s
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_store_branding() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_store_branding() TO anon, authenticated;

INSERT INTO storage.buckets (id, name, public)
VALUES ('store-assets', 'store-assets', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS store_assets_public_read ON storage.objects;
CREATE POLICY store_assets_public_read
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'store-assets');

DROP POLICY IF EXISTS store_assets_admin_write ON storage.objects;
CREATE POLICY store_assets_admin_write
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'store-assets' AND public.is_admin());

DROP POLICY IF EXISTS store_assets_admin_update ON storage.objects;
CREATE POLICY store_assets_admin_update
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (bucket_id = 'store-assets' AND public.is_admin())
  WITH CHECK (bucket_id = 'store-assets' AND public.is_admin());
