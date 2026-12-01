BEGIN;

-- Simpler team flow (requested by the owner of the service):
--   1. the staff member signs up normally,
--   2. the owner adds that e-mail with a role and building scope,
--   3. when the staff member signs in with that e-mail confirmed, they join the company.
-- No invite link or code. A pending entry stays until the owner cancels it (no expiry); it still counts toward the plan's seats.

ALTER TABLE public.team_invites ALTER COLUMN token_hash DROP NOT NULL;
UPDATE public.team_invites SET expires_at = 'infinity', token_hash = NULL;

CREATE FUNCTION public.owner_add_team_member(p_email text, p_role text, p_all_buildings boolean, p_building_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid := public.require_company_owner();
  member_email text := lower(btrim(COALESCE(p_email, '')));
  plan jsonb;
  member_limit integer;
  scope uuid[];
BEGIN
  IF member_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' OR char_length(member_email) > 254 THEN
    RAISE EXCEPTION '팀원의 이메일 주소를 확인해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  IF p_role NOT IN ('admin', 'cashier', 'accountant', 'viewer') THEN RAISE EXCEPTION '역할을 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  IF EXISTS (SELECT 1 FROM auth.users u WHERE u.id = owner AND lower(u.email) = member_email) THEN
    RAISE EXCEPTION '대표 계정 이메일은 팀원으로 추가할 수 없습니다.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.team_members m JOIN auth.users u ON u.id = m.member_id WHERE lower(u.email) = member_email) THEN
    RAISE EXCEPTION '이미 이 회사 또는 다른 회사의 팀원인 이메일입니다.' USING ERRCODE = 'P0001';
  END IF;
  scope := public.clean_building_scope(owner, COALESCE(p_all_buildings, true), p_building_ids);

  PERFORM pg_advisory_xact_lock(hashtext('team:' || owner::text));
  plan := public.account_plan(owner);
  IF (plan ->> 'expired')::boolean THEN
    RAISE EXCEPTION '이용 기간이 끝나 팀원을 추가할 수 없습니다. 요금제를 확인해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  member_limit := (plan -> 'limits' ->> 'members')::integer;
  IF member_limit IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.team_invites i WHERE i.owner_id = owner AND i.email = member_email)
    AND public.team_member_count(owner) >= member_limit THEN
    RAISE EXCEPTION '현재 요금제(%)는 팀원을 %명까지 둘 수 있습니다. 더 추가하려면 요금제를 변경해 주세요.',
      public.plan_label(plan ->> 'plan'), member_limit USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.team_invites AS i (owner_id, email, role, all_buildings, building_ids, token_hash, expires_at)
  VALUES (owner, member_email, p_role, COALESCE(p_all_buildings, true), scope, NULL, 'infinity')
  ON CONFLICT (owner_id, email) DO UPDATE SET role = EXCLUDED.role, all_buildings = EXCLUDED.all_buildings,
    building_ids = EXCLUDED.building_ids, expires_at = 'infinity', created_at = now();
  RETURN jsonb_build_object('email', member_email);
END;
$$;

-- Pending companies for the signed-in account (confirmed e-mail only), with what the member needs to decide.
CREATE FUNCTION public.my_pending_team_invites()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', i.id, 'company_name', public.owner_sender_name(i.owner_id, NULL), 'role', i.role,
      'all_buildings', i.all_buildings, 'building_count', COALESCE(array_length(i.building_ids, 1), 0),
      'owns_buildings', EXISTS (SELECT 1 FROM public.buildings b WHERE b.owner_id = u.id)
    ) ORDER BY i.created_at), '[]'::jsonb)
  FROM auth.users u
  JOIN public.team_invites i ON i.email = lower(u.email) AND i.expires_at > now()
  WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL AND NOT public.is_managed_tenant()
    AND NOT EXISTS (SELECT 1 FROM public.team_members m WHERE m.member_id = u.id);
$$;

CREATE FUNCTION public.join_team(p_invite uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  account auth.users;
  invite public.team_invites;
BEGIN
  IF actor IS NULL OR public.is_managed_tenant() THEN RAISE EXCEPTION '팀원으로 등록된 이메일로 로그인해 주세요.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO account FROM auth.users WHERE id = actor;
  SELECT * INTO invite FROM public.team_invites WHERE id = p_invite FOR UPDATE;
  IF NOT FOUND OR invite.expires_at <= now() OR lower(account.email) IS DISTINCT FROM invite.email THEN
    RAISE EXCEPTION '팀원 등록을 찾을 수 없습니다. 대표에게 다시 등록을 요청해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  IF account.email_confirmed_at IS NULL THEN RAISE EXCEPTION '이메일 인증을 마친 뒤 다시 로그인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  IF invite.owner_id = actor THEN RAISE EXCEPTION '대표 계정은 팀원이 될 수 없습니다.' USING ERRCODE = 'P0001'; END IF;
  IF EXISTS (SELECT 1 FROM public.team_members WHERE member_id = actor) THEN
    RAISE EXCEPTION '이미 다른 회사의 팀원입니다. 한 계정은 한 회사에만 속할 수 있습니다.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.buildings WHERE owner_id = actor) THEN
    RAISE EXCEPTION '건물을 등록해 쓰고 있는 계정은 팀원이 될 수 없습니다. 팀원용으로 다른 이메일로 가입해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.team_members (member_id, owner_id, role, all_buildings, building_ids)
  VALUES (actor, invite.owner_id, invite.role, invite.all_buildings, invite.building_ids);
  DELETE FROM public.team_invites WHERE id = invite.id;
  RETURN public.my_team_context();
END;
$$;

-- The member turns the company down: the pending entry is removed (the owner sees it disappear from the list).
CREATE FUNCTION public.decline_team(p_invite uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.team_invites i
  USING auth.users u
  WHERE i.id = p_invite AND u.id = auth.uid() AND i.email = lower(u.email) AND u.email_confirmed_at IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION '팀원 등록을 찾을 수 없습니다.' USING ERRCODE = 'P0001'; END IF;
END;
$$;

DROP FUNCTION public.accept_team_invite(text);
DROP FUNCTION public.owner_invite_team_member(text, text, boolean, uuid[]);

REVOKE ALL ON FUNCTION public.owner_add_team_member(text, text, boolean, uuid[]), public.my_pending_team_invites(),
  public.join_team(uuid), public.decline_team(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_add_team_member(text, text, boolean, uuid[]), public.my_pending_team_invites(),
  public.join_team(uuid), public.decline_team(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
