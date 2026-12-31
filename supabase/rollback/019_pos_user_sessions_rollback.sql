-- Rollback for 019_pos_user_sessions.sql.
-- Restores the unwrapped pos user functions. Accounts in pos_users and their
-- mirrored profiles stay. Foreign keys moved from auth.users stay on profiles.

BEGIN;

ALTER ROLE authenticator RESET pgrst.db_pre_request;
NOTIFY pgrst, 'reload config';

DROP POLICY IF EXISTS store_assets_ticket_insert ON storage.objects;
DROP TRIGGER IF EXISTS store_settings_clear_pos_users ON public.store_settings;
DROP TRIGGER IF EXISTS pos_users_sync_profile ON public.pos_users;

DO $outer$
DECLARE
  v_fn record;
BEGIN
  IF to_regprocedure('public.get_setup_status()') IS NOT NULL THEN
    CREATE OR REPLACE FUNCTION public.get_setup_status()
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $f$
      SELECT jsonb_build_object(
        'setup_completed', COALESCE((SELECT setup_completed FROM public.store_settings LIMIT 1), false),
        'recreate_admin', COALESCE((SELECT setup_recreate_admin FROM public.store_settings LIMIT 1), false),
        'has_admin', EXISTS (SELECT 1 FROM public.profiles WHERE role::text = 'admin' AND is_active)
      );
    $f$;
  END IF;

  FOR v_fn IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN (
        'authenticate_pos_user', 'create_pos_user', 'list_pos_users', 'update_pos_user',
        'end_pos_session', 'create_pos_logo_ticket', 'pos_logo_ticket_valid',
        'pos_pre_request', 'pos_session_identity'
      )
  LOOP
    EXECUTE format('DROP FUNCTION %s', v_fn.signature);
  END LOOP;

  FOR v_fn IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    WHERE p.pronamespace = to_regnamespace('pos_private')
      AND p.proname IN ('authenticate_pos_user', 'create_pos_user', 'list_pos_users', 'update_pos_user')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', v_fn.signature);
    EXECUTE format('ALTER FUNCTION %s SET SCHEMA public', v_fn.signature);
  END LOOP;
END
$outer$;

DROP SCHEMA IF EXISTS pos_private CASCADE;

NOTIFY pgrst, 'reload schema';

COMMIT;
