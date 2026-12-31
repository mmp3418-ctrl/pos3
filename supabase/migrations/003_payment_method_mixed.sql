-- Allow mixed/split tender on sales without changing complete_sale totals logic.
-- Safe to re-run.

DO $$
BEGIN
  ALTER TYPE public.payment_method ADD VALUE IF NOT EXISTS 'mixed';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
