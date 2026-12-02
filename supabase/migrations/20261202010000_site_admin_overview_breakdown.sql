BEGIN;

-- Site admin overview: breakdowns for the dashboard donut charts.
-- Accounts are split into tenant accounts, team member (staff) accounts,
-- business members and personal members; units into leased and vacant;
-- contracts into ongoing and ended. Existing keys stay the same.
CREATE OR REPLACE FUNCTION public.site_admin_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
BEGIN
  IF NOT public.is_site_admin() THEN
    RAISE EXCEPTION 'Site administrator access required' USING ERRCODE = '42501';
  END IF;
  RETURN (
    WITH people AS (
      SELECT u.id,
        COALESCE(u.raw_app_meta_data ->> 'managed_tenant', 'false') = 'true' OR COALESCE(u.raw_user_meta_data ->> 'portal_role', '') = 'tenant' AS tenant,
        EXISTS (SELECT 1 FROM public.team_members m WHERE m.member_id = u.id) AS staff,
        COALESCE(u.raw_user_meta_data ->> 'account_type', '') = 'business' AS business
      FROM auth.users u WHERE u.deleted_at IS NULL
    )
    SELECT jsonb_build_object(
      'accounts', count(*),
      'business_accounts', count(*) FILTER (WHERE business AND NOT tenant),
      'tenant_accounts', count(*) FILTER (WHERE tenant),
      'staff_accounts', count(*) FILTER (WHERE staff AND NOT tenant),
      'business_members', count(*) FILTER (WHERE business AND NOT tenant AND NOT staff),
      'personal_members', count(*) FILTER (WHERE NOT business AND NOT tenant AND NOT staff),
      'buildings', (SELECT count(*) FROM public.buildings),
      'units', (SELECT count(*) FROM public.units),
      'occupied_units', (SELECT count(*) FROM public.units u WHERE EXISTS (
        SELECT 1 FROM public.contracts c WHERE c.unit_id = u.id AND c.status = 'active' AND c.start_date <= v_today AND c.end_date >= v_today)),
      'contracts', (SELECT count(*) FROM public.contracts),
      'active_contracts', (SELECT count(*) FROM public.contracts WHERE status = 'active' AND end_date >= v_today),
      'published_notices', (SELECT count(*) FROM public.site_notices WHERE status = 'published'),
      'draft_notices', (SELECT count(*) FROM public.site_notices WHERE status = 'draft'),
      'archived_notices', (SELECT count(*) FROM public.site_notices WHERE status = 'archived')
    ) FROM people
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
