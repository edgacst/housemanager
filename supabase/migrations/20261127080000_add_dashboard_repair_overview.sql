BEGIN;

CREATE FUNCTION public.owner_repair_overview(
  p_building_id uuid DEFAULT NULL, p_status text DEFAULT 'all', p_page integer DEFAULT 1
) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH owned_repairs AS (
    SELECT r.id, r.title, r.description, r.status, r.created_at,
      b.name AS building_name, u.room_number
    FROM public.buildings b
    JOIN public.units u ON u.building_id = b.id
    JOIN public.contracts c ON c.unit_id = u.id
    JOIN public.tenant_repairs r ON r.contract_id = c.id
    WHERE b.owner_id = auth.uid() AND (p_building_id IS NULL OR b.id = p_building_id)
  ), counts AS (
    SELECT count(*) FILTER (WHERE status = 'submitted') AS submitted,
      count(*) FILTER (WHERE status = 'in_progress') AS in_progress,
      count(*) FILTER (WHERE status = 'completed') AS completed
    FROM owned_repairs
  ), filtered AS (
    SELECT id, title, description, status, created_at, building_name, room_number
    FROM owned_repairs
    WHERE p_status = 'all' OR (p_status = 'open' AND status <> 'completed') OR status = p_status
  ), totals AS (
    SELECT count(*) AS total, greatest(1, (count(*) + 14) / 15) AS pages FROM filtered
  ), page_info AS (
    SELECT total, pages, greatest(1, least(COALESCE(p_page, 1), pages)) AS page FROM totals
  ), entries AS (
    SELECT * FROM filtered
    ORDER BY created_at DESC, id
    LIMIT 15 OFFSET (SELECT (page - 1) * 15 FROM page_info)
  )
  SELECT jsonb_build_object(
    'counts', to_jsonb(counts),
    'total', page_info.total,
    'page', page_info.page,
    'pages', page_info.pages,
    'items', COALESCE((SELECT jsonb_agg(to_jsonb(entries) ORDER BY created_at DESC, id) FROM entries), '[]'::jsonb)
  )
  FROM counts CROSS JOIN page_info;
$$;

REVOKE ALL ON FUNCTION public.owner_repair_overview(uuid, text, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.owner_repair_overview(uuid, text, integer) TO authenticated;
NOTIFY pgrst, 'reload schema';

COMMIT;
