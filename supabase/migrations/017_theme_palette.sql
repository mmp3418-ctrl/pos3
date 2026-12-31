-- Store UI theme palette and optional custom accent. Safe to re-run.

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS theme_palette text NOT NULL DEFAULT 'slate';

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS theme_accent text NOT NULL DEFAULT '#1c1f26';

ALTER TABLE public.store_settings
  DROP CONSTRAINT IF EXISTS store_settings_theme_palette_check;

ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_theme_palette_check
  CHECK (theme_palette IN ('slate', 'emerald', 'navy', 'sand', 'custom'));
