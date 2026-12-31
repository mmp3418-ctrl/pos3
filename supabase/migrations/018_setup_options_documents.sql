-- First-time setup, guarded full reset, expanded settings, and immutable
-- store snapshots for every printable document.
-- Works on both the repository schema and the older live schema. Safe to re-run.
-- Rollback: supabase/rollback/018_setup_options_documents_rollback.sql

BEGIN;

-- -----------------------------------------------------------------------------
-- Store settings
-- -----------------------------------------------------------------------------

-- Carry over values from columns that were added by hand under other names.
DO $$
DECLARE
  v_columns text[];
BEGIN
  SELECT array_agg(column_name::text) INTO v_columns
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'store_settings';

  ALTER TABLE public.store_settings
    ADD COLUMN IF NOT EXISTS store_name text,
    ADD COLUMN IF NOT EXISTS currency_code text,
    ADD COLUMN IF NOT EXISTS locale text DEFAULT 'ar-LY',
    ADD COLUMN IF NOT EXISTS timezone text DEFAULT 'Africa/Tripoli',
    ADD COLUMN IF NOT EXISTS logo_url text,
    ADD COLUMN IF NOT EXISTS phone text,
    ADD COLUMN IF NOT EXISTS address text,
    ADD COLUMN IF NOT EXISTS tax_rate numeric(7, 4) DEFAULT 0,
    ADD COLUMN IF NOT EXISTS receipt_header text,
    ADD COLUMN IF NOT EXISTS receipt_footer text,
    ADD COLUMN IF NOT EXISTS invoice_prefix text NOT NULL DEFAULT 'INV-',
    ADD COLUMN IF NOT EXISTS invoice_header text,
    ADD COLUMN IF NOT EXISTS invoice_footer text,
    ADD COLUMN IF NOT EXISTS show_discount_on_invoice boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS show_tax_on_invoice boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS auto_print_receipt boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS default_discount_type text NOT NULL DEFAULT 'amount',
    ADD COLUMN IF NOT EXISTS low_stock_threshold numeric(14, 3) NOT NULL DEFAULT 5,
    ADD COLUMN IF NOT EXISTS barcode_prefix text NOT NULL DEFAULT '200',
    ADD COLUMN IF NOT EXISTS session_lock_minutes integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS enabled_routes jsonb NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS theme_palette text NOT NULL DEFAULT 'slate',
    ADD COLUMN IF NOT EXISTS theme_accent text NOT NULL DEFAULT '#334155',
    ADD COLUMN IF NOT EXISTS setup_completed boolean NOT NULL DEFAULT false,
    -- The app treats this column as proof that the setup functions exist.
    ADD COLUMN IF NOT EXISTS setup_recreate_admin boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS business_activity text,
    ADD COLUMN IF NOT EXISTS color_mode text NOT NULL DEFAULT 'light',
    ADD COLUMN IF NOT EXISTS tax_enabled boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS rounding_rule text NOT NULL DEFAULT 'none',
    ADD COLUMN IF NOT EXISTS low_stock_alert_enabled boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS receipt_copies integer NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS show_sku_on_receipt boolean NOT NULL DEFAULT false;

  IF 'business_category' = ANY (v_columns) AND NOT 'business_activity' = ANY (v_columns) THEN
    UPDATE public.store_settings st
    SET business_activity = left(NULLIF(btrim(to_jsonb(st) ->> 'business_category'), ''), 60)
    WHERE true;
  END IF;

  IF 'show_barcode_on_receipt' = ANY (v_columns) AND NOT 'show_sku_on_receipt' = ANY (v_columns) THEN
    UPDATE public.store_settings st
    SET show_sku_on_receipt = COALESCE((to_jsonb(st) ->> 'show_barcode_on_receipt')::boolean, false)
    WHERE true;
  END IF;

  IF 'rounding_mode' = ANY (v_columns) AND NOT 'rounding_rule' = ANY (v_columns) THEN
    UPDATE public.store_settings st
    SET rounding_rule = CASE
      WHEN to_jsonb(st) ->> 'rounding_mode' IN ('nearest_0_5', 'nearest_0.5', '0.5', 'half') THEN 'nearest_0_5'
      WHEN to_jsonb(st) ->> 'rounding_mode' IN ('nearest_1', '1', 'nearest', 'whole') THEN 'nearest_1'
      ELSE 'none'
    END
    WHERE true;
  END IF;

  IF NOT 'tax_enabled' = ANY (v_columns) THEN
    -- The app stores tax as a 0–1 fraction.
    UPDATE public.store_settings SET tax_rate = tax_rate / 100 WHERE tax_rate > 1;
    UPDATE public.store_settings
    SET tax_enabled = true
    WHERE COALESCE(tax_rate, 0) > 0 AND show_tax_on_invoice;
  END IF;
END
$$;

UPDATE public.store_settings st
SET
  store_name = COALESCE(NULLIF(btrim(st.store_name), ''), NULLIF(btrim(to_jsonb(st) ->> 'name'), ''), 'متجر المنظومة'),
  currency_code = COALESCE(NULLIF(btrim(st.currency_code), ''), NULLIF(btrim(to_jsonb(st) ->> 'currency'), ''), 'LYD'),
  tax_rate = COALESCE(st.tax_rate, 0),
  setup_completed = COALESCE(st.setup_completed, false),
  color_mode = CASE WHEN st.color_mode IN ('light', 'dark', 'system') THEN st.color_mode ELSE 'light' END,
  receipt_copies = LEAST(5, GREATEST(1, COALESCE(st.receipt_copies, 1)))
WHERE true;

ALTER TABLE public.store_settings
  DROP CONSTRAINT IF EXISTS store_settings_theme_palette_check,
  DROP CONSTRAINT IF EXISTS store_settings_color_mode_check,
  DROP CONSTRAINT IF EXISTS store_settings_rounding_rule_check,
  DROP CONSTRAINT IF EXISTS store_settings_receipt_copies_check,
  DROP CONSTRAINT IF EXISTS store_settings_business_activity_check;

ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_theme_palette_check
    CHECK (theme_palette IN ('slate', 'emerald', 'navy', 'sand', 'crimson', 'teal', 'indigo', 'charcoal', 'custom')),
  ADD CONSTRAINT store_settings_color_mode_check
    CHECK (color_mode IN ('light', 'dark', 'system')),
  ADD CONSTRAINT store_settings_rounding_rule_check
    CHECK (rounding_rule IN ('none', 'nearest_0_5', 'nearest_1')),
  ADD CONSTRAINT store_settings_receipt_copies_check
    CHECK (receipt_copies BETWEEN 1 AND 5),
  ADD CONSTRAINT store_settings_business_activity_check
    CHECK (business_activity IS NULL OR char_length(business_activity) <= 60);

-- -----------------------------------------------------------------------------
-- Access helpers owned by this migration
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.system_actor_is_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role::text IN ('admin', 'cashier') AND is_active
  );
$$;

CREATE OR REPLACE FUNCTION public.system_actor_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role::text = 'admin' AND is_active
  );
$$;

REVOKE ALL ON FUNCTION public.system_actor_is_staff() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.system_actor_is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.system_actor_is_staff() TO authenticated;
GRANT EXECUTE ON FUNCTION public.system_actor_is_admin() TO authenticated;

-- -----------------------------------------------------------------------------
-- Immutable store snapshots
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.document_store_snapshots (
  document_type text NOT NULL,
  document_key text NOT NULL CHECK (char_length(document_key) BETWEEN 1 AND 120),
  store_snapshot jsonb NOT NULL CHECK (jsonb_typeof(store_snapshot) = 'object'),
  created_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  PRIMARY KEY (document_type, document_key)
);

ALTER TABLE public.document_store_snapshots
  DROP CONSTRAINT IF EXISTS document_store_snapshots_document_type_check,
  ADD CONSTRAINT document_store_snapshots_document_type_check
    CHECK (document_type IN ('sale', 'refund', 'payment', 'statement'));

CREATE INDEX IF NOT EXISTS document_store_snapshots_created_by_idx
  ON public.document_store_snapshots (created_by);

ALTER TABLE public.document_store_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS document_store_snapshots_staff_select ON public.document_store_snapshots;
CREATE POLICY document_store_snapshots_staff_select
  ON public.document_store_snapshots
  FOR SELECT
  TO authenticated
  USING (public.system_actor_is_staff());

-- Writes happen only through the SECURITY DEFINER functions below.
GRANT SELECT ON public.document_store_snapshots TO authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.document_store_snapshots FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.current_store_snapshot()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'store_name', COALESCE(NULLIF(btrim(st.store_name), ''), NULLIF(btrim(to_jsonb(st) ->> 'name'), ''), 'متجر المنظومة'),
    'logo_url', st.logo_url,
    'activity', st.business_activity,
    'phone', st.phone,
    'address', st.address,
    'receipt_header', st.receipt_header,
    'invoice_header', st.invoice_header,
    'receipt_footer', st.receipt_footer,
    'invoice_footer', COALESCE(NULLIF(btrim(st.invoice_footer), ''), st.receipt_footer),
    'tax_rate', CASE WHEN st.tax_enabled THEN COALESCE(st.tax_rate, 0) ELSE 0 END
  )
  FROM public.store_settings st
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.current_store_snapshot() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guard_document_snapshot()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF (to_jsonb(NEW) - 'created_by') IS DISTINCT FROM (to_jsonb(OLD) - 'created_by') THEN
    RAISE EXCEPTION 'لا يمكن تعديل هوية مستند صادر';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS document_store_snapshots_guard ON public.document_store_snapshots;
CREATE TRIGGER document_store_snapshots_guard
  BEFORE UPDATE ON public.document_store_snapshots
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_document_snapshot();

CREATE OR REPLACE FUNCTION public.capture_document_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_snapshot jsonb := public.current_store_snapshot();
BEGIN
  IF v_snapshot IS NOT NULL THEN
    INSERT INTO public.document_store_snapshots (document_type, document_key, store_snapshot, created_by)
    VALUES (
      CASE TG_TABLE_NAME WHEN 'sales' THEN 'sale' WHEN 'sale_refunds' THEN 'refund' ELSE 'payment' END,
      NEW.id::text,
      v_snapshot,
      (SELECT id FROM public.profiles WHERE id = auth.uid())
    )
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

-- Mirrors the snapshot into sales.store_snapshot on schemas that carry it.
CREATE OR REPLACE FUNCTION public.fill_sale_store_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.store_snapshot := COALESCE(public.current_store_snapshot(), NEW.store_snapshot);
  ELSE
    NEW.store_snapshot := OLD.store_snapshot;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['sales', 'sale_refunds', 'payments'] LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', v_table || '_capture_snapshot', v_table);
      EXECUTE format(
        'CREATE TRIGGER %I AFTER INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.capture_document_snapshot()',
        v_table || '_capture_snapshot', v_table
      );
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'sales'
      AND column_name = 'store_snapshot' AND data_type = 'jsonb'
  ) THEN
    DROP TRIGGER IF EXISTS sales_fill_store_snapshot ON public.sales;
    CREATE TRIGGER sales_fill_store_snapshot
      BEFORE INSERT OR UPDATE ON public.sales
      FOR EACH ROW EXECUTE FUNCTION public.fill_sale_store_snapshot();
  END IF;

  -- Keep identities already frozen by migration 013.
  IF to_regclass('public.invoice_identity_snapshots') IS NOT NULL THEN
    INSERT INTO public.document_store_snapshots (document_type, document_key, store_snapshot, created_at)
    SELECT 'sale', s.sale_id::text, jsonb_build_object(
      'store_name', s.store_name,
      'logo_url', s.logo_url,
      'phone', s.phone,
      'address', s.address,
      'invoice_footer', s.invoice_footer
    ), s.created_at
    FROM public.invoice_identity_snapshots s
    ON CONFLICT DO NOTHING;
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.freeze_document_snapshot(p_document_type text, p_document_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_snapshot jsonb;
BEGIN
  IF NOT public.system_actor_is_staff() THEN
    RAISE EXCEPTION 'غير مصرح';
  END IF;

  IF COALESCE(p_document_type, '') NOT IN ('sale', 'refund', 'payment', 'statement')
     OR char_length(COALESCE(p_document_key, '')) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'بيانات المستند غير صالحة';
  END IF;

  SELECT store_snapshot INTO v_snapshot
  FROM public.document_store_snapshots
  WHERE document_type = p_document_type AND document_key = p_document_key;
  IF v_snapshot IS NOT NULL THEN
    RETURN v_snapshot;
  END IF;

  v_snapshot := public.current_store_snapshot();
  IF v_snapshot IS NULL THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.document_store_snapshots (document_type, document_key, store_snapshot, created_by)
  VALUES (p_document_type, p_document_key, v_snapshot, auth.uid())
  ON CONFLICT DO NOTHING;

  SELECT store_snapshot INTO v_snapshot
  FROM public.document_store_snapshots
  WHERE document_type = p_document_type AND document_key = p_document_key;

  RETURN v_snapshot;
END;
$$;

REVOKE ALL ON FUNCTION public.freeze_document_snapshot(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freeze_document_snapshot(text, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- Setup lifecycle
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.system_reset_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL,
  keep_profiles boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);

ALTER TABLE public.system_reset_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.system_reset_log FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_setup_status()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'setup_completed', COALESCE((SELECT setup_completed FROM public.store_settings LIMIT 1), false),
    'recreate_admin', COALESCE((SELECT setup_recreate_admin FROM public.store_settings LIMIT 1), false),
    'has_admin', EXISTS (SELECT 1 FROM public.profiles WHERE role::text = 'admin' AND is_active)
  );
$$;

REVOKE ALL ON FUNCTION public.get_setup_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_setup_status() TO anon, authenticated, service_role;

-- Applies only the keys that exist as columns, for both live and repo schemas.
CREATE OR REPLACE FUNCTION public.patch_store_settings(p_values jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_values jsonb := p_values;
  v_assignments text;
BEGIN
  IF p_values ? 'store_name' THEN
    v_values := v_values || jsonb_build_object('name', p_values -> 'store_name');
  END IF;
  IF p_values ? 'currency_code' THEN
    v_values := v_values || jsonb_build_object('currency', p_values -> 'currency_code');
  END IF;
  IF p_values ? 'business_activity' THEN
    v_values := v_values || jsonb_build_object('business_category', COALESCE(p_values ->> 'business_activity', ''));
  END IF;

  SELECT string_agg(format('%1$I = r.%1$I', c.column_name), ', ')
    INTO v_assignments
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND c.table_name = 'store_settings'
    AND v_values ? c.column_name::text;

  IF v_assignments IS NOT NULL THEN
    EXECUTE format(
      'UPDATE public.store_settings st SET %s FROM jsonb_populate_record(NULL::public.store_settings, $1) r WHERE true',
      v_assignments
    ) USING v_values;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.patch_store_settings(jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.complete_store_setup(p_admin_id uuid, p_values jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_completed boolean;
  v_has_admin boolean;
  v_name text := btrim(COALESCE(p_values ->> 'store_name', ''));
  v_currency text := upper(btrim(COALESCE(p_values ->> 'currency_code', '')));
  v_claims text := current_setting('request.jwt.claims', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('manzuma.setup'));

  SELECT COALESCE(setup_completed, false) INTO v_completed FROM public.store_settings LIMIT 1 FOR UPDATE;
  IF v_completed IS NULL THEN
    RAISE EXCEPTION 'سجل إعدادات المتجر غير موجود';
  END IF;
  IF v_completed THEN
    RAISE EXCEPTION 'تم إكمال الإعداد مسبقًا';
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE role::text = 'admin' AND is_active) INTO v_has_admin;

  IF auth.uid() IS NOT NULL THEN
    IF p_admin_id IS DISTINCT FROM auth.uid() OR (v_has_admin AND NOT public.system_actor_is_admin()) THEN
      RAISE EXCEPTION 'هذه العملية متاحة للمدير فقط';
    END IF;
  ELSIF COALESCE(auth.role(), 'service_role') <> 'service_role' THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول';
  END IF;

  IF char_length(v_name) NOT BETWEEN 2 AND 80 OR v_currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'بيانات المحل غير صالحة';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_admin_id AND is_active) THEN
    RAISE EXCEPTION 'حساب المدير غير موجود';
  END IF;

  -- Privilege triggers on profiles allow a role change only without a caller.
  -- The checks above have already authorized this one-time promotion.
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  UPDATE public.profiles SET role = 'admin' WHERE id = p_admin_id AND role::text <> 'admin';
  PERFORM set_config('request.jwt.claims', COALESCE(v_claims, ''), true);
  PERFORM set_config('request.jwt.claim.sub', COALESCE(v_sub, ''), true);

  PERFORM public.patch_store_settings(jsonb_build_object(
    'store_name', v_name,
    'business_activity', NULLIF(btrim(COALESCE(p_values ->> 'business_activity', '')), ''),
    'phone', NULLIF(btrim(COALESCE(p_values ->> 'phone', '')), ''),
    'address', NULLIF(btrim(COALESCE(p_values ->> 'address', '')), ''),
    'currency_code', v_currency,
    'logo_url', NULLIF(btrim(COALESCE(p_values ->> 'logo_url', '')), ''),
    'receipt_header', NULL,
    'setup_completed', true,
    'setup_recreate_admin', false
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.complete_store_setup(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_store_setup(uuid, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reset_system(p_confirmation text, p_keep_profiles boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_sequence text;
  v_tables text;
BEGIN
  IF v_actor IS NULL OR NOT public.system_actor_is_admin() THEN
    RAISE EXCEPTION 'هذه العملية متاحة للمدير فقط';
  END IF;

  IF btrim(COALESCE(p_confirmation, '')) <> 'تصفير' THEN
    RAISE EXCEPTION 'كلمة التأكيد غير صحيحة';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('manzuma.setup'));

  -- Business tables plus any table that depends on them through a foreign key.
  WITH RECURSIVE targets(rel) AS (
    SELECT to_regclass('public.' || t)::oid
    FROM unnest(ARRAY[
      'document_store_snapshots', 'invoice_identity_snapshots', 'sale_idempotency_keys',
      'sale_refund_items', 'sale_refunds', 'payments', 'stock_movements', 'expenses',
      'sale_items', 'sales', 'purchase_items', 'purchases', 'shifts',
      'products', 'categories', 'customers', 'suppliers'
    ]) AS t
    WHERE to_regclass('public.' || t) IS NOT NULL
    UNION
    SELECT fk.conrelid
    FROM pg_constraint fk
    JOIN targets ON fk.confrelid = targets.rel
    WHERE fk.contype = 'f'
  )
  SELECT string_agg(rel::regclass::text, ', ') INTO v_tables FROM targets;

  IF v_tables ~ '(^|, )(public\.)?(profiles|store_settings|system_reset_log)(,|$)' OR v_tables ~ '(^|, )[a-z_]+\.' THEN
    RAISE EXCEPTION 'يوجد جدول محمي مرتبط ببيانات التشغيل';
  END IF;

  EXECUTE 'TRUNCATE TABLE ' || v_tables || ' RESTART IDENTITY';

  FOR v_sequence IN
    SELECT sequencename FROM pg_sequences
    WHERE schemaname = 'public'
      AND sequencename ~ '(invoice|refund|sale|purchase|receipt)'
  LOOP
    EXECUTE format('ALTER SEQUENCE public.%I RESTART', v_sequence);
  END LOOP;

  IF NOT p_keep_profiles THEN
    -- The acting admin stays active only to authorize the replacement account.
    UPDATE public.profiles SET is_active = false WHERE id <> v_actor;
  END IF;

  PERFORM public.patch_store_settings(jsonb_build_object(
    'store_name', 'متجر المنظومة',
    'business_activity', NULL,
    'logo_url', NULL,
    'phone', NULL,
    'address', NULL,
    'currency_code', 'LYD',
    'tax_rate', 0,
    'tax_enabled', false,
    'rounding_rule', 'none',
    'low_stock_alert_enabled', false,
    'low_stock_threshold', 5,
    'receipt_copies', 1,
    'show_sku_on_receipt', false,
    'receipt_header', NULL,
    'receipt_footer', 'شكرًا لتعاملكم معنا',
    'invoice_header', NULL,
    'invoice_footer', NULL,
    'invoice_prefix', 'INV-',
    'barcode_prefix', '200',
    'show_discount_on_invoice', true,
    'show_tax_on_invoice', false,
    'auto_print_receipt', true,
    'session_lock_minutes', 0,
    'enabled_routes', '{}'::jsonb,
    'hardware_config', '{}'::jsonb,
    'theme_palette', 'slate',
    'theme_accent', '#334155',
    'color_mode', 'light',
    'setup_completed', false,
    'setup_recreate_admin', NOT p_keep_profiles
  ));

  INSERT INTO public.system_reset_log (actor_id, keep_profiles) VALUES (v_actor, p_keep_profiles);

  RETURN jsonb_build_object('ok', true, 'keep_profiles', p_keep_profiles);
END;
$$;

REVOKE ALL ON FUNCTION public.reset_system(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_system(text, boolean) TO authenticated;

-- -----------------------------------------------------------------------------
-- Logo storage
-- -----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public)
VALUES ('store-assets', 'store-assets', true)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'store_assets_public_read') THEN
    CREATE POLICY store_assets_public_read ON storage.objects
      FOR SELECT TO public USING (bucket_id = 'store-assets');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'store_assets_admin_write') THEN
    CREATE POLICY store_assets_admin_write ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'store-assets' AND public.system_actor_is_admin());
  END IF;
END
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
