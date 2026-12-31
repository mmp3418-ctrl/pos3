-- Removes the functions added by 021. Key columns and recorded keys are kept
-- so that applying 021 again does not lose them; the app falls back to the
-- earlier functions.

BEGIN;

DROP TRIGGER IF EXISTS products_guard_barcode ON public.products;
DROP TRIGGER IF EXISTS sales_stamp_synced ON public.sales;

DROP FUNCTION IF EXISTS public.upsert_shift_sync(text, uuid, text, numeric, numeric, text, timestamptz);
DROP FUNCTION IF EXISTS public.complete_sale_instant(text, uuid, numeric, numeric, text, jsonb, uuid, jsonb, timestamptz);
DROP FUNCTION IF EXISTS public.sync_operation(text, text, jsonb);

DROP FUNCTION IF EXISTS pos_private.guard_product_barcode();
DROP FUNCTION IF EXISTS pos_private.stamp_synced_sale();
DROP FUNCTION IF EXISTS pos_private.sync_owner(jsonb);
DROP FUNCTION IF EXISTS pos_private.sync_record(text, text, jsonb);
DROP FUNCTION IF EXISTS pos_private.sync_claim(text, text);
DROP FUNCTION IF EXISTS pos_private.sync_call(text, jsonb);
DROP FUNCTION IF EXISTS pos_private.sync_update(text, uuid, jsonb);
DROP FUNCTION IF EXISTS pos_private.sync_insert(text, jsonb);
DROP FUNCTION IF EXISTS pos_private.sync_time(timestamptz);
DROP FUNCTION IF EXISTS pos_private.sync_is_admin();
DROP FUNCTION IF EXISTS pos_private.sync_actor(boolean);

DROP INDEX IF EXISTS public.products_client_sync_id_sync_key;
DROP INDEX IF EXISTS public.customers_client_sync_id_sync_key;
DROP INDEX IF EXISTS public.expenses_client_sync_id_sync_key;
DROP INDEX IF EXISTS public.shifts_client_sync_id_sync_key;
DROP INDEX IF EXISTS public.sales_idempotency_key_sync_key;

NOTIFY pgrst, 'reload schema';

COMMIT;
