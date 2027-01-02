-- Reverts 020. A has_pos_users function that existed before 020 is kept,
-- and so are the tables migration 009 published.

BEGIN;

DO $$
BEGIN
  IF obj_description(to_regprocedure('public.has_pos_users()'), 'pg_proc') = 'manzuma:020' THEN
    DROP FUNCTION public.has_pos_users();
  END IF;
END
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
