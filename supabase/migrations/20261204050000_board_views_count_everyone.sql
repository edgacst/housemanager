BEGIN;

-- Count every read, including the author's own (the browser still counts one read per post per tab session).
CREATE OR REPLACE FUNCTION public.board_mark_viewed(p_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.board_posts SET view_count = view_count + 1 WHERE id = p_id AND NOT hidden;
$$;

COMMIT;
