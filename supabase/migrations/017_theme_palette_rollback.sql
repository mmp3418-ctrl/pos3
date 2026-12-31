-- Rollback for 017_theme_palette.sql. Safe to re-run after confirming no UI depends on the columns.

ALTER TABLE public.store_settings
  DROP CONSTRAINT IF EXISTS store_settings_theme_palette_check;

ALTER TABLE public.store_settings
  DROP COLUMN IF EXISTS theme_accent;

ALTER TABLE public.store_settings
  DROP COLUMN IF EXISTS theme_palette;
