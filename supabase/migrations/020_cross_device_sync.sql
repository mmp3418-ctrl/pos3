-- Cross-device entry check and Realtime coverage.
-- An existing has_pos_users function is left untouched. pos_users is not
-- published because it holds password hashes; the app polls list_pos_users.
-- Safe to re-run. Rollback: supabase/rollback/020_cross_device_sync_rollback.sql

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.pos_users') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'has_pos_users'
     ) THEN
    CREATE FUNCTION public.has_pos_users()
    RETURNS boolean
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = public
    AS $f$ SELECT EXISTS (SELECT 1 FROM public.pos_users); $f$;
    COMMENT ON FUNCTION public.has_pos_users() IS 'manzuma:020';
    GRANT EXECUTE ON FUNCTION public.has_pos_users() TO anon, authenticated, service_role;
  END IF;
END
$$;

-- POS 3 does not bind tables to a Realtime publication.

NOTIFY pgrst, 'reload schema';

COMMIT;
