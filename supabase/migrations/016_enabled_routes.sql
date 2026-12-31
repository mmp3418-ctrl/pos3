-- Module on/off flags for dashboard routes. Safe to re-run.

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS enabled_routes jsonb NOT NULL DEFAULT '{
    "/": true,
    "/pos": true,
    "/products": true,
    "/sales": true,
    "/customers": true,
    "/expenses": true,
    "/purchases": true,
    "/reports": true
  }'::jsonb;
