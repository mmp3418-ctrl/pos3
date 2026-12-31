-- Atomic stock adjustment / sale return for admins.
-- Safe to re-run.

CREATE OR REPLACE FUNCTION public.adjust_stock(
  p_product_id uuid,
  p_qty_delta numeric,
  p_movement_type public.stock_movement_type,
  p_notes text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_product public.products%ROWTYPE;
  v_delta numeric(14, 3);
  v_notes text;
  v_qty_after numeric(14, 3);
  v_movement_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لتعديل المخزون';
  END IF;

  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'تعديل المخزون متاح للمدير فقط';
  END IF;

  IF p_product_id IS NULL THEN
    RAISE EXCEPTION 'يجب تحديد الصنف';
  END IF;

  IF p_qty_delta IS NULL THEN
    RAISE EXCEPTION 'كمية التعديل غير صالحة';
  END IF;

  v_delta := round(p_qty_delta, 3);

  IF v_delta = 0 THEN
    RAISE EXCEPTION 'كمية التعديل يجب ألا تساوي صفرًا';
  END IF;

  IF p_movement_type IS NULL OR p_movement_type NOT IN ('adjustment', 'sale_return') THEN
    RAISE EXCEPTION 'نوع حركة المخزون غير صالح';
  END IF;

  IF p_movement_type = 'sale_return' AND v_delta < 0 THEN
    RAISE EXCEPTION 'مرتجع البيع يجب أن يزيد المخزون';
  END IF;

  v_notes := nullif(btrim(coalesce(p_notes, '')), '');
  IF v_notes IS NULL THEN
    RAISE EXCEPTION 'ملاحظة حركة المخزون مطلوبة';
  END IF;

  SELECT *
    INTO v_product
  FROM public.products
  WHERE id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الصنف غير موجود';
  END IF;

  v_qty_after := round(v_product.stock_qty + v_delta, 3);

  IF v_qty_after < 0 THEN
    RAISE EXCEPTION 'المخزون غير كافٍ للصنف: %', v_product.name;
  END IF;

  UPDATE public.products
  SET stock_qty = v_qty_after
  WHERE id = v_product.id
    AND stock_qty = v_product.stock_qty;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'تعذر تحديث المخزون بسبب تعارض متزامن';
  END IF;

  INSERT INTO public.stock_movements (
    product_id,
    movement_type,
    qty,
    qty_before,
    qty_after,
    reference_type,
    notes,
    created_by
  )
  VALUES (
    v_product.id,
    p_movement_type,
    v_delta,
    v_product.stock_qty,
    v_qty_after,
    'stock_adjustment',
    v_notes,
    v_user_id
  )
  RETURNING id INTO v_movement_id;

  RETURN jsonb_build_object(
    'movement_id', v_movement_id,
    'product_id', v_product.id,
    'qty_before', v_product.stock_qty,
    'qty_after', v_qty_after,
    'qty_delta', v_delta,
    'movement_type', p_movement_type
  );
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_stock(uuid, numeric, public.stock_movement_type, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_stock(uuid, numeric, public.stock_movement_type, text) TO authenticated;
