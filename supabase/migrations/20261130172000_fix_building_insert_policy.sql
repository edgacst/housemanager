BEGIN;

-- The insert policy cannot read team_members directly (no table privilege for signed-in users),
-- so the check runs in a security-definer helper like the other access checks.
CREATE FUNCTION public.can_create_buildings()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_company_owner() OR EXISTS (
    SELECT 1 FROM public.team_members m WHERE m.member_id = auth.uid() AND m.role = 'admin' AND m.all_buildings);
$$;
REVOKE ALL ON FUNCTION public.can_create_buildings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_create_buildings() TO authenticated;

DROP POLICY buildings_insert ON public.buildings;
CREATE POLICY buildings_insert ON public.buildings FOR INSERT TO authenticated
  WITH CHECK (owner_id = public.acting_owner() AND public.can_create_buildings());

COMMIT;
