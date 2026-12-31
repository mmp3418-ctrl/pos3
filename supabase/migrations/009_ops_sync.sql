-- Operational RPCs for purchases, supplier payments, and shift close.
-- Also publishes live tables to Supabase Realtime when the publication exists.
-- Safe to re-run.

CREATE SEQUENCE IF NOT EXISTS public.purchase_invoice_seq;

CREATE OR REPLACE FUNCTION public.complete_purchase(
  p_supplier_id uuid,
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
  v_purchase_id uuid;
  v_invoice text;
  v_item jsonb;
  v_product public.products%ROWTYPE;
  v_qty numeric(14, 3);
  v_unit_cost numeric(14, 3);
  v_line numeric(14, 3);
  v_subtotal numeric(14, 3) := 0;
  v_paid numeric(14, 3);
  v_remaining numeric(14, 3);
  v_status public.document_status;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لإتمام الشراء';
  END IF;

  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'إتمام المشتريات متاح للمدير فقط';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'أضف صنفًا واحدًا على الأقل';
  END IF;

  IF p_payment_method IS NULL OR p_payment_method NOT IN ('cash', 'card', 'transfer', 'credit', 'mixed') THEN
    RAISE EXCEPTION 'طريقة دفع الشراء غير صالحة';
  END IF;

  IF p_supplier_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.suppliers WHERE id = p_supplier_id AND is_active = true
  ) THEN
    RAISE EXCEPTION 'المورد غير موجود أو غير نشط';
  END IF;

  v_invoice := 'PUR-' || lpad(nextval('public.purchase_invoice_seq')::text, 6, '0');

  INSERT INTO public.purchases (
    invoice_number,
    supplier_id,
    created_by,
    payment_method,
    status
  )
  VALUES (
    v_invoice,
    p_supplier_id,
    v_user_id,
    p_payment_method,
    'issued'
  )
  RETURNING id INTO v_purchase_id;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := round((v_item ->> 'qty')::numeric, 3);
    v_unit_cost := round((v_item ->> 'unit_cost')::numeric, 3);

    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'كمية الشراء غير صالحة';
    END IF;

    IF v_unit_cost IS NULL OR v_unit_cost < 0 THEN
      RAISE EXCEPTION 'تكلفة الشراء غير صالحة';
    END IF;

    SELECT * INTO v_product
    FROM public.products
    WHERE id = (v_item ->> 'product_id')::uuid
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'الصنف غير موجود';
    END IF;

    v_line := round(v_qty * v_unit_cost, 3);
    v_subtotal := round(v_subtotal + v_line, 3);

    INSERT INTO public.purchase_items (
      purchase_id, product_id, qty, unit_cost, line_total
    )
    VALUES (
      v_purchase_id, v_product.id, v_qty, v_unit_cost, v_line
    );

    UPDATE public.products
    SET
      stock_qty = stock_qty + v_qty,
      cost_price = v_unit_cost
    WHERE id = v_product.id;

    INSERT INTO public.stock_movements (
      product_id, movement_type, qty, qty_before, qty_after,
      reference_type, reference_id, notes, created_by
    )
    VALUES (
      v_product.id,
      'purchase',
      v_qty,
      v_product.stock_qty,
      v_product.stock_qty + v_qty,
      'purchase',
      v_purchase_id,
      'توريد مشتريات',
      v_user_id
    );
  END LOOP;

  v_paid := round(coalesce(p_paid_amount, 0), 3);
  IF v_paid < 0 OR v_paid > v_subtotal THEN
    RAISE EXCEPTION 'المبلغ المدفوع غير صالح';
  END IF;

  IF v_paid < v_subtotal AND p_supplier_id IS NULL THEN
    RAISE EXCEPTION 'الشراء الآجل يتطلب تحديد مورد';
  END IF;

  v_remaining := round(v_subtotal - v_paid, 3);
  v_status := CASE
    WHEN v_remaining = 0 THEN 'paid'::public.document_status
    WHEN v_paid = 0 THEN 'issued'::public.document_status
    ELSE 'partially_paid'::public.document_status
  END;

  UPDATE public.purchases
  SET
    subtotal = v_subtotal,
    total = v_subtotal,
    paid_amount = v_paid,
    remaining_amount = v_remaining,
    status = v_status
  WHERE id = v_purchase_id;

  IF p_supplier_id IS NOT NULL AND v_remaining > 0 THEN
    UPDATE public.suppliers
    SET balance = balance + v_remaining
    WHERE id = p_supplier_id;
  END IF;

  IF v_paid > 0 THEN
    INSERT INTO public.payments (
      purchase_id, supplier_id, amount, payment_method, direction, created_by, notes
    )
    VALUES (
      v_purchase_id, p_supplier_id, v_paid, p_payment_method, 'out', v_user_id, 'دفعة مشتريات'
    );
  END IF;

  RETURN jsonb_build_object(
    'purchase_id', v_purchase_id,
    'invoice_number', v_invoice,
    'total', v_subtotal,
    'paid_amount', v_paid,
    'remaining_amount', v_remaining
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_supplier_payment(
  p_supplier_id uuid,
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
  v_supplier public.suppliers%ROWTYPE;
  v_amount numeric(14, 3);
  v_left numeric(14, 3);
  v_apply numeric(14, 3);
  v_purchase public.purchases%ROWTYPE;
  v_remaining_after numeric(14, 3);
  v_payment_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لسداد المورد';
  END IF;

  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'سداد الموردين متاح للمدير فقط';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'مبلغ السداد يجب أن يكون أكبر من صفر';
  END IF;

  IF p_payment_method IS NULL OR p_payment_method NOT IN ('cash', 'card', 'transfer') THEN
    RAISE EXCEPTION 'طريقة السداد غير صالحة';
  END IF;

  v_amount := round(p_amount, 3);

  SELECT * INTO v_supplier
  FROM public.suppliers
  WHERE id = p_supplier_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'المورد غير موجود';
  END IF;

  IF v_amount > v_supplier.balance THEN
    RAISE EXCEPTION 'مبلغ السداد يتجاوز رصيد المورد الحالي';
  END IF;

  INSERT INTO public.payments (
    supplier_id, amount, payment_method, direction, created_by, notes
  )
  VALUES (
    v_supplier.id,
    v_amount,
    p_payment_method,
    'out',
    v_user_id,
    nullif(btrim(coalesce(p_note, '')), '')
  )
  RETURNING id INTO v_payment_id;

  UPDATE public.suppliers
  SET balance = balance - v_amount
  WHERE id = v_supplier.id;

  v_left := v_amount;

  FOR v_purchase IN
    SELECT *
    FROM public.purchases
    WHERE supplier_id = v_supplier.id
      AND remaining_amount > 0
      AND status NOT IN ('void', 'draft', 'refunded')
    ORDER BY created_at, id
    FOR UPDATE
  LOOP
    EXIT WHEN v_left <= 0;
    v_apply := least(v_left, v_purchase.remaining_amount);
    v_remaining_after := round(v_purchase.remaining_amount - v_apply, 3);

    UPDATE public.purchases
    SET
      paid_amount = round(paid_amount + v_apply, 3),
      remaining_amount = v_remaining_after,
      status = CASE
        WHEN v_remaining_after = 0 THEN 'paid'::public.document_status
        ELSE 'partially_paid'::public.document_status
      END
    WHERE id = v_purchase.id;

    v_left := round(v_left - v_apply, 3);
  END LOOP;

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'supplier_id', v_supplier.id,
    'amount', v_amount,
    'balance', round(v_supplier.balance - v_amount, 3)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.close_shift(
  p_shift_id uuid,
  p_closing_cash numeric,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_shift public.shifts%ROWTYPE;
  v_cash_sales numeric(14, 3) := 0;
  v_expenses numeric(14, 3) := 0;
  v_expected numeric(14, 3);
  v_closing numeric(14, 3);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لإغلاق الوردية';
  END IF;

  SELECT * INTO v_shift
  FROM public.shifts
  WHERE id = p_shift_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الوردية غير موجودة';
  END IF;

  IF v_shift.status <> 'open' THEN
    RAISE EXCEPTION 'الوردية مغلقة بالفعل';
  END IF;

  IF v_shift.cashier_id IS DISTINCT FROM v_user_id AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'لا يمكن إغلاق وردية مستخدم آخر';
  END IF;

  IF p_closing_cash IS NULL OR p_closing_cash < 0 THEN
    RAISE EXCEPTION 'أدخل نقد الإغلاق الفعلي';
  END IF;

  SELECT coalesce(sum(paid_amount), 0)
    INTO v_cash_sales
  FROM public.sales
  WHERE shift_id = v_shift.id
    AND status NOT IN ('void', 'draft')
    AND payment_method IN ('cash', 'mixed');

  SELECT coalesce(sum(amount), 0)
    INTO v_expenses
  FROM public.expenses
  WHERE shift_id = v_shift.id;

  v_expected := round(v_shift.opening_cash + v_cash_sales - v_expenses, 3);
  v_closing := round(p_closing_cash, 3);

  UPDATE public.shifts
  SET
    status = 'closed',
    closing_cash = v_closing,
    expected_cash = v_expected,
    closed_at = timezone('utc', now()),
    notes = nullif(btrim(coalesce(p_notes, '')), '')
  WHERE id = v_shift.id;

  RETURN jsonb_build_object(
    'shift_id', v_shift.id,
    'expected_cash', v_expected,
    'closing_cash', v_closing,
    'difference', round(v_closing - v_expected, 3)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.complete_purchase(uuid, numeric, public.payment_method, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_purchase(uuid, numeric, public.payment_method, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.record_supplier_payment(uuid, numeric, public.payment_method, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_supplier_payment(uuid, numeric, public.payment_method, text) TO authenticated;

REVOKE ALL ON FUNCTION public.close_shift(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_shift(uuid, numeric, text) TO authenticated;

DO $$
DECLARE
  v_table text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_table IN ARRAY ARRAY[
      'store_settings',
      'profiles',
      'products',
      'categories',
      'sales',
      'customers',
      'suppliers',
      'purchases',
      'shifts',
      'expenses',
      'payments'
    ]
    LOOP
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
      EXCEPTION
        WHEN duplicate_object THEN
          NULL;
      END;
    END LOOP;
  END IF;
END
$$;
