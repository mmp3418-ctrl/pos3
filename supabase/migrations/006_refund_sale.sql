-- Atomic sale refunds with item-level quantities.
-- Safe to re-run. Does not mutate original sale totals.

DO $$
BEGIN
  ALTER TYPE public.document_status ADD VALUE IF NOT EXISTS 'partial_refund';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE SEQUENCE IF NOT EXISTS public.sale_refund_seq;

CREATE TABLE IF NOT EXISTS public.sale_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid NOT NULL REFERENCES public.sales (id) ON DELETE RESTRICT,
  refund_number text NOT NULL,
  subtotal numeric(14, 3) NOT NULL CHECK (subtotal >= 0),
  discount numeric(14, 3) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total numeric(14, 3) NOT NULL CHECK (total >= 0),
  cash_refund numeric(14, 3) NOT NULL DEFAULT 0 CHECK (cash_refund >= 0),
  debt_reduction numeric(14, 3) NOT NULL DEFAULT 0 CHECK (debt_reduction >= 0),
  notes text,
  created_by uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT sale_refunds_number_unique UNIQUE (refund_number),
  CONSTRAINT sale_refunds_discount_not_above_subtotal CHECK (discount <= subtotal),
  CONSTRAINT sale_refunds_total_matches CHECK (total = subtotal - discount),
  CONSTRAINT sale_refunds_split_matches CHECK (cash_refund + debt_reduction = total)
);

CREATE TABLE IF NOT EXISTS public.sale_refund_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  refund_id uuid NOT NULL REFERENCES public.sale_refunds (id) ON DELETE CASCADE,
  sale_item_id uuid NOT NULL REFERENCES public.sale_items (id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products (id) ON DELETE RESTRICT,
  qty numeric(14, 3) NOT NULL CHECK (qty > 0),
  unit_price numeric(14, 3) NOT NULL CHECK (unit_price >= 0),
  line_total numeric(14, 3) NOT NULL CHECK (line_total >= 0),
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT sale_refund_items_line_total_matches CHECK (line_total = round(qty * unit_price, 3))
);

CREATE INDEX IF NOT EXISTS sale_refunds_sale_id_idx ON public.sale_refunds (sale_id);
CREATE INDEX IF NOT EXISTS sale_refund_items_refund_id_idx ON public.sale_refund_items (refund_id);
CREATE INDEX IF NOT EXISTS sale_refund_items_sale_item_id_idx ON public.sale_refund_items (sale_item_id);

ALTER TABLE public.sale_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_refund_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sale_refunds_admin_all ON public.sale_refunds;
CREATE POLICY sale_refunds_admin_all
  ON public.sale_refunds
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS sale_refunds_cashier_select_own ON public.sale_refunds;
CREATE POLICY sale_refunds_cashier_select_own
  ON public.sale_refunds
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

DROP POLICY IF EXISTS sale_refund_items_admin_all ON public.sale_refund_items;
CREATE POLICY sale_refund_items_admin_all
  ON public.sale_refund_items
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS sale_refund_items_cashier_select_own ON public.sale_refund_items;
CREATE POLICY sale_refund_items_cashier_select_own
  ON public.sale_refund_items
  FOR SELECT
  TO authenticated
  USING (
    public.is_staff()
    AND EXISTS (
      SELECT 1
      FROM public.sale_refunds
      JOIN public.sales ON sales.id = sale_refunds.sale_id
      WHERE sale_refunds.id = refund_id
        AND sales.cashier_id = auth.uid()
    )
  );

CREATE OR REPLACE FUNCTION public.refund_sale(
  p_sale_id uuid,
  p_items jsonb,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_role public.user_role;
  v_sale public.sales%ROWTYPE;
  v_item jsonb;
  v_sale_item public.sale_items%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_sale_item_id uuid;
  v_qty numeric(14, 3);
  v_refunded_qty numeric(14, 3);
  v_line_total numeric(14, 3);
  v_subtotal numeric(14, 3) := 0;
  v_discount numeric(14, 3) := 0;
  v_total numeric(14, 3) := 0;
  v_prev_refunded_total numeric(14, 3) := 0;
  v_prev_cash_refund numeric(14, 3) := 0;
  v_prev_debt_reduction numeric(14, 3) := 0;
  v_remaining_value numeric(14, 3);
  v_open_debt numeric(14, 3);
  v_open_cash numeric(14, 3);
  v_debt_reduction numeric(14, 3);
  v_cash_refund numeric(14, 3);
  v_refund_id uuid;
  v_refund_number text;
  v_all_returned boolean := true;
  v_stock_before numeric(14, 3);
  v_needed record;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لإتمام المرتجع';
  END IF;

  SELECT role
    INTO v_role
  FROM public.profiles
  WHERE id = v_user_id
    AND is_active = true;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'الحساب غير مفعّل أو غير موجود';
  END IF;

  IF p_sale_id IS NULL THEN
    RAISE EXCEPTION 'يجب تحديد الفاتورة';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'يجب تحديد صنف واحد على الأقل للمرتجع';
  END IF;

  SELECT *
    INTO v_sale
  FROM public.sales
  WHERE id = p_sale_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الفاتورة غير موجودة';
  END IF;

  IF v_role = 'cashier' AND v_sale.cashier_id <> v_user_id THEN
    RAISE EXCEPTION 'لا يمكن إرجاع فاتورة مستخدم آخر';
  END IF;

  IF v_sale.status IN ('void', 'refunded', 'draft') THEN
    RAISE EXCEPTION 'لا يمكن إرجاع هذه الفاتورة في حالتها الحالية';
  END IF;

  DROP TABLE IF EXISTS tmp_refund_sale_items;
  CREATE TEMP TABLE tmp_refund_sale_items (
    sale_item_id uuid PRIMARY KEY,
    product_id uuid NOT NULL,
    qty numeric(14, 3) NOT NULL,
    unit_price numeric(14, 3) NOT NULL,
    line_total numeric(14, 3) NOT NULL
  ) ON COMMIT DROP;

  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(p_items)
  LOOP
    BEGIN
      v_sale_item_id := (v_item ->> 'sale_item_id')::uuid;
      v_qty := round((v_item ->> 'qty')::numeric, 3);
    EXCEPTION
      WHEN others THEN
        RAISE EXCEPTION 'بيانات أصناف المرتجع غير صالحة';
    END;

    IF v_sale_item_id IS NULL OR v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'كمية المرتجع يجب أن تكون أكبر من صفر';
    END IF;

    SELECT *
      INTO v_sale_item
    FROM public.sale_items
    WHERE id = v_sale_item_id
      AND sale_id = v_sale.id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'بند الفاتورة غير موجود';
    END IF;

    SELECT coalesce(sum(qty), 0)
      INTO v_refunded_qty
    FROM public.sale_refund_items
    WHERE sale_item_id = v_sale_item.id;

    IF v_qty > round(v_sale_item.qty - v_refunded_qty, 3) THEN
      RAISE EXCEPTION 'كمية المرتجع تتجاوز الكمية المتبقية القابلة للإرجاع';
    END IF;

    v_line_total := round(v_qty * v_sale_item.unit_price, 3);

    INSERT INTO tmp_refund_sale_items (sale_item_id, product_id, qty, unit_price, line_total)
    VALUES (v_sale_item.id, v_sale_item.product_id, v_qty, v_sale_item.unit_price, v_line_total)
    ON CONFLICT (sale_item_id) DO UPDATE
      SET qty = tmp_refund_sale_items.qty + EXCLUDED.qty,
          line_total = round((tmp_refund_sale_items.qty + EXCLUDED.qty) * tmp_refund_sale_items.unit_price, 3);

    SELECT qty
      INTO v_qty
    FROM tmp_refund_sale_items
    WHERE sale_item_id = v_sale_item.id;

    IF v_qty > round(v_sale_item.qty - v_refunded_qty, 3) THEN
      RAISE EXCEPTION 'كمية المرتجع تتجاوز الكمية المتبقية القابلة للإرجاع';
    END IF;
  END LOOP;

  SELECT coalesce(sum(line_total), 0)
    INTO v_subtotal
  FROM tmp_refund_sale_items;

  v_subtotal := round(v_subtotal, 3);

  IF v_sale.subtotal > 0 THEN
    v_discount := round(v_sale.discount * v_subtotal / v_sale.subtotal, 3);
  END IF;

  IF v_discount > v_subtotal THEN
    v_discount := v_subtotal;
  END IF;

  v_total := round(v_subtotal - v_discount, 3);

  SELECT coalesce(sum(total), 0),
         coalesce(sum(cash_refund), 0),
         coalesce(sum(debt_reduction), 0)
    INTO v_prev_refunded_total, v_prev_cash_refund, v_prev_debt_reduction
  FROM public.sale_refunds
  WHERE sale_id = v_sale.id;

  v_remaining_value := round(v_sale.total - v_prev_refunded_total, 3);

  FOR v_needed IN
    SELECT si.id, si.qty AS sold_qty
    FROM public.sale_items si
    WHERE si.sale_id = v_sale.id
  LOOP
    SELECT coalesce(sum(sri.qty), 0) + coalesce((
      SELECT qty FROM tmp_refund_sale_items WHERE sale_item_id = v_needed.id
    ), 0)
      INTO v_refunded_qty
    FROM public.sale_refund_items sri
    WHERE sri.sale_item_id = v_needed.id;

    IF v_refunded_qty < v_needed.sold_qty THEN
      v_all_returned := false;
    END IF;
  END LOOP;

  IF v_all_returned THEN
    v_total := v_remaining_value;
    v_discount := round(v_subtotal - v_total, 3);
    IF v_discount < 0 THEN
      v_discount := 0;
      v_total := v_subtotal;
    END IF;
  END IF;

  IF v_total > v_remaining_value THEN
    v_total := v_remaining_value;
    v_discount := round(greatest(v_subtotal - v_total, 0), 3);
  END IF;

  IF v_total < 0 THEN
    RAISE EXCEPTION 'قيمة المرتجع غير صالحة';
  END IF;

  v_open_debt := round(v_sale.remaining_amount - v_prev_debt_reduction, 3);
  v_open_cash := round(v_sale.paid_amount - v_prev_cash_refund, 3);
  v_debt_reduction := least(v_total, greatest(v_open_debt, 0));
  v_cash_refund := round(v_total - v_debt_reduction, 3);

  IF v_cash_refund > v_open_cash THEN
    RAISE EXCEPTION 'قيمة المرتجع النقدي تتجاوز المبلغ المدفوع المتبقي';
  END IF;

  v_refund_number := 'REF-' || lpad(nextval('public.sale_refund_seq')::text, 6, '0');

  INSERT INTO public.sale_refunds (
    sale_id,
    refund_number,
    subtotal,
    discount,
    total,
    cash_refund,
    debt_reduction,
    notes,
    created_by
  )
  VALUES (
    v_sale.id,
    v_refund_number,
    v_subtotal,
    v_discount,
    v_total,
    v_cash_refund,
    v_debt_reduction,
    nullif(btrim(coalesce(p_notes, '')), ''),
    v_user_id
  )
  RETURNING id INTO v_refund_id;

  INSERT INTO public.sale_refund_items (
    refund_id,
    sale_item_id,
    product_id,
    qty,
    unit_price,
    line_total
  )
  SELECT
    v_refund_id,
    sale_item_id,
    product_id,
    qty,
    unit_price,
    line_total
  FROM tmp_refund_sale_items;

  FOR v_needed IN
    SELECT product_id, qty
    FROM tmp_refund_sale_items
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

    v_stock_before := v_product.stock_qty;

    UPDATE public.products
    SET stock_qty = stock_qty + v_needed.qty
    WHERE id = v_needed.product_id;

    INSERT INTO public.stock_movements (
      product_id,
      movement_type,
      qty,
      qty_before,
      qty_after,
      reference_type,
      reference_id,
      notes,
      created_by
    )
    VALUES (
      v_needed.product_id,
      'sale_return',
      v_needed.qty,
      v_stock_before,
      v_stock_before + v_needed.qty,
      'sale_refund',
      v_refund_id,
      'مرتجع فاتورة ' || v_sale.invoice_number,
      v_user_id
    );
  END LOOP;

  IF v_cash_refund > 0 THEN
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
      v_sale.id,
      v_sale.customer_id,
      v_cash_refund,
      v_sale.payment_method,
      'out',
      v_user_id,
      'مرتجع ' || v_refund_number
    );
  END IF;

  IF v_sale.customer_id IS NOT NULL AND v_debt_reduction > 0 THEN
    UPDATE public.customers
    SET balance = balance - v_debt_reduction
    WHERE id = v_sale.customer_id;
  END IF;

  UPDATE public.sales
  SET status = CASE WHEN v_all_returned THEN 'refunded'::public.document_status ELSE 'partial_refund'::public.document_status END
  WHERE id = v_sale.id;

  RETURN jsonb_build_object(
    'refund_id', v_refund_id,
    'refund_number', v_refund_number,
    'sale_id', v_sale.id,
    'subtotal', v_subtotal,
    'discount', v_discount,
    'total', v_total,
    'cash_refund', v_cash_refund,
    'debt_reduction', v_debt_reduction,
    'status', CASE WHEN v_all_returned THEN 'refunded' ELSE 'partial_refund' END
  );
END;
$$;

REVOKE ALL ON SEQUENCE public.sale_refund_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sale_refunds TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sale_refund_items TO authenticated;
REVOKE ALL ON FUNCTION public.refund_sale(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.refund_sale(uuid, jsonb, text) TO authenticated;
