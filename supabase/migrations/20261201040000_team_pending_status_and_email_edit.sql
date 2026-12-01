BEGIN;

-- Pending team entries: tell the owner whether the e-mail can join yet, so typos are noticed, and let the owner fix the e-mail.
--   none        : no HouseManager account with this e-mail (check for a typo, or the staff member has not signed up yet)
--   unconfirmed : signed up but the e-mail is not confirmed yet
--   ready       : confirmed account; joins on the next sign-in
--   blocked     : the account owns buildings or already belongs to a team, so it cannot join
-- Only this status is revealed (no name or other account details).
CREATE FUNCTION public.team_invite_account_status(p_email text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT CASE
      WHEN EXISTS (SELECT 1 FROM public.team_members m WHERE m.member_id = u.id)
        OR EXISTS (SELECT 1 FROM public.buildings b WHERE b.owner_id = u.id) THEN 'blocked'
      WHEN u.email_confirmed_at IS NULL THEN 'unconfirmed'
      ELSE 'ready' END
    FROM auth.users u
    WHERE lower(u.email) = lower(p_email) AND COALESCE(u.raw_app_meta_data ->> 'managed_tenant', 'false') <> 'true'
    ORDER BY u.created_at LIMIT 1
  ), 'none');
$$;
REVOKE ALL ON FUNCTION public.team_invite_account_status(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.owner_team()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid := public.require_company_owner();
BEGIN
  RETURN jsonb_build_object(
    'members', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'member_id', m.member_id, 'email', u.email,
        'name', COALESCE(NULLIF(btrim(u.raw_user_meta_data ->> 'full_name'), ''), NULLIF(btrim(u.raw_user_meta_data ->> 'name'), '')),
        'role', m.role, 'all_buildings', m.all_buildings, 'building_ids', m.building_ids, 'created_at', m.created_at
      ) ORDER BY m.created_at)
      FROM public.team_members m JOIN auth.users u ON u.id = m.member_id WHERE m.owner_id = owner), '[]'::jsonb),
    'invites', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'email', i.email, 'role', i.role, 'all_buildings', i.all_buildings, 'building_ids', i.building_ids,
        'expires_at', i.expires_at, 'expired', i.expires_at <= now(), 'account_status', public.team_invite_account_status(i.email)
      ) ORDER BY i.created_at)
      FROM public.team_invites i WHERE i.owner_id = owner), '[]'::jsonb),
    'limit', public.account_plan(owner) -> 'limits' -> 'members',
    'used', public.team_member_count(owner)
  );
END;
$$;

CREATE FUNCTION public.owner_change_team_invite_email(p_invite uuid, p_email text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid := public.require_company_owner();
  member_email text := lower(btrim(COALESCE(p_email, '')));
BEGIN
  IF member_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' OR char_length(member_email) > 254 THEN
    RAISE EXCEPTION '팀원의 이메일 주소를 확인해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users u WHERE u.id = owner AND lower(u.email) = member_email) THEN
    RAISE EXCEPTION '대표 계정 이메일은 팀원으로 등록할 수 없습니다.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.team_members m JOIN auth.users u ON u.id = m.member_id WHERE lower(u.email) = member_email) THEN
    RAISE EXCEPTION '이미 이 회사 또는 다른 회사의 팀원인 이메일입니다.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.team_invites i WHERE i.owner_id = owner AND i.email = member_email AND i.id <> p_invite) THEN
    RAISE EXCEPTION '이미 등록해 둔 이메일입니다.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.team_invites SET email = member_email, created_at = now() WHERE id = p_invite AND owner_id = owner;
  IF NOT FOUND THEN RAISE EXCEPTION '대기 중인 팀원 등록을 찾을 수 없습니다.' USING ERRCODE = 'P0001'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.owner_change_team_invite_email(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_change_team_invite_email(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
