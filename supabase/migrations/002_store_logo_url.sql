-- Add optional store logo URL for dashboard branding.
-- Safe to re-run.

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS logo_url text;
