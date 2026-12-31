-- Instant paid checkout wrapper and optional wholesale price.
-- Safe to re-run. Live databases may already contain some of these columns.

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS wholesale_price numeric(14, 3) NOT NULL DEFAULT 0;

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS auto_print_receipt boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS default_discount_type text NOT NULL DEFAULT 'amount',
  ADD COLUMN IF NOT EXISTS low_stock_threshold numeric(14, 3) NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS barcode_prefix text NOT NULL DEFAULT '200';

CREATE OR REPLACE FUNCTION public.complete_sale_instant(
  p_shift_id uuid,
  p_discount numeric,
  p_payment_method public.payment_method,
  p_items jsonb,
  p_customer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item jsonb;
  v_product_id uuid;
  v_qty numeric(14, 3);
  v_unit_price numeric(14, 3);
  v_subtotal numeric(14, 3) := 0;
  v_discount numeric(14, 3);
  v_total numeric(14, 3);
BEGIN
  IF p_payment_method NOT IN ('cash', 'card', 'transfer', 'mixed') THEN
    RAISE EXCEPTION 'الدفع الفوري يقبل النقد أو البطاقة أو التحويل أو التقسيم فقط';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'يجب إضافة صنف واحد على الأقل';
  END IF;

  IF p_discount IS NULL OR p_discount < 0 THEN
    RAISE EXCEPTION 'قيمة الخصم غير صالحة';
  END IF;

  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(p_items)
  LOOP
    v_product_id := (v_item ->> 'product_id')::uuid;
    v_qty := round((v_item ->> 'qty')::numeric, 3);
    v_unit_price := round((v_item ->> 'unit_price')::numeric, 3);

    PERFORM 1
    FROM public.products
    WHERE id = v_product_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'الصنف غير موجود';
    END IF;

    v_subtotal := v_subtotal + round(v_qty * v_unit_price, 3);
  END LOOP;

  v_discount := round(p_discount, 3);
  IF v_discount > v_subtotal THEN
    RAISE EXCEPTION 'الخصم لا يمكن أن يتجاوز المجموع الفرعي';
  END IF;

  v_total := round(v_subtotal - v_discount, 3);

  RETURN public.complete_sale(
    p_customer_id,
    p_shift_id,
    v_discount,
    v_total,
    p_payment_method,
    p_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.complete_sale_instant(uuid, numeric, public.payment_method, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_sale_instant(uuid, numeric, public.payment_method, jsonb, uuid) TO authenticated;
