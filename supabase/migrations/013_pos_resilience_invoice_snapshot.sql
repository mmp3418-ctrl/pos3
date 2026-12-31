-- POS idempotent checkout keys and frozen invoice identity snapshots.
-- Does not alter complete_sale, complete_sale_instant, refund_sale, or shift flows.
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS public.invoice_identity_snapshots (
  sale_id uuid PRIMARY KEY REFERENCES public.sales (id) ON DELETE CASCADE,
  invoice_number text NOT NULL,
  store_name text NOT NULL,
  logo_url text,
  phone text,
  address text,
  invoice_footer text,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT invoice_identity_snapshots_invoice_unique UNIQUE (invoice_number),
  CONSTRAINT invoice_identity_snapshots_name_not_blank CHECK (char_length(btrim(store_name)) > 0)
);

CREATE TABLE IF NOT EXISTS public.sale_idempotency_keys (
  idempotency_key uuid PRIMARY KEY,
  sale_id uuid NOT NULL REFERENCES public.sales (id) ON DELETE CASCADE,
  cashier_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT sale_idempotency_keys_sale_unique UNIQUE (sale_id)
);

CREATE INDEX IF NOT EXISTS invoice_identity_snapshots_invoice_idx
  ON public.invoice_identity_snapshots (invoice_number);
CREATE INDEX IF NOT EXISTS sale_idempotency_keys_cashier_idx
  ON public.sale_idempotency_keys (cashier_id);

ALTER TABLE public.invoice_identity_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_idempotency_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS invoice_identity_snapshots_staff_select ON public.invoice_identity_snapshots;
CREATE POLICY invoice_identity_snapshots_staff_select
  ON public.invoice_identity_snapshots
  FOR SELECT
  TO authenticated
  USING (public.is_staff());

DROP POLICY IF EXISTS invoice_identity_snapshots_staff_insert ON public.invoice_identity_snapshots;
CREATE POLICY invoice_identity_snapshots_staff_insert
  ON public.invoice_identity_snapshots
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_staff()
    AND EXISTS (
      SELECT 1
      FROM public.sales s
      WHERE s.id = sale_id
        AND (s.cashier_id = auth.uid() OR public.is_admin())
    )
  );

DROP POLICY IF EXISTS sale_idempotency_keys_staff_select ON public.sale_idempotency_keys;
CREATE POLICY sale_idempotency_keys_staff_select
  ON public.sale_idempotency_keys
  FOR SELECT
  TO authenticated
  USING (public.is_staff() AND (cashier_id = auth.uid() OR public.is_admin()));

DROP POLICY IF EXISTS sale_idempotency_keys_staff_insert ON public.sale_idempotency_keys;
CREATE POLICY sale_idempotency_keys_staff_insert
  ON public.sale_idempotency_keys
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_staff()
    AND cashier_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.sales s
      WHERE s.id = sale_id
        AND s.cashier_id = auth.uid()
    )
  );

CREATE OR REPLACE FUNCTION public.freeze_invoice_identity(p_sale_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invoice text;
  v_name text;
  v_logo text;
  v_phone text;
  v_address text;
  v_footer text;
BEGIN
  SELECT s.invoice_number
    INTO v_invoice
  FROM public.sales s
  WHERE s.id = p_sale_id;

  IF v_invoice IS NULL THEN
    RETURN;
  END IF;

  SELECT
    COALESCE(
      NULLIF(btrim(COALESCE(to_jsonb(st)->>'name', to_jsonb(st)->>'store_name')), ''),
      'متجر المنظومة'
    ),
    st.logo_url,
    st.phone,
    st.address,
    COALESCE(
      NULLIF(btrim(COALESCE(to_jsonb(st)->>'invoice_footer', '')), ''),
      st.receipt_footer
    )
    INTO v_name, v_logo, v_phone, v_address, v_footer
  FROM public.store_settings st
  LIMIT 1;

  INSERT INTO public.invoice_identity_snapshots (
    sale_id,
    invoice_number,
    store_name,
    logo_url,
    phone,
    address,
    invoice_footer
  )
  VALUES (
    p_sale_id,
    v_invoice,
    COALESCE(v_name, 'متجر المنظومة'),
    v_logo,
    v_phone,
    v_address,
    v_footer
  )
  ON CONFLICT (sale_id) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_sale_instant_keyed(
  p_shift_id uuid,
  p_discount numeric,
  p_payment_method public.payment_method,
  p_items jsonb,
  p_idempotency_key uuid,
  p_customer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_existing uuid;
  v_sale public.sales%ROWTYPE;
  v_result jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول';
  END IF;

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'مفتاح منع التكرار مطلوب';
  END IF;

  SELECT sale_id
    INTO v_existing
  FROM public.sale_idempotency_keys
  WHERE idempotency_key = p_idempotency_key;

  IF v_existing IS NOT NULL THEN
    SELECT * INTO v_sale FROM public.sales WHERE id = v_existing;
    RETURN jsonb_build_object(
      'sale_id', v_sale.id,
      'invoice_number', v_sale.invoice_number,
      'subtotal', v_sale.subtotal,
      'discount', v_sale.discount,
      'total', v_sale.total,
      'paid_amount', v_sale.paid_amount,
      'remaining_amount', v_sale.remaining_amount,
      'status', v_sale.status,
      'payment_method', v_sale.payment_method
    );
  END IF;

  v_result := public.complete_sale_instant(
    p_shift_id,
    p_discount,
    p_payment_method,
    p_items,
    p_customer_id
  );

  INSERT INTO public.sale_idempotency_keys (idempotency_key, sale_id, cashier_id)
  VALUES (p_idempotency_key, (v_result ->> 'sale_id')::uuid, v_user_id);

  PERFORM public.freeze_invoice_identity((v_result ->> 'sale_id')::uuid);

  SELECT invoice_number
    INTO v_sale.invoice_number
  FROM public.sales
  WHERE id = (v_result ->> 'sale_id')::uuid;

  IF v_sale.invoice_number IS NOT NULL THEN
    v_result := jsonb_set(v_result, '{invoice_number}', to_jsonb(v_sale.invoice_number));
    UPDATE public.invoice_identity_snapshots
      SET invoice_number = v_sale.invoice_number
    WHERE sale_id = (v_result ->> 'sale_id')::uuid;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.freeze_invoice_identity(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freeze_invoice_identity(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.complete_sale_instant_keyed(uuid, numeric, public.payment_method, jsonb, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_sale_instant_keyed(uuid, numeric, public.payment_method, jsonb, uuid, uuid) TO authenticated;
