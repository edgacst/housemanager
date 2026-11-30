BEGIN;

-- building_access() looks the building up by id. On INSERT ... RETURNING (supabase .insert().select()) the new row
-- is not visible to that lookup yet, so the view policy rejected every newly created building. Check the row's own
-- owner_id and id instead, without reading the buildings table.
CREATE FUNCTION public.building_row_access(p_owner uuid, p_building uuid, p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_owner = auth.uid() OR EXISTS (
    SELECT 1 FROM public.team_members m
    WHERE m.member_id = auth.uid() AND m.owner_id = p_owner
      AND public.team_role_allows(m.role, p_permission)
      AND (m.all_buildings OR p_building = ANY (m.building_ids))
  );
$$;
REVOKE ALL ON FUNCTION public.building_row_access(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.building_row_access(uuid, uuid, text) TO authenticated;

DROP POLICY buildings_view ON public.buildings;
CREATE POLICY buildings_view ON public.buildings FOR SELECT TO authenticated
  USING (public.building_row_access(owner_id, id, 'view'));

DROP POLICY buildings_update ON public.buildings;
CREATE POLICY buildings_update ON public.buildings FOR UPDATE TO authenticated
  USING (public.building_row_access(owner_id, id, 'manage'))
  WITH CHECK (public.building_row_access(owner_id, id, 'manage'));

NOTIFY pgrst, 'reload schema';

COMMIT;
