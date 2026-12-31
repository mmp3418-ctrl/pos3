BEGIN;

DROP FUNCTION IF EXISTS public.save_pinned_pos_items(jsonb, timestamptz);
DROP FUNCTION IF EXISTS public.list_pinned_pos_items();
DROP FUNCTION IF EXISTS public.pinned_pos_actor_ok();
DROP TABLE IF EXISTS public.pinned_pos_items;
DROP TABLE IF EXISTS public.pinned_pos_items_meta;

NOTIFY pgrst, 'reload schema';

COMMIT;
