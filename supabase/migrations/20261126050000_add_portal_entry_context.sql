CREATE INDEX IF NOT EXISTS buildings_owner_idx ON public.buildings (owner_id);

CREATE FUNCTION public.account_portal_context()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'owns_buildings', EXISTS (SELECT 1 FROM public.buildings WHERE owner_id = auth.uid()),
    'has_tenant_contract', EXISTS (SELECT 1 FROM public.tenant_portal_links WHERE tenant_id = auth.uid()),
    'has_staff_assignment', EXISTS (SELECT 1 FROM public.building_staff WHERE member_id = auth.uid())
  );
$$;

REVOKE ALL ON FUNCTION public.account_portal_context() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.account_portal_context() TO authenticated;
