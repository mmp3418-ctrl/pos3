-- Customer debt collection and supporting columns.
-- Safe to re-run. Does not rewrite posted invoice totals.

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT timezone('utc', now());

ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS remaining_amount numeric(14, 3);

UPDATE public.sales
SET remaining_amount = greatest(total - paid_amount, 0)
WHERE remaining_amount IS NULL;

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
WHERE direction IS NULL;

CREATE INDEX IF NOT EXISTS payments_customer_id_idx ON public.payments (customer_id);
CREATE INDEX IF NOT EXISTS customers_balance_idx ON public.customers (balance);

DROP POLICY IF EXISTS customers_staff_insert ON public.customers;
CREATE POLICY customers_staff_insert
  ON public.customers
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS customers_staff_update ON public.customers;
CREATE POLICY customers_staff_update
  ON public.customers
  FOR UPDATE
  TO authenticated
  USING (public.is_staff())
  WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS payments_staff_select_customer ON public.payments;
CREATE POLICY payments_staff_select_customer
  ON public.payments
  FOR SELECT
  TO authenticated
  USING (public.is_staff() AND customer_id IS NOT NULL);

CREATE OR REPLACE FUNCTION public.record_customer_payment(
  p_customer_id uuid,
  p_amount numeric,
  p_payment_method public.payment_method,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_role public.user_role;
  v_customer public.customers%ROWTYPE;
  v_amount numeric(14, 3);
  v_left numeric(14, 3);
  v_apply numeric(14, 3);
  v_payment_id uuid;
  v_sale public.sales%ROWTYPE;
  v_remaining_after numeric(14, 3);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لتحصيل الدفعة';
  END IF;

  SELECT role
    INTO v_role
  FROM public.profiles
  WHERE id = v_user_id
    AND is_active = true;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'الحساب غير مفعّل أو غير موجود';
  END IF;

  IF p_customer_id IS NULL THEN
    RAISE EXCEPTION 'يجب تحديد العميل';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'مبلغ التحصيل يجب أن يكون أكبر من صفر';
  END IF;

  IF p_payment_method IS NULL OR p_payment_method NOT IN ('cash', 'card', 'transfer') THEN
    RAISE EXCEPTION 'طريقة التحصيل غير صالحة';
  END IF;

  v_amount := round(p_amount, 3);

  SELECT *
    INTO v_customer
  FROM public.customers
  WHERE id = p_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'العميل غير موجود';
  END IF;

  IF v_customer.is_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'لا يمكن التحصيل من عميل غير نشط';
  END IF;

  IF v_amount > v_customer.balance THEN
    RAISE EXCEPTION 'مبلغ التحصيل يتجاوز رصيد العميل الحالي';
  END IF;

  INSERT INTO public.payments (
    sale_id,
    customer_id,
    amount,
    payment_method,
    direction,
    created_by,
    notes
  )
  VALUES (
    NULL,
    v_customer.id,
    v_amount,
    p_payment_method,
    'in',
    v_user_id,
    nullif(btrim(coalesce(p_note, '')), '')
  )
  RETURNING id INTO v_payment_id;

  UPDATE public.customers
  SET balance = balance - v_amount
  WHERE id = v_customer.id;

  v_left := v_amount;

  FOR v_sale IN
    SELECT *
    FROM public.sales
    WHERE customer_id = v_customer.id
      AND status NOT IN ('void', 'draft', 'refunded')
      AND remaining_amount > 0
    ORDER BY created_at, id
    FOR UPDATE
  LOOP
    EXIT WHEN v_left <= 0;

    v_apply := least(v_left, v_sale.remaining_amount);
    v_remaining_after := round(v_sale.remaining_amount - v_apply, 3);

    UPDATE public.sales
    SET
      paid_amount = round(paid_amount + v_apply, 3),
      remaining_amount = v_remaining_after,
      status = CASE
        WHEN v_remaining_after = 0 THEN 'paid'::public.document_status
        ELSE 'partially_paid'::public.document_status
      END
    WHERE id = v_sale.id;

    v_left := round(v_left - v_apply, 3);
  END LOOP;

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'customer_id', v_customer.id,
    'amount', v_amount,
    'balance', round(v_customer.balance - v_amount, 3),
    'payment_method', p_payment_method
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_customer_payment(uuid, numeric, public.payment_method, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_customer_payment(uuid, numeric, public.payment_method, text) TO authenticated;
