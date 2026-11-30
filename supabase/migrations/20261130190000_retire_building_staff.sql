BEGIN;

-- Team members, phase 4: per-building staff (building_staff, staff portal) is replaced by company team members.
-- Existing staff become team members of the company that owns their buildings:
--   operator -> cashier, viewer -> viewer, limited to the buildings they were assigned.
-- An account that owns buildings or is already a team member is skipped. If one account was staff for several
-- companies, it joins the company where it had the most buildings (ties: earliest building id) - the same
-- "one company per member" rule accept_team_invite enforces. Migrated staff do not count against invite checks
-- (they already had access); owners can remove or change them on the team page.
INSERT INTO public.team_members (member_id, owner_id, role, all_buildings, building_ids)
SELECT DISTINCT ON (grouped.member_id) grouped.member_id, grouped.owner_id,
  CASE WHEN grouped.operator THEN 'cashier' ELSE 'viewer' END, false, grouped.building_ids
FROM (
  SELECT s.member_id, b.owner_id, bool_or(s.role = 'operator') AS operator,
    array_agg(b.id ORDER BY b.id) AS building_ids, count(*) AS buildings, min(b.id::text) AS first_building
  FROM public.building_staff s JOIN public.buildings b ON b.id = s.building_id
  WHERE s.member_id <> b.owner_id
  GROUP BY s.member_id, b.owner_id
) grouped
WHERE NOT EXISTS (SELECT 1 FROM public.buildings own WHERE own.owner_id = grouped.member_id)
  AND NOT EXISTS (SELECT 1 FROM public.team_members m WHERE m.member_id = grouped.member_id)
ORDER BY grouped.member_id, grouped.buildings DESC, grouped.first_building;

-- Receipts: only the company (owner or members with payments rights) records payments.
CREATE OR REPLACE FUNCTION public.payment_receipt_owner(p_contract uuid, p_month text)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  owner uuid;
BEGIN
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR p_month < '0001-01' OR p_month > to_char(today, 'YYYY-MM') THEN
    RAISE EXCEPTION '납부 대상 월을 확인해 주세요.';
  END IF;
  IF actor IS NULL OR public.is_managed_tenant() THEN
    RAISE EXCEPTION '이 계약의 입금 처리 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  SELECT b.owner_id INTO owner
  FROM public.contracts c JOIN public.units u ON u.id = c.unit_id JOIN public.buildings b ON b.id = u.building_id
  WHERE c.id = p_contract AND (b.owner_id = actor OR public.contract_access(c.id, 'payments'))
  FOR SHARE OF c, u, b;
  IF NOT FOUND THEN RAISE EXCEPTION '이 계약의 입금 처리 권한이 없습니다.' USING ERRCODE = '42501'; END IF;
  RETURN owner;
END;
$$;

CREATE OR REPLACE FUNCTION public.account_portal_context()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'owns_buildings', EXISTS (SELECT 1 FROM public.buildings WHERE owner_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.team_members WHERE member_id = auth.uid()),
    'is_team_member', EXISTS (SELECT 1 FROM public.team_members WHERE member_id = auth.uid()),
    'has_tenant_contract', EXISTS (SELECT 1 FROM public.tenant_portal_links WHERE tenant_id = auth.uid()),
    'is_site_admin', public.is_site_admin()
  );
$$;

DROP FUNCTION public.owner_building_staff(uuid);
DROP FUNCTION public.owner_issue_staff_invite(uuid, text);
DROP FUNCTION public.owner_revoke_staff(uuid, uuid);
DROP FUNCTION public.claim_staff_invite(text);
DROP FUNCTION public.staff_ledger();
DROP FUNCTION public.staff_record_payment(uuid, text, text, integer, date, jsonb);
DROP TRIGGER notify_device_staff_assignment ON public.building_staff;
DROP FUNCTION public.notify_device_staff_assignment();
DROP TABLE public.building_staff_invites;
DROP TABLE public.building_staff;

NOTIFY pgrst, 'reload schema';

COMMIT;
