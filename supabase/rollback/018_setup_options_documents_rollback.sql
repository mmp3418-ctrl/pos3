-- Rollback for 018_setup_options_documents.sql.
-- Back up the database first. Data erased by reset_system cannot be restored here.

BEGIN;

DROP TRIGGER IF EXISTS sales_capture_snapshot ON public.sales;
DROP TRIGGER IF EXISTS sales_fill_store_snapshot ON public.sales;
DROP TRIGGER IF EXISTS payments_capture_snapshot ON public.payments;

DO $$
BEGIN
  IF to_regclass('public.sale_refunds') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS sale_refunds_capture_snapshot ON public.sale_refunds;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'store_assets_admin_write'
      AND with_check LIKE '%system_actor_is_admin%'
  ) THEN
    DROP POLICY store_assets_admin_write ON storage.objects;
  END IF;
END
$$;

DROP FUNCTION IF EXISTS public.reset_system(text, boolean);
DROP FUNCTION IF EXISTS public.complete_store_setup(uuid, jsonb);
DROP FUNCTION IF EXISTS public.patch_store_settings(jsonb);
DROP FUNCTION IF EXISTS public.get_setup_status();
DROP FUNCTION IF EXISTS public.freeze_document_snapshot(text, text);
DROP FUNCTION IF EXISTS public.capture_document_snapshot();
DROP FUNCTION IF EXISTS public.fill_sale_store_snapshot();
DROP FUNCTION IF EXISTS public.current_store_snapshot();

DROP TABLE IF EXISTS public.document_store_snapshots;
DROP TABLE IF EXISTS public.system_reset_log;
DROP FUNCTION IF EXISTS public.guard_document_snapshot();
DROP FUNCTION IF EXISTS public.system_actor_is_staff();
DROP FUNCTION IF EXISTS public.system_actor_is_admin();

UPDATE public.store_settings
SET theme_palette = 'custom'
WHERE theme_palette NOT IN ('slate', 'emerald', 'navy', 'sand', 'custom');

ALTER TABLE public.store_settings
  DROP CONSTRAINT IF EXISTS store_settings_theme_palette_check,
  ADD CONSTRAINT store_settings_theme_palette_check
    CHECK (theme_palette IN ('slate', 'emerald', 'navy', 'sand', 'custom')),
  DROP COLUMN IF EXISTS setup_completed,
  DROP COLUMN IF EXISTS setup_recreate_admin,
  DROP COLUMN IF EXISTS business_activity,
  DROP COLUMN IF EXISTS color_mode,
  DROP COLUMN IF EXISTS tax_enabled,
  DROP COLUMN IF EXISTS rounding_rule,
  DROP COLUMN IF EXISTS low_stock_alert_enabled,
  DROP COLUMN IF EXISTS receipt_copies,
  DROP COLUMN IF EXISTS show_sku_on_receipt;

NOTIFY pgrst, 'reload schema';

COMMIT;
