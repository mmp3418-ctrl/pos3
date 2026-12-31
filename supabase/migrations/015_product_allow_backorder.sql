-- Allow a product to be marked as sellable without on-hand stock.
-- Safe to re-run.

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS allow_backorder boolean NOT NULL DEFAULT false;
