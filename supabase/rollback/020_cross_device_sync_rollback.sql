-- Reverts 020. A has_pos_users function that existed before 020 is kept,
-- and so are the tables migration 009 published.

BEGIN;

DO $$
DECLARE
  v_table text;
BEGIN
  IF obj_description(to_regprocedure('public.has_pos_users()'), 'pg_proc') = 'manzuma:020' THEN
    DROP FUNCTION public.has_pos_users();
  END IF;

  FOREACH v_table IN ARRAY ARRAY['sale_items', 'stock_movements']
  LOOP
    IF EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_table
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', v_table);
    END IF;
  END LOOP;
END
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
