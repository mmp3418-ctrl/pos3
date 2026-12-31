-- Idempotent sync for operations recorded offline.
-- Requires migration 019 (signed-in sessions). Works on the repository schema
-- and on the older live schema. Sales, refunds, payments, stock adjustments and
-- shift closing still run through the existing functions.
-- Safe to re-run. Rollback: supabase/rollback/021_offline_sync_rollback.sql

BEGIN;

DO $$
BEGIN
  IF to_regnamespace('pos_private') IS NULL THEN
    RAISE EXCEPTION 'Run 019_pos_user_sessions.sql before 021_offline_sync.sql';
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- Deduplication keys
-- -----------------------------------------------------------------------------

DO $$
DECLARE
  v_table text;
  v_column text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['products', 'customers', 'expenses', 'shifts', 'sales'] LOOP
    v_column := CASE WHEN v_table = 'sales' THEN 'idempotency_key' ELSE 'client_sync_id' END;
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS %I text', v_table, v_column);
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON public.%I (%I)', v_table || '_' || v_column || '_sync_key', v_table, v_column);
  END LOOP;
END
$$;

ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS store_snapshot jsonb;

-- One row per applied operation; a repeated key returns the stored result.
CREATE TABLE IF NOT EXISTS pos_private.sync_operations (
  operation_key text PRIMARY KEY CHECK (char_length(operation_key) BETWEEN 8 AND 100),
  kind text NOT NULL,
  actor_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  result jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sync_operations_actor_idx ON pos_private.sync_operations (actor_id);
REVOKE ALL ON pos_private.sync_operations FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Helpers that adapt to the columns and parameters present
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION pos_private.sync_actor(p_admin_only boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid();
  v_role text;
BEGIN
  SELECT role::text INTO v_role FROM public.profiles WHERE id = v_user AND is_active;
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لمزامنة البيانات' USING ERRCODE = '28000';
  END IF;
  IF p_admin_only AND v_role <> 'admin' THEN
    RAISE EXCEPTION 'هذه العملية متاحة للمدير فقط' USING ERRCODE = '42501';
  END IF;
  RETURN v_user;
END;
$$;

CREATE OR REPLACE FUNCTION pos_private.sync_is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_active AND role::text = 'admin');
$$;

-- Device clocks are trusted only within the last 30 days.
CREATE OR REPLACE FUNCTION pos_private.sync_time(p_at timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN p_at IS NULL OR p_at > now() OR p_at < now() - interval '30 days' THEN now() ELSE p_at END;
$$;

-- Inserts the keys of p_values that exist as columns.
CREATE OR REPLACE FUNCTION pos_private.sync_insert(p_table text, p_values jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_columns text;
  v_row jsonb;
BEGIN
  SELECT string_agg(format('%I', attname), ', ') INTO v_columns
  FROM pg_attribute
  WHERE attrelid = format('public.%I', p_table)::regclass AND attnum > 0 AND NOT attisdropped
    AND attgenerated = '' AND p_values ? attname::text;
  EXECUTE format(
    'INSERT INTO public.%1$I AS t (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I, $1) RETURNING to_jsonb(t)',
    p_table, v_columns
  ) INTO v_row USING p_values;
  RETURN v_row;
END;
$$;

-- Updates the keys of p_values that exist as columns.
CREATE OR REPLACE FUNCTION pos_private.sync_update(p_table text, p_id uuid, p_values jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_columns text;
  v_row jsonb;
BEGIN
  SELECT string_agg(format('%I', attname), ', ') INTO v_columns
  FROM pg_attribute
  WHERE attrelid = format('public.%I', p_table)::regclass AND attnum > 0 AND NOT attisdropped
    AND attgenerated = '' AND attname <> 'id' AND p_values ? attname::text;
  IF v_columns IS NULL THEN
    EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE id = $1', p_table) INTO v_row USING p_id;
  ELSE
    EXECUTE format(
      'UPDATE public.%1$I t SET (%2$s) = (SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I, $1)) WHERE t.id = $2 RETURNING to_jsonb(t)',
      p_table, v_columns
    ) INTO v_row USING p_values, p_id;
  END IF;
  RETURN v_row;
END;
$$;

-- Calls an existing function by parameter name, whatever its parameter types.
CREATE OR REPLACE FUNCTION pos_private.sync_call(p_function text, p_args jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_fn record;
  v_args text;
  v_result jsonb;
BEGIN
  SELECT p.oid, p.proargnames, p.proargtypes::oid[] AS types, p.pronargs, p.pronargdefaults, p.proretset
  INTO v_fn
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname = p_function
    AND (p.proargnames)[1:p.pronargs - p.pronargdefaults] <@ ARRAY(SELECT jsonb_object_keys(p_args))
  ORDER BY (SELECT count(*) FROM unnest(p.proargnames) n WHERE p_args ? n) DESC
  LIMIT 1;
  IF v_fn.oid IS NULL THEN
    RAISE EXCEPTION 'الدالة % غير متاحة في قاعدة البيانات', p_function;
  END IF;

  SELECT string_agg(format('%1$I => %2$s::%3$s', n, CASE
      WHEN t IN ('jsonb'::regtype, 'json'::regtype) THEN format('($1 -> %L)', n)
      ELSE format('($1 ->> %L)', n) END, format_type(t, NULL)), ', ')
  INTO v_args
  FROM unnest(v_fn.proargnames, v_fn.types) AS a(n, t)
  WHERE p_args ? n;

  EXECUTE format('SELECT to_jsonb(r) FROM public.%I(%s) r LIMIT 1', p_function, v_args) INTO v_result USING p_args;
  IF jsonb_typeof(v_result) = 'object' AND (v_result ->> 'ok') = 'false' THEN
    RAISE EXCEPTION '%', COALESCE(v_result ->> 'error', v_result ->> 'message', 'رفضت قاعدة البيانات العملية');
  END IF;
  RETURN CASE WHEN jsonb_typeof(v_result) = 'object' THEN v_result ELSE jsonb_build_object('value', v_result) END;
END;
$$;

-- Serializes calls with the same key and returns an earlier result.
CREATE OR REPLACE FUNCTION pos_private.sync_claim(p_key text, p_kind text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := pos_private.sync_actor();
  v_done pos_private.sync_operations;
BEGIN
  IF char_length(COALESCE(p_key, '')) NOT BETWEEN 8 AND 100 THEN
    RAISE EXCEPTION 'مفتاح المزامنة غير صالح';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('manzuma.sync.' || p_key, 0));
  SELECT * INTO v_done FROM pos_private.sync_operations WHERE operation_key = p_key;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_done.kind <> p_kind OR (v_done.actor_id <> v_user AND NOT pos_private.sync_is_admin()) THEN
    RAISE EXCEPTION 'مفتاح المزامنة مستخدم لعملية أخرى' USING ERRCODE = '42501';
  END IF;
  RETURN v_done.result;
END;
$$;

CREATE OR REPLACE FUNCTION pos_private.sync_record(p_key text, p_kind text, p_result jsonb)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO pos_private.sync_operations (operation_key, kind, actor_id, result)
  VALUES (p_key, p_kind, auth.uid(), COALESCE(p_result, '{}'::jsonb))
  RETURNING result;
$$;

CREATE OR REPLACE FUNCTION pos_private.sync_owner(p_row jsonb)
RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(p_row ->> 'cashier_id', p_row ->> 'user_id', p_row ->> 'opened_by', p_row ->> 'created_by')::uuid;
$$;

-- -----------------------------------------------------------------------------
-- Shifts
-- -----------------------------------------------------------------------------

-- Opens or closes a shift identified by its client key. p_shift_id names a
-- shift that was opened before this migration.
CREATE OR REPLACE FUNCTION public.upsert_shift_sync(
  p_client_sync_id text,
  p_shift_id uuid,
  p_status text,
  p_opening_cash numeric DEFAULT 0,
  p_closing_cash numeric DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_occurred_at timestamptz DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := pos_private.sync_actor();
  v_admin boolean := pos_private.sync_is_admin();
  v_shift jsonb;
  v_id uuid;
  v_at timestamptz := pos_private.sync_time(p_occurred_at);
  v_notes text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  v_result jsonb;
BEGIN
  IF char_length(COALESCE(p_client_sync_id, '')) NOT BETWEEN 8 AND 100 OR p_status NOT IN ('open', 'closed') THEN
    RAISE EXCEPTION 'بيانات الوردية غير صالحة';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('manzuma.shift.' || v_user::text, 0));

  SELECT to_jsonb(s) INTO v_shift FROM public.shifts s
  WHERE s.client_sync_id::text = p_client_sync_id OR s.id = p_shift_id
  LIMIT 1 FOR UPDATE;

  IF v_shift IS NOT NULL AND pos_private.sync_owner(v_shift) <> v_user AND NOT v_admin THEN
    RAISE EXCEPTION 'لا يمكن تعديل وردية مستخدم آخر' USING ERRCODE = '42501';
  END IF;

  IF p_status = 'open' THEN
    IF v_shift IS NULL THEN
      IF p_opening_cash IS NULL OR p_opening_cash < 0 THEN
        RAISE EXCEPTION 'أدخل رصيد افتتاح صالحًا';
      END IF;
      -- A shift already open on another device is reused, as the app did before.
      SELECT to_jsonb(s) INTO v_shift FROM public.shifts s
      WHERE s.status::text = 'open' AND pos_private.sync_owner(to_jsonb(s)) = v_user
      LIMIT 1 FOR UPDATE;
      IF v_shift IS NULL THEN
        v_shift := pos_private.sync_insert('shifts', jsonb_build_object(
          'id', COALESCE(p_shift_id, gen_random_uuid()), 'client_sync_id', p_client_sync_id,
          'cashier_id', v_user, 'user_id', v_user, 'opened_by', v_user,
          'status', 'open', 'opening_cash', round(p_opening_cash, 3), 'opened_at', v_at
        ));
      END IF;
    END IF;
    RETURN jsonb_build_object('shift_id', v_shift ->> 'id', 'status', v_shift ->> 'status');
  END IF;

  IF v_shift IS NULL THEN
    RAISE EXCEPTION 'الوردية غير موجودة';
  END IF;
  v_id := (v_shift ->> 'id')::uuid;
  IF v_shift ->> 'status' = 'closed' THEN
    RETURN jsonb_build_object('shift_id', v_id, 'status', 'closed');
  END IF;
  IF p_closing_cash IS NULL OR p_closing_cash < 0 THEN
    RAISE EXCEPTION 'أدخل نقد الإغلاق الفعلي';
  END IF;

  v_result := pos_private.sync_call('close_shift', jsonb_build_object(
    'p_shift_id', v_id, 'p_closing_cash', round(p_closing_cash, 3),
    'p_actual_cash', round(p_closing_cash, 3), 'p_notes', v_notes
  ));
  PERFORM pos_private.sync_update('shifts', v_id, jsonb_build_object(
    'closed_at', GREATEST(v_at, (v_shift ->> 'opened_at')::timestamptz),
    'notes', COALESCE(v_notes, v_shift ->> 'notes')
  ));
  RETURN v_result || jsonb_build_object('shift_id', v_id, 'status', 'closed');
END;
$$;

-- -----------------------------------------------------------------------------
-- Sales
-- -----------------------------------------------------------------------------

-- Stamps the key and the device time while complete_sale inserts the sale.
CREATE OR REPLACE FUNCTION pos_private.stamp_synced_sale()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_stamp jsonb := NULLIF(current_setting('pos.sync_sale', true), '')::jsonb;
BEGIN
  IF v_stamp IS NOT NULL THEN
    NEW := jsonb_populate_record(NEW, v_stamp);
  END IF;
  RETURN NEW;
END;
$$;

-- Named to run after sales_fill_store_snapshot, so the identity printed on the
-- device is the one kept.
DROP TRIGGER IF EXISTS sales_stamp_synced ON public.sales;
CREATE TRIGGER sales_stamp_synced BEFORE INSERT ON public.sales
  FOR EACH ROW EXECUTE FUNCTION pos_private.stamp_synced_sale();

CREATE OR REPLACE FUNCTION public.complete_sale_instant(
  p_idempotency_key text,
  p_shift_id uuid,
  p_discount numeric,
  p_paid_amount numeric,
  p_payment_method text,
  p_items jsonb,
  p_customer_id uuid DEFAULT NULL,
  p_store_snapshot jsonb DEFAULT NULL,
  p_occurred_at timestamptz DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_result jsonb := pos_private.sync_claim(p_idempotency_key, 'sale_complete');
  v_sale jsonb;
  v_id uuid;
  v_stamp jsonb;
  v_snapshot jsonb;
BEGIN
  IF v_result IS NOT NULL THEN
    RETURN v_result;
  END IF;
  IF COALESCE(p_payment_method, '') NOT IN ('cash', 'card', 'transfer', 'mixed') THEN
    RAISE EXCEPTION 'الدفع الفوري يقبل النقد أو البطاقة أو التحويل أو التقسيم فقط';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'يجب إضافة صنف واحد على الأقل';
  END IF;

  v_stamp := jsonb_build_object('idempotency_key', p_idempotency_key, 'created_at', pos_private.sync_time(p_occurred_at));
  IF jsonb_typeof(p_store_snapshot) = 'object' AND NULLIF(btrim(p_store_snapshot ->> 'store_name'), '') IS NOT NULL
     AND octet_length(p_store_snapshot::text) <= 20000 THEN
    SELECT jsonb_object_agg(key, value) INTO v_snapshot FROM jsonb_each(p_store_snapshot)
    WHERE key IN ('store_name', 'logo_url', 'activity', 'phone', 'address', 'receipt_header',
                  'invoice_header', 'receipt_footer', 'invoice_footer', 'tax_rate');
    v_stamp := v_stamp || jsonb_build_object('store_snapshot', v_snapshot);
  ELSIF to_regprocedure('public.current_store_snapshot()') IS NOT NULL THEN
    EXECUTE 'SELECT public.current_store_snapshot()' INTO v_snapshot;
    IF v_snapshot IS NOT NULL THEN
      v_stamp := v_stamp || jsonb_build_object('store_snapshot', v_snapshot);
    END IF;
  END IF;

  PERFORM set_config('pos.sync_sale', v_stamp::text, true);
  v_result := pos_private.sync_call('complete_sale', jsonb_build_object(
    'p_customer_id', p_customer_id, 'p_shift_id', p_shift_id, 'p_discount', round(p_discount, 3),
    'p_paid_amount', round(p_paid_amount, 3), 'p_payment_method', p_payment_method, 'p_items', p_items
  ));
  PERFORM set_config('pos.sync_sale', '', true);

  SELECT to_jsonb(s) INTO v_sale FROM public.sales s WHERE s.idempotency_key::text = p_idempotency_key;
  IF v_sale IS NULL THEN
    RAISE EXCEPTION 'تعذر تسجيل الفاتورة';
  END IF;
  -- Raising here rolls the sale back when prices changed on the server.
  IF round((v_sale ->> 'total')::numeric, 3) <> round(p_paid_amount, 3) THEN
    RAISE EXCEPTION 'إجمالي الفاتورة في قاعدة البيانات لا يطابق المبلغ المحصّل';
  END IF;
  v_id := (v_sale ->> 'id')::uuid;

  IF v_snapshot IS NOT NULL AND to_regclass('public.document_store_snapshots') IS NOT NULL THEN
    DELETE FROM public.document_store_snapshots WHERE document_type = 'sale' AND document_key = v_id::text;
    INSERT INTO public.document_store_snapshots (document_type, document_key, store_snapshot, created_by)
    VALUES ('sale', v_id::text, v_snapshot, auth.uid());
  END IF;

  RETURN pos_private.sync_record(p_idempotency_key, 'sale_complete', jsonb_build_object(
    'sale_id', v_id, 'invoice_number', v_sale ->> 'invoice_number',
    'subtotal', v_sale -> 'subtotal', 'discount', v_sale -> 'discount', 'total', v_sale -> 'total',
    'paid_amount', v_sale -> 'paid_amount',
    'remaining_amount', GREATEST((v_sale ->> 'total')::numeric - (v_sale ->> 'paid_amount')::numeric, 0),
    'status', CASE WHEN v_sale ->> 'status' = 'completed' THEN 'paid' ELSE v_sale ->> 'status' END,
    'payment_method', v_sale ->> 'payment_method'
  ));
END;
$$;

-- -----------------------------------------------------------------------------
-- Refunds, payments and stock adjustments
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.sync_operation(p_key text, p_kind text, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_result jsonb;
  v_type text;
  v_items jsonb;
BEGIN
  -- Lets devices learn that this migration is installed.
  IF p_kind = 'probe' THEN
    RETURN '{"ok": true}'::jsonb;
  END IF;
  v_result := pos_private.sync_claim(p_key, p_kind);
  IF v_result IS NOT NULL THEN
    RETURN v_result;
  END IF;

  CASE p_kind
  WHEN 'sale_refund' THEN
    -- Devices may know a line only by its product when the sale was made offline.
    SELECT jsonb_agg(jsonb_build_object(
      'sale_item_id', COALESCE(i.id::text, line ->> 'sale_item_id'),
      'product_id', COALESCE(i.product_id::text, line ->> 'product_id'),
      'qty', line -> 'qty'))
    INTO v_items
    FROM jsonb_array_elements(p_payload -> 'items') line
    LEFT JOIN LATERAL (
      SELECT si.id, si.product_id FROM public.sale_items si
      WHERE si.sale_id = (p_payload ->> 'sale_id')::uuid
        AND (si.id::text = line ->> 'sale_item_id' OR si.product_id::text = line ->> 'product_id')
      ORDER BY (si.id::text = line ->> 'sale_item_id') DESC LIMIT 1
    ) i ON true;
    v_result := pos_private.sync_call('refund_sale', jsonb_build_object(
      'p_sale_id', p_payload ->> 'sale_id', 'p_items', v_items,
      'p_notes', p_payload ->> 'notes', 'p_reason', p_payload ->> 'notes'));
  WHEN 'customer_payment' THEN
    v_result := pos_private.sync_call('record_customer_payment', jsonb_build_object(
      'p_customer_id', p_payload ->> 'customer_id', 'p_amount', p_payload ->> 'amount',
      'p_payment_method', p_payload ->> 'payment_method', 'p_note', p_payload ->> 'note'));
  WHEN 'stock_adjust' THEN
    PERFORM pos_private.sync_actor(true);
    v_type := p_payload ->> 'type';
    IF v_type IS NULL OR v_type NOT IN ('adjustment', 'sale_return') THEN
      RAISE EXCEPTION 'نوع حركة المخزون غير صالح';
    END IF;
    v_result := pos_private.sync_call('adjust_stock', jsonb_build_object(
      'p_product_id', p_payload ->> 'product_id',
      'p_qty_delta', p_payload ->> 'qty', 'p_qty_change', p_payload ->> 'qty',
      'p_movement_type', v_type, 'p_type', CASE WHEN v_type = 'sale_return' THEN 'return' ELSE v_type END,
      'p_notes', p_payload ->> 'notes', 'p_note', p_payload ->> 'notes'));
  ELSE
    RAISE EXCEPTION 'نوع العملية غير معروف';
  END CASE;

  RETURN pos_private.sync_record(p_key, p_kind, v_result);
END;
$$;

-- -----------------------------------------------------------------------------
-- Barcode uniqueness for products written through upsert
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION pos_private.guard_product_barcode()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.barcode := NULLIF(btrim(NEW.barcode), '');
  IF NEW.barcode IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('manzuma.barcode.' || NEW.barcode, 0));
  -- An upsert fires this trigger before resolving its conflict, so the same
  -- client key is the same product.
  IF EXISTS (
    SELECT 1 FROM public.products p
    WHERE p.barcode = NEW.barcode AND p.id <> NEW.id
      AND (NEW.client_sync_id IS NULL OR p.client_sync_id IS DISTINCT FROM NEW.client_sync_id)
  ) THEN
    RAISE EXCEPTION 'هذا الباركود مستخدم لصنف آخر' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS products_guard_barcode ON public.products;
CREATE TRIGGER products_guard_barcode BEFORE INSERT OR UPDATE OF barcode ON public.products
  FOR EACH ROW EXECUTE FUNCTION pos_private.guard_product_barcode();

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pos_private FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION
  public.upsert_shift_sync(text, uuid, text, numeric, numeric, text, timestamptz),
  public.complete_sale_instant(text, uuid, numeric, numeric, text, jsonb, uuid, jsonb, timestamptz),
  public.sync_operation(text, text, jsonb)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.upsert_shift_sync(text, uuid, text, numeric, numeric, text, timestamptz),
  public.complete_sale_instant(text, uuid, numeric, numeric, text, jsonb, uuid, jsonb, timestamptz),
  public.sync_operation(text, text, jsonb)
TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
