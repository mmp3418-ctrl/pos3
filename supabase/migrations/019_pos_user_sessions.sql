-- Username + password sessions for the POS app, without Supabase Auth.
--
-- authenticate_pos_user now also returns a random session token. The app sends
-- it in the x-pos-session header, and a PostgREST pre-request hook maps it to
-- auth.uid() and the `authenticated` role, so existing RLS policies and
-- functions keep working unchanged. Each pos user is mirrored into profiles.
--
-- Existing create/authenticate/update/list functions are kept in the
-- pos_private schema and wrapped with admin checks. Safe to re-run.
-- Rollback: supabase/rollback/019_pos_user_sessions_rollback.sql

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE SCHEMA IF NOT EXISTS pos_private;
REVOKE ALL ON SCHEMA pos_private FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.pos_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE CHECK (char_length(username) >= 2),
  password_hash text NOT NULL,
  full_name text,
  role text NOT NULL DEFAULT 'cashier' CHECK (role IN ('admin', 'cashier')),
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.pos_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_users FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS pos_private.sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.pos_users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 days'
);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON pos_private.sessions (user_id);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON pos_private.sessions (expires_at);

CREATE TABLE IF NOT EXISTS pos_private.login_failures (
  username text PRIMARY KEY,
  failures integer NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pos_private.logo_tickets (
  path text PRIMARY KEY,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '5 minutes'
);

-- -----------------------------------------------------------------------------
-- Keep existing implementations, or install defaults on a fresh database
-- -----------------------------------------------------------------------------

DO $$
DECLARE
  v_fn record;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure AS signature, p.proname
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('authenticate_pos_user', 'create_pos_user', 'list_pos_users', 'update_pos_user')
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc q
      WHERE q.pronamespace = 'pos_private'::regnamespace AND q.proname = v_fn.proname
    ) THEN
      EXECUTE format('ALTER FUNCTION %s SET SCHEMA pos_private', v_fn.signature);
    ELSE
      EXECUTE format('DROP FUNCTION %s', v_fn.signature);
    END IF;
  END LOOP;
END
$$;

DO $outer$
BEGIN
  IF to_regprocedure('pos_private.list_pos_users()') IS NULL THEN
    CREATE FUNCTION pos_private.list_pos_users()
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $f$
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', id, 'username', username, 'full_name', full_name, 'role', role,
        'permissions', permissions, 'is_active', is_active,
        'last_login_at', last_login_at, 'created_at', created_at
      ) ORDER BY created_at), '[]'::jsonb)
      FROM public.pos_users;
    $f$;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'pos_private'::regnamespace AND proname = 'authenticate_pos_user') THEN
    CREATE FUNCTION pos_private.authenticate_pos_user(p_username text, p_password text)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $f$
    DECLARE
      v_user public.pos_users;
    BEGIN
      SELECT * INTO v_user FROM public.pos_users WHERE lower(username) = lower(btrim(p_username));
      IF v_user.id IS NULL OR v_user.password_hash <> crypt(COALESCE(p_password, ''), v_user.password_hash) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'اسم المستخدم أو كلمة المرور غير صحيحة');
      END IF;
      IF NOT v_user.is_active THEN
        RETURN jsonb_build_object('ok', false, 'error', 'هذا الحساب معطّل');
      END IF;
      UPDATE public.pos_users SET last_login_at = now() WHERE id = v_user.id;
      RETURN jsonb_build_object('ok', true, 'user', jsonb_build_object(
        'id', v_user.id, 'username', v_user.username, 'full_name', v_user.full_name,
        'role', v_user.role, 'permissions', v_user.permissions, 'is_active', v_user.is_active
      ));
    END
    $f$;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'pos_private'::regnamespace AND proname = 'create_pos_user') THEN
    CREATE FUNCTION pos_private.create_pos_user(
      p_username text, p_password text, p_full_name text,
      p_role text DEFAULT 'cashier', p_permissions jsonb DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $f$
    DECLARE
      v_username text := lower(btrim(COALESCE(p_username, '')));
      v_role text := CASE WHEN p_role = 'admin' THEN 'admin' ELSE 'cashier' END;
      v_id uuid;
    BEGIN
      IF char_length(v_username) < 2 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'اسم المستخدم قصير جدًا');
      END IF;
      IF char_length(COALESCE(p_password, '')) < 4 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'كلمة المرور قصيرة جدًا');
      END IF;
      IF EXISTS (SELECT 1 FROM public.pos_users WHERE lower(username) = v_username) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'اسم المستخدم مستخدم بالفعل');
      END IF;
      INSERT INTO public.pos_users (username, password_hash, full_name, role, permissions)
      VALUES (
        v_username, crypt(p_password, gen_salt('bf')), NULLIF(btrim(p_full_name), ''), v_role,
        COALESCE(p_permissions, jsonb_build_object(
          'pos', true, 'sales', true, 'expenses', true, 'products', true,
          'customers', true, 'settings', v_role = 'admin'
        ))
      )
      RETURNING id INTO v_id;
      RETURN jsonb_build_object('ok', true, 'id', v_id, 'role', v_role, 'username', v_username);
    END
    $f$;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'pos_private'::regnamespace AND proname = 'update_pos_user') THEN
    CREATE FUNCTION pos_private.update_pos_user(
      p_target_id uuid, p_full_name text DEFAULT NULL, p_permissions jsonb DEFAULT NULL,
      p_new_password text DEFAULT NULL, p_is_active boolean DEFAULT NULL,
      p_role text DEFAULT NULL, p_actor_id uuid DEFAULT NULL
    )
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $f$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.pos_users WHERE id = p_target_id) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'المستخدم غير موجود');
      END IF;
      IF p_new_password IS NOT NULL AND char_length(p_new_password) < 4 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'كلمة المرور قصيرة جدًا');
      END IF;
      UPDATE public.pos_users SET
        full_name = COALESCE(NULLIF(btrim(p_full_name), ''), full_name),
        permissions = COALESCE(p_permissions, permissions),
        password_hash = CASE WHEN p_new_password IS NULL THEN password_hash ELSE crypt(p_new_password, gen_salt('bf')) END,
        is_active = COALESCE(p_is_active, is_active),
        role = CASE WHEN p_role IN ('admin', 'cashier') THEN p_role ELSE role END,
        updated_at = now()
      WHERE id = p_target_id;
      RETURN jsonb_build_object('ok', true);
    END
    $f$;
  END IF;
END
$outer$;

-- -----------------------------------------------------------------------------
-- Mirror pos users into profiles
-- -----------------------------------------------------------------------------

DO $$
DECLARE
  v_fk record;
BEGIN
  FOR v_fk IN
    SELECT c.conname, c.conrelid::regclass AS rel, pg_get_constraintdef(c.oid) AS def
    FROM pg_constraint c
    WHERE c.contype = 'f'
      AND c.confrelid = 'auth.users'::regclass
      AND c.connamespace = 'public'::regnamespace
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', v_fk.rel, v_fk.conname);
    IF v_fk.rel <> 'public.profiles'::regclass THEN
      EXECUTE format(
        'ALTER TABLE %s ADD CONSTRAINT %I %s',
        v_fk.rel, v_fk.conname,
        regexp_replace(v_fk.def, 'REFERENCES auth\.users\s*\(id\)', 'REFERENCES public.profiles(id)') || ' NOT VALID'
      );
    END IF;
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION pos_private.mirror_profile(p_user public.pos_users)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_values jsonb := jsonb_build_object(
    'id', p_user.id,
    'full_name', COALESCE(NULLIF(btrim(p_user.full_name), ''), p_user.username),
    'role', CASE WHEN p_user.role::text = 'admin' THEN 'admin' ELSE 'cashier' END,
    'is_active', COALESCE(p_user.is_active, true)
  );
  v_columns text;
  v_updates text;
  v_claims text := current_setting('request.jwt.claims', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
BEGIN
  SELECT
    string_agg(format('%I', column_name), ', '),
    string_agg(format('%1$I = EXCLUDED.%1$I', column_name), ', ') FILTER (WHERE column_name <> 'id')
  INTO v_columns, v_updates
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'profiles' AND v_values ? column_name::text;

  -- Privilege triggers on profiles step aside without a caller; callers here are already checked.
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  EXECUTE format(
    'INSERT INTO public.profiles (%1$s) SELECT %1$s FROM jsonb_populate_record(NULL::public.profiles, $1)
     ON CONFLICT (id) DO UPDATE SET %2$s',
    v_columns, v_updates
  ) USING v_values;
  PERFORM set_config('request.jwt.claims', COALESCE(v_claims, ''), true);
  PERFORM set_config('request.jwt.claim.sub', COALESCE(v_sub, ''), true);
END;
$$;

CREATE OR REPLACE FUNCTION pos_private.sync_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- The profile row stays so past sales keep their cashier.
    UPDATE public.profiles SET is_active = false WHERE id = OLD.id;
    RETURN OLD;
  END IF;

  PERFORM pos_private.mirror_profile(NEW);

  IF TG_OP = 'UPDATE' AND (NOT NEW.is_active OR NEW.password_hash IS DISTINCT FROM OLD.password_hash) THEN
    DELETE FROM pos_private.sessions
    WHERE user_id = NEW.id
      AND (NOT NEW.is_active OR token_hash IS DISTINCT FROM current_setting('pos.session_hash', true));
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS pos_users_sync_profile ON public.pos_users;
CREATE TRIGGER pos_users_sync_profile
  AFTER INSERT OR DELETE OR UPDATE OF full_name, role, permissions, is_active, password_hash
  ON public.pos_users
  FOR EACH ROW EXECUTE FUNCTION pos_private.sync_profile();

SELECT pos_private.mirror_profile(u) FROM public.pos_users u;

-- -----------------------------------------------------------------------------
-- Session lookup
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION pos_private.request_token_hash()
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT encode(sha256(convert_to(
    NULLIF(NULLIF(current_setting('request.headers', true), '')::json ->> 'x-pos-session', ''),
    'UTF8'
  )), 'hex');
$$;

CREATE OR REPLACE FUNCTION pos_private.current_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.user_id
  FROM pos_private.sessions s
  JOIN public.pos_users u ON u.id = s.user_id
  WHERE s.token_hash = pos_private.request_token_hash()
    AND s.expires_at > now()
    AND u.is_active;
$$;

CREATE OR REPLACE FUNCTION pos_private.current_user_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.pos_users
    WHERE id = pos_private.current_user_id() AND role::text = 'admin'
  );
$$;

CREATE OR REPLACE FUNCTION pos_private.has_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.pos_users WHERE role::text = 'admin' AND is_active);
$$;

-- Applies the session identity for the rest of the transaction.
CREATE OR REPLACE FUNCTION public.pos_session_identity()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid;
BEGIN
  IF COALESCE(current_setting('request.headers', true), '') NOT LIKE '%x-pos-session%' THEN
    RETURN false;
  END IF;
  v_user := pos_private.current_user_id();
  IF v_user IS NULL THEN
    RETURN false;
  END IF;
  PERFORM set_config('request.jwt.claim.sub', v_user::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_user, 'role', 'authenticated', 'aud', 'authenticated')::text,
    true
  );
  PERFORM set_config('pos.session_hash', pos_private.request_token_hash(), true);
  RETURN true;
END;
$$;

-- Must stay SECURITY INVOKER: PostgreSQL forbids switching roles inside a definer function.
CREATE OR REPLACE FUNCTION public.pos_pre_request()
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
BEGIN
  IF current_user = 'anon' AND public.pos_session_identity() THEN
    PERFORM set_config('role', 'authenticated', true);
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.pos_session_identity() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pos_pre_request() TO anon, authenticated, service_role;

ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.pos_pre_request';
NOTIFY pgrst, 'reload config';

-- -----------------------------------------------------------------------------
-- Public functions
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.authenticate_pos_user(p_username text, p_password text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_key text := left(lower(btrim(COALESCE(p_username, ''))), 64);
  v_result jsonb;
  v_token text;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pos_private.login_failures
    WHERE username = v_key AND failures >= 10 AND window_started_at > now() - interval '5 minutes'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'محاولات كثيرة. انتظر 5 دقائق ثم أعد المحاولة.');
  END IF;

  v_result := to_jsonb(pos_private.authenticate_pos_user(p_username, p_password));

  IF COALESCE((v_result ->> 'ok')::boolean, false) IS NOT TRUE THEN
    DELETE FROM pos_private.login_failures WHERE window_started_at < now() - interval '5 minutes';
    INSERT INTO pos_private.login_failures (username, failures) VALUES (v_key, 1)
    ON CONFLICT (username) DO UPDATE SET failures = pos_private.login_failures.failures + 1;
    RETURN v_result;
  END IF;

  DELETE FROM pos_private.login_failures WHERE username = v_key;
  DELETE FROM pos_private.sessions WHERE expires_at < now();

  v_token := encode(gen_random_bytes(32), 'hex');
  INSERT INTO pos_private.sessions (token_hash, user_id)
  VALUES (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), (v_result -> 'user' ->> 'id')::uuid);

  RETURN v_result || jsonb_build_object('session_token', v_token);
END;
$$;

CREATE OR REPLACE FUNCTION public.end_pos_session()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM pos_private.sessions WHERE token_hash = pos_private.request_token_hash();
$$;

-- Admins see everyone, cashiers see themselves, and visitors only learn
-- whether an admin exists.
CREATE OR REPLACE FUNCTION public.list_pos_users()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := pos_private.current_user_id();
  v_admin boolean := pos_private.current_user_is_admin();
BEGIN
  IF v_user IS NULL THEN
    RETURN CASE WHEN pos_private.has_admin()
      THEN '[{"id":"admin","username":"","role":"admin","is_active":true}]'::jsonb
      ELSE '[]'::jsonb
    END;
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', id, 'username', username, 'full_name', full_name, 'role', role,
      'permissions', permissions, 'is_active', is_active,
      'last_login_at', last_login_at, 'created_at', created_at
    ) ORDER BY created_at)
    FROM public.pos_users
    WHERE v_admin OR id = v_user
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_pos_user(
  p_username text, p_password text, p_full_name text,
  p_role text DEFAULT 'cashier', p_permissions jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('manzuma.setup'));

  IF pos_private.has_admin() THEN
    IF NOT pos_private.current_user_is_admin() THEN
      RETURN jsonb_build_object('ok', false, 'error', 'هذه العملية متاحة للمدير فقط');
    END IF;
  ELSIF p_role IS DISTINCT FROM 'admin' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'أنشئ حساب المدير أولًا');
  END IF;

  RETURN to_jsonb(pos_private.create_pos_user(p_username, p_password, p_full_name, p_role, p_permissions));
END;
$$;

CREATE OR REPLACE FUNCTION public.update_pos_user(
  p_target_id uuid, p_full_name text DEFAULT NULL, p_permissions jsonb DEFAULT NULL,
  p_new_password text DEFAULT NULL, p_is_active boolean DEFAULT NULL,
  p_role text DEFAULT NULL, p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_actor uuid := pos_private.current_user_id();
BEGIN
  IF NOT pos_private.current_user_is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'هذه العملية متاحة للمدير فقط');
  END IF;
  IF p_target_id = v_actor AND p_is_active IS FALSE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'لا يمكن تعطيل حسابك الحالي');
  END IF;
  IF p_target_id = v_actor AND p_role IS NOT NULL AND p_role <> 'admin' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'لا يمكن تغيير دور حسابك الحالي');
  END IF;

  RETURN to_jsonb(pos_private.update_pos_user(
    p_target_id => p_target_id,
    p_full_name => p_full_name,
    p_permissions => p_permissions,
    p_new_password => p_new_password,
    p_is_active => p_is_active,
    p_role => p_role,
    p_actor_id => v_actor
  ));
END;
$$;

-- -----------------------------------------------------------------------------
-- Setup and reset integration (migration 018)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION pos_private.clear_users_on_reset()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.pos_users WHERE true;
  NEW.setup_recreate_admin := false;
  RETURN NEW;
END;
$$;

DO $outer$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'store_settings' AND column_name = 'setup_recreate_admin'
  ) THEN
    CREATE OR REPLACE FUNCTION public.get_setup_status()
    RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $f$
      SELECT jsonb_build_object(
        'setup_completed', COALESCE((SELECT setup_completed FROM public.store_settings LIMIT 1), false),
        'recreate_admin', false,
        'has_admin', pos_private.has_admin()
      );
    $f$;

    -- reset_system raises this flag when the admin chose to remove all accounts.
    DROP TRIGGER IF EXISTS store_settings_clear_pos_users ON public.store_settings;
    CREATE TRIGGER store_settings_clear_pos_users
      BEFORE UPDATE OF setup_recreate_admin ON public.store_settings
      FOR EACH ROW WHEN (NEW.setup_recreate_admin)
      EXECUTE FUNCTION pos_private.clear_users_on_reset();
  END IF;
END
$outer$;

-- -----------------------------------------------------------------------------
-- Logo uploads: Storage cannot read the session header, so an admin reserves
-- a single short-lived path first.
-- -----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('store-assets', 'store-assets', true, 1048576, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = true;

CREATE OR REPLACE FUNCTION public.create_pos_logo_ticket(p_extension text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_path text;
BEGIN
  IF NOT pos_private.current_user_is_admin() THEN
    RAISE EXCEPTION 'هذه العملية متاحة للمدير فقط';
  END IF;
  IF COALESCE(p_extension, '') NOT IN ('jpg', 'png', 'webp') THEN
    RAISE EXCEPTION 'نوع ملف الشعار غير مدعوم';
  END IF;
  DELETE FROM pos_private.logo_tickets WHERE expires_at < now();
  v_path := 'logo/' || gen_random_uuid()::text || '.' || p_extension;
  INSERT INTO pos_private.logo_tickets (path) VALUES (v_path);
  RETURN v_path;
END;
$$;

CREATE OR REPLACE FUNCTION public.pos_logo_ticket_valid(p_path text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM pos_private.logo_tickets WHERE path = p_path AND expires_at > now());
$$;

DROP POLICY IF EXISTS store_assets_ticket_insert ON storage.objects;
CREATE POLICY store_assets_ticket_insert ON storage.objects
  FOR INSERT TO anon, authenticated
  WITH CHECK (bucket_id = 'store-assets' AND public.pos_logo_ticket_valid(name));

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pos_private FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.authenticate_pos_user(text, text),
  public.end_pos_session(),
  public.list_pos_users(),
  public.create_pos_user(text, text, text, text, jsonb),
  public.update_pos_user(uuid, text, jsonb, text, boolean, text, uuid),
  public.create_pos_logo_ticket(text),
  public.pos_logo_ticket_valid(text)
TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
