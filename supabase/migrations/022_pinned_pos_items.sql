-- Store-wide POS pinned items. Only product_id and sort_order are stored.
-- Safe to re-run. Rollback: supabase/rollback/022_pinned_pos_items_rollback.sql

BEGIN;

CREATE TABLE IF NOT EXISTS public.pinned_pos_items (
  product_id uuid PRIMARY KEY REFERENCES public.products (id) ON DELETE CASCADE,
  sort_order integer NOT NULL CHECK (sort_order >= 0),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS pinned_pos_items_sort_idx ON public.pinned_pos_items (sort_order, product_id);

ALTER TABLE public.pinned_pos_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pinned_pos_items FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.pinned_pos_items_meta (
  id text PRIMARY KEY CHECK (id = 'default'),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);

INSERT INTO public.pinned_pos_items_meta (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.pinned_pos_items_meta ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pinned_pos_items_meta FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pinned_pos_actor_ok()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF to_regprocedure('public.pos_session_identity()') IS NOT NULL THEN
    RETURN public.pos_session_identity();
  END IF;
  RETURN auth.role() IN ('authenticated', 'service_role');
END;
$$;

CREATE OR REPLACE FUNCTION public.list_pinned_pos_items()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated timestamptz;
  v_items jsonb;
BEGIN
  IF NOT public.pinned_pos_actor_ok() THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول' USING ERRCODE = '42501';
  END IF;

  SELECT updated_at INTO v_updated FROM public.pinned_pos_items_meta WHERE id = 'default';
  SELECT COALESCE(jsonb_agg(jsonb_build_object('product_id', product_id, 'sort_order', sort_order) ORDER BY sort_order, product_id), '[]'::jsonb)
    INTO v_items
  FROM public.pinned_pos_items;

  RETURN jsonb_build_object('updated_at', COALESCE(v_updated, timezone('utc', now())), 'items', v_items);
END;
$$;

CREATE OR REPLACE FUNCTION public.save_pinned_pos_items(p_items jsonb, p_updated_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_current timestamptz;
  v_item jsonb;
  v_id uuid;
  v_order integer;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_count integer := 0;
BEGIN
  IF NOT public.pinned_pos_actor_ok() THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول' USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'قائمة المثبتات غير صالحة' USING ERRCODE = '22023';
  END IF;

  SELECT updated_at INTO v_current FROM public.pinned_pos_items_meta WHERE id = 'default' FOR UPDATE;
  IF v_current IS NOT NULL AND p_updated_at IS NOT NULL AND p_updated_at < v_current THEN
    RETURN public.list_pinned_pos_items();
  END IF;

  DELETE FROM public.pinned_pos_items;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    IF v_count >= 12 THEN
      EXIT;
    END IF;
    BEGIN
      v_id := (v_item ->> 'product_id')::uuid;
    EXCEPTION
      WHEN invalid_text_representation THEN
        CONTINUE;
    END;
    IF v_id IS NULL OR v_id = ANY (v_seen) THEN
      CONTINUE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = v_id) THEN
      CONTINUE;
    END IF;
    BEGIN
      v_order := COALESCE((v_item ->> 'sort_order')::integer, v_count);
    EXCEPTION
      WHEN invalid_text_representation THEN
        v_order := v_count;
    END;
    INSERT INTO public.pinned_pos_items (product_id, sort_order, updated_at)
    VALUES (v_id, GREATEST(v_order, 0), COALESCE(p_updated_at, timezone('utc', now())));
    v_seen := array_append(v_seen, v_id);
    v_count := v_count + 1;
  END LOOP;

  UPDATE public.pinned_pos_items_meta
     SET updated_at = COALESCE(p_updated_at, timezone('utc', now()))
   WHERE id = 'default';

  RETURN public.list_pinned_pos_items();
END;
$$;

REVOKE ALL ON FUNCTION public.pinned_pos_actor_ok() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.list_pinned_pos_items() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_pinned_pos_items(jsonb, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_pinned_pos_items() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_pinned_pos_items(jsonb, timestamptz) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
