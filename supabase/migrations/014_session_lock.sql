-- Optional cashier inactivity lock. Safe to re-run.

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS session_lock_minutes integer NOT NULL DEFAULT 0;

ALTER TABLE public.store_settings
  DROP CONSTRAINT IF EXISTS store_settings_session_lock_minutes_check;

ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_session_lock_minutes_check
  CHECK (session_lock_minutes >= 0 AND session_lock_minutes <= 240);
