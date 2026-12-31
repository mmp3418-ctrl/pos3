-- Optional hardware preferences for the single-tenant store.
-- Safe to re-run. Live databases without this column keep using localStorage.

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS hardware_config jsonb NOT NULL DEFAULT '{}'::jsonb;
