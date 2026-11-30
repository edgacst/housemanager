BEGIN;

-- Team members (sub-accounts) of a subscriber company. A member belongs to exactly one company (owner)
-- and works on all of the company's buildings or on selected ones, with one of four roles.
CREATE TABLE public.team_members (
  member_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin', 'cashier', 'accountant', 'viewer')),
  all_buildings boolean NOT NULL DEFAULT true,
  building_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (member_id <> owner_id)
);
CREATE INDEX team_members_owner_idx ON public.team_members (owner_id);

-- Invites are tied to an e-mail address; only the account with that confirmed address can accept.
CREATE TABLE public.team_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(btrim(email)) AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' AND char_length(email) <= 254),
  role text NOT NULL CHECK (role IN ('admin', 'cashier', 'accountant', 'viewer')),
  all_buildings boolean NOT NULL DEFAULT true,
  building_ids uuid[] NOT NULL DEFAULT '{}',
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, email)
);

ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.team_members, public.team_invites FROM PUBLIC, anon, authenticated;

/* ───────────── Who is acting, and what may they do ───────────── */

-- The company whose data the signed-in user works on: their own account, or the company they are a member of.
CREATE FUNCTION public.acting_owner()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT m.owner_id FROM public.team_members m WHERE m.member_id = auth.uid()), auth.uid());
$$;

-- Permissions per role: view, payments (수납·고지서), expenses (지출·정산), manage (건물·호실·계약 등록과 관리).
-- Owner-only work (plans, team, backups, deleting buildings, reminder rules) is checked separately.
CREATE FUNCTION public.team_role_allows(p_role text, p_permission text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_role
    WHEN 'admin' THEN p_permission IN ('view', 'payments', 'expenses', 'manage')
    WHEN 'cashier' THEN p_permission IN ('view', 'payments')
    WHEN 'accountant' THEN p_permission IN ('view', 'expenses')
    WHEN 'viewer' THEN p_permission = 'view'
    ELSE false END;
$$;

-- True when the signed-in user owns the building, or is a member whose role allows p_permission on it.
CREATE FUNCTION public.building_access(p_building uuid, p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.buildings b
    WHERE b.id = p_building AND (
      b.owner_id = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.team_members m
        WHERE m.member_id = auth.uid() AND m.owner_id = b.owner_id
          AND public.team_role_allows(m.role, p_permission)
          AND (m.all_buildings OR b.id = ANY (m.building_ids))
      )
    )
  );
$$;

CREATE FUNCTION public.unit_access(p_unit uuid, p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.building_access((SELECT u.building_id FROM public.units u WHERE u.id = p_unit), p_permission);
$$;

CREATE FUNCTION public.contract_access(p_contract uuid, p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.building_access((
    SELECT u.building_id FROM public.contracts c JOIN public.units u ON u.id = c.unit_id WHERE c.id = p_contract
  ), p_permission);
$$;

-- True only for the company owner account itself (not for members).
CREATE FUNCTION public.is_company_owner()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.team_members m WHERE m.member_id = auth.uid());
$$;

-- Existing landlord actions on a contract (files, portal, deposit, checklists) now allow members with manage rights.
CREATE OR REPLACE FUNCTION public.is_contract_landlord(p_contract_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT public.contract_access(p_contract_id, 'manage');
$$;

/* ───────────── New rows always belong to the company that owns the building ───────────── */

CREATE FUNCTION public.assign_company_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid;
BEGIN
  owner := CASE TG_TABLE_NAME
    WHEN 'buildings' THEN CASE WHEN current_setting('role', true) = 'authenticated' THEN public.acting_owner() ELSE NEW.owner_id END
    WHEN 'units' THEN (SELECT b.owner_id FROM public.buildings b WHERE b.id = NEW.building_id)
    WHEN 'expenses' THEN (SELECT b.owner_id FROM public.buildings b WHERE b.id = NEW.building_id)
    WHEN 'contracts' THEN (SELECT b.owner_id FROM public.units u JOIN public.buildings b ON b.id = u.building_id WHERE u.id = NEW.unit_id)
    WHEN 'payments' THEN (SELECT b.owner_id FROM public.contracts c JOIN public.units u ON u.id = c.unit_id
      JOIN public.buildings b ON b.id = u.building_id WHERE c.id = NEW.contract_id)
  END;
  IF owner IS NOT NULL THEN NEW.owner_id := owner; END IF;
  RETURN NEW;
END;
$$;

-- Named to run before the other insert triggers (plan limits check the company's usage).
CREATE TRIGGER aa_assign_company_owner BEFORE INSERT ON public.buildings FOR EACH ROW EXECUTE FUNCTION public.assign_company_owner();
CREATE TRIGGER aa_assign_company_owner BEFORE INSERT ON public.units FOR EACH ROW EXECUTE FUNCTION public.assign_company_owner();
CREATE TRIGGER aa_assign_company_owner BEFORE INSERT ON public.contracts FOR EACH ROW EXECUTE FUNCTION public.assign_company_owner();
CREATE TRIGGER aa_assign_company_owner BEFORE INSERT ON public.payments FOR EACH ROW EXECUTE FUNCTION public.assign_company_owner();
CREATE TRIGGER aa_assign_company_owner BEFORE INSERT ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.assign_company_owner();

/* ───────────── Row access: owner, or member with the needed permission ───────────── */

DROP POLICY select_own_buildings ON public.buildings;
DROP POLICY insert_own_buildings ON public.buildings;
DROP POLICY update_own_buildings ON public.buildings;
DROP POLICY delete_own_buildings ON public.buildings;
CREATE POLICY buildings_view ON public.buildings FOR SELECT TO authenticated USING (public.building_access(id, 'view'));
-- New buildings: the owner, or an admin member who works on all buildings.
CREATE POLICY buildings_insert ON public.buildings FOR INSERT TO authenticated WITH CHECK (
  owner_id = public.acting_owner() AND (public.is_company_owner() OR EXISTS (
    SELECT 1 FROM public.team_members m WHERE m.member_id = auth.uid() AND m.role = 'admin' AND m.all_buildings)));
CREATE POLICY buildings_update ON public.buildings FOR UPDATE TO authenticated
  USING (public.building_access(id, 'manage')) WITH CHECK (public.building_access(id, 'manage'));
-- Deleting a building removes all of its records, so only the owner can do it.
CREATE POLICY buildings_delete ON public.buildings FOR DELETE TO authenticated USING (owner_id = auth.uid() AND public.is_company_owner());

DROP POLICY select_own_units ON public.units;
DROP POLICY insert_own_units ON public.units;
DROP POLICY update_own_units ON public.units;
DROP POLICY delete_own_units ON public.units;
CREATE POLICY units_view ON public.units FOR SELECT TO authenticated USING (public.building_access(building_id, 'view'));
CREATE POLICY units_insert ON public.units FOR INSERT TO authenticated WITH CHECK (public.building_access(building_id, 'manage'));
CREATE POLICY units_update ON public.units FOR UPDATE TO authenticated
  USING (public.building_access(building_id, 'manage')) WITH CHECK (public.building_access(building_id, 'manage'));
CREATE POLICY units_delete ON public.units FOR DELETE TO authenticated USING (public.building_access(building_id, 'manage'));

DROP POLICY select_own_contracts ON public.contracts;
DROP POLICY insert_own_contracts ON public.contracts;
DROP POLICY update_own_contracts ON public.contracts;
DROP POLICY delete_own_contracts ON public.contracts;
CREATE POLICY contracts_view ON public.contracts FOR SELECT TO authenticated USING (public.unit_access(unit_id, 'view'));
CREATE POLICY contracts_insert ON public.contracts FOR INSERT TO authenticated WITH CHECK (public.unit_access(unit_id, 'manage'));
CREATE POLICY contracts_update ON public.contracts FOR UPDATE TO authenticated
  USING (public.unit_access(unit_id, 'manage')) WITH CHECK (public.unit_access(unit_id, 'manage'));
CREATE POLICY contracts_delete ON public.contracts FOR DELETE TO authenticated USING (public.unit_access(unit_id, 'manage'));

DROP POLICY select_own_payments ON public.payments;
DROP POLICY insert_own_payments ON public.payments;
DROP POLICY update_own_payments ON public.payments;
DROP POLICY delete_own_payments ON public.payments;
CREATE POLICY payments_view ON public.payments FOR SELECT TO authenticated USING (public.contract_access(contract_id, 'view'));
CREATE POLICY payments_insert ON public.payments FOR INSERT TO authenticated WITH CHECK (public.contract_access(contract_id, 'payments'));
CREATE POLICY payments_update ON public.payments FOR UPDATE TO authenticated
  USING (public.contract_access(contract_id, 'payments')) WITH CHECK (public.contract_access(contract_id, 'payments'));
CREATE POLICY payments_delete ON public.payments FOR DELETE TO authenticated USING (public.contract_access(contract_id, 'manage'));

DROP POLICY own_expenses ON public.expenses;
CREATE POLICY expenses_view ON public.expenses FOR SELECT TO authenticated USING (public.building_access(building_id, 'view'));
CREATE POLICY expenses_insert ON public.expenses FOR INSERT TO authenticated WITH CHECK (public.building_access(building_id, 'expenses'));
CREATE POLICY expenses_update ON public.expenses FOR UPDATE TO authenticated
  USING (public.building_access(building_id, 'expenses')) WITH CHECK (public.building_access(building_id, 'expenses'));
CREATE POLICY expenses_delete ON public.expenses FOR DELETE TO authenticated USING (public.building_access(building_id, 'expenses'));

-- Contract records: members with view rights can read; editing stays with is_contract_landlord (manage).
CREATE POLICY contract_checklists_view ON public.contract_checklists FOR SELECT TO authenticated USING (public.contract_access(contract_id, 'view'));
CREATE POLICY contract_deposit_settlements_view ON public.contract_deposit_settlements FOR SELECT TO authenticated USING (public.contract_access(contract_id, 'view'));
CREATE POLICY contract_files_view ON public.contract_files FOR SELECT TO authenticated USING (content IS NOT NULL AND public.contract_access(contract_id, 'view'));

DROP POLICY fee_notices_owner_read ON public.fee_notices;
CREATE POLICY fee_notices_view ON public.fee_notices FOR SELECT TO authenticated
  USING (public.contract_access((SELECT p.contract_id FROM public.payments p WHERE p.id = payment_id), 'view'));

DROP POLICY arrears_reminders_owner_read ON public.arrears_reminders;
CREATE POLICY arrears_reminders_view ON public.arrears_reminders FOR SELECT TO authenticated USING (public.contract_access(contract_id, 'view'));

-- Company-level settings: members can read them; only the owner changes them.
DROP POLICY account_subscriptions_own_read ON public.account_subscriptions;
CREATE POLICY account_subscriptions_company_read ON public.account_subscriptions FOR SELECT TO authenticated USING (owner_id = public.acting_owner());
DROP POLICY owner_reminder_settings_own ON public.owner_reminder_settings;
CREATE POLICY owner_reminder_settings_company_read ON public.owner_reminder_settings FOR SELECT TO authenticated USING (owner_id = public.acting_owner());
CREATE POLICY owner_reminder_settings_owner_write ON public.owner_reminder_settings FOR ALL TO authenticated
  USING (owner_id = auth.uid() AND public.is_company_owner()) WITH CHECK (owner_id = auth.uid() AND public.is_company_owner());

/* ───────────── Team management (owner only) ───────────── */

CREATE FUNCTION public.require_company_owner()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_managed_tenant() OR NOT public.is_company_owner() THEN
    RAISE EXCEPTION '대표 계정만 팀원을 관리할 수 있습니다.' USING ERRCODE = '42501';
  END IF;
  RETURN auth.uid();
END;
$$;

CREATE FUNCTION public.team_member_count(p_owner uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (SELECT count(*) FROM public.team_members WHERE owner_id = p_owner)::integer
    + (SELECT count(*) FROM public.team_invites WHERE owner_id = p_owner AND expires_at > now())::integer;
$$;

CREATE FUNCTION public.clean_building_scope(p_owner uuid, p_all boolean, p_buildings uuid[])
RETURNS uuid[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  cleaned uuid[];
BEGIN
  IF p_all THEN RETURN '{}'; END IF;
  SELECT COALESCE(array_agg(DISTINCT b.id), '{}') INTO cleaned
  FROM public.buildings b WHERE b.owner_id = p_owner AND b.id = ANY (COALESCE(p_buildings, '{}'));
  IF cardinality(cleaned) = 0 THEN RAISE EXCEPTION '담당할 건물을 하나 이상 골라 주세요.' USING ERRCODE = 'P0001'; END IF;
  RETURN cleaned;
END;
$$;

CREATE FUNCTION public.owner_team()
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
        'expires_at', i.expires_at, 'expired', i.expires_at <= now()
      ) ORDER BY i.created_at)
      FROM public.team_invites i WHERE i.owner_id = owner), '[]'::jsonb),
    'limit', public.account_plan(owner) -> 'limits' -> 'members',
    'used', public.team_member_count(owner)
  );
END;
$$;

-- Creates or renews an invite for an e-mail address and returns the one-time code for the invite link.
CREATE FUNCTION public.owner_invite_team_member(p_email text, p_role text, p_all_buildings boolean, p_building_ids uuid[])
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid := public.require_company_owner();
  invite_email text := lower(btrim(COALESCE(p_email, '')));
  plan jsonb;
  member_limit integer;
  code text;
  scope uuid[];
BEGIN
  IF invite_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' OR char_length(invite_email) > 254 THEN
    RAISE EXCEPTION '초대할 이메일 주소를 확인해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  IF p_role NOT IN ('admin', 'cashier', 'accountant', 'viewer') THEN RAISE EXCEPTION '역할을 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  IF EXISTS (SELECT 1 FROM auth.users u WHERE u.id = owner AND lower(u.email) = invite_email) THEN
    RAISE EXCEPTION '대표 계정 이메일은 팀원으로 초대할 수 없습니다.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.team_members m JOIN auth.users u ON u.id = m.member_id WHERE lower(u.email) = invite_email) THEN
    RAISE EXCEPTION '이미 다른 회사 또는 이 회사의 팀원으로 등록된 이메일입니다.' USING ERRCODE = 'P0001';
  END IF;
  scope := public.clean_building_scope(owner, COALESCE(p_all_buildings, true), p_building_ids);

  PERFORM pg_advisory_xact_lock(hashtext('team:' || owner::text));
  plan := public.account_plan(owner);
  IF (plan ->> 'expired')::boolean THEN
    RAISE EXCEPTION '이용 기간이 끝나 팀원을 초대할 수 없습니다. 요금제를 확인해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  member_limit := (plan -> 'limits' ->> 'members')::integer;
  IF member_limit IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.team_invites i WHERE i.owner_id = owner AND i.email = invite_email AND i.expires_at > now())
    AND public.team_member_count(owner) >= member_limit THEN
    RAISE EXCEPTION '현재 요금제(%)는 팀원을 %명까지 둘 수 있습니다. 더 초대하려면 요금제를 변경해 주세요.',
      public.plan_label(plan ->> 'plan'), member_limit USING ERRCODE = 'P0001';
  END IF;

  code := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO public.team_invites AS i (owner_id, email, role, all_buildings, building_ids, token_hash, expires_at)
  VALUES (owner, invite_email, p_role, COALESCE(p_all_buildings, true), scope, sha256(convert_to(code, 'UTF8')), now() + interval '7 days')
  ON CONFLICT (owner_id, email) DO UPDATE SET role = EXCLUDED.role, all_buildings = EXCLUDED.all_buildings,
    building_ids = EXCLUDED.building_ids, token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, created_at = now();
  RETURN code;
END;
$$;

CREATE FUNCTION public.owner_cancel_team_invite(p_invite uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid := public.require_company_owner();
BEGIN
  DELETE FROM public.team_invites WHERE id = p_invite AND owner_id = owner;
END;
$$;

CREATE FUNCTION public.owner_update_team_member(p_member uuid, p_role text, p_all_buildings boolean, p_building_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid := public.require_company_owner();
BEGIN
  IF p_role NOT IN ('admin', 'cashier', 'accountant', 'viewer') THEN RAISE EXCEPTION '역할을 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  UPDATE public.team_members SET role = p_role, all_buildings = COALESCE(p_all_buildings, true),
    building_ids = public.clean_building_scope(owner, COALESCE(p_all_buildings, true), p_building_ids)
  WHERE member_id = p_member AND owner_id = owner;
  IF NOT FOUND THEN RAISE EXCEPTION '팀원을 찾을 수 없습니다.' USING ERRCODE = 'P0001'; END IF;
END;
$$;

CREATE FUNCTION public.owner_remove_team_member(p_member uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid := public.require_company_owner();
BEGIN
  DELETE FROM public.team_members WHERE member_id = p_member AND owner_id = owner;
  IF NOT FOUND THEN RAISE EXCEPTION '팀원을 찾을 수 없습니다.' USING ERRCODE = 'P0001'; END IF;
END;
$$;

-- The invited person accepts with the code from the link, signed in with the invited, confirmed e-mail.
CREATE FUNCTION public.accept_team_invite(p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  account auth.users;
  invite public.team_invites;
BEGIN
  IF actor IS NULL OR public.is_managed_tenant() THEN RAISE EXCEPTION '초대받은 이메일로 로그인해 주세요.' USING ERRCODE = '42501'; END IF;
  IF p_code IS NULL OR p_code !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION '초대 링크를 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO account FROM auth.users WHERE id = actor;
  SELECT * INTO invite FROM public.team_invites WHERE token_hash = sha256(convert_to(p_code, 'UTF8')) FOR UPDATE;
  IF NOT FOUND OR invite.expires_at <= now() THEN
    RAISE EXCEPTION '초대가 만료되었거나 이미 사용되었습니다. 대표에게 다시 초대를 요청해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  IF lower(account.email) IS DISTINCT FROM invite.email THEN
    RAISE EXCEPTION '초대받은 이메일(%)로 로그인해 주세요.', invite.email USING ERRCODE = 'P0001';
  END IF;
  IF account.email_confirmed_at IS NULL THEN RAISE EXCEPTION '이메일 인증을 마친 뒤 다시 시도해 주세요.' USING ERRCODE = 'P0001'; END IF;
  IF invite.owner_id = actor THEN RAISE EXCEPTION '대표 계정은 팀원이 될 수 없습니다.' USING ERRCODE = 'P0001'; END IF;
  IF EXISTS (SELECT 1 FROM public.team_members WHERE member_id = actor) THEN
    RAISE EXCEPTION '이미 다른 회사의 팀원입니다. 한 계정은 한 회사에만 속할 수 있습니다.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.buildings WHERE owner_id = actor) THEN
    RAISE EXCEPTION '건물을 등록한 대표 계정은 팀원이 될 수 없습니다. 팀원용으로 다른 이메일 계정을 만들어 주세요.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.team_members (member_id, owner_id, role, all_buildings, building_ids)
  VALUES (actor, invite.owner_id, invite.role, invite.all_buildings, invite.building_ids);
  DELETE FROM public.team_invites WHERE id = invite.id;
  RETURN public.my_team_context();
END;
$$;

-- What the screens need to know about the signed-in user's place in a company.
CREATE FUNCTION public.my_team_context()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN m.member_id IS NULL THEN jsonb_build_object('is_member', false, 'owner_id', auth.uid(),
      'permissions', jsonb_build_array('view', 'payments', 'expenses', 'manage', 'owner'))
    ELSE jsonb_build_object('is_member', true, 'owner_id', m.owner_id,
      'company_name', COALESCE(NULLIF(btrim(o.raw_user_meta_data ->> 'company_name'), ''), NULLIF(btrim(o.raw_user_meta_data ->> 'full_name'), ''), o.email),
      'role', m.role, 'all_buildings', m.all_buildings, 'building_ids', m.building_ids,
      'permissions', (SELECT jsonb_agg(p) FROM unnest(ARRAY['view', 'payments', 'expenses', 'manage']) p WHERE public.team_role_allows(m.role, p)))
  END
  FROM (SELECT auth.uid() AS id) me
  LEFT JOIN public.team_members m ON m.member_id = me.id
  LEFT JOIN auth.users o ON o.id = m.owner_id;
$$;

-- A member can leave the company.
CREATE FUNCTION public.leave_team()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.team_members WHERE member_id = auth.uid();
$$;

-- Plan usage counts team members (active and invited).
CREATE OR REPLACE FUNCTION public.owner_plan_usage()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid := public.acting_owner();
BEGIN
  IF owner IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN public.account_plan(owner) || jsonb_build_object(
    'usage', jsonb_build_object(
      'buildings', (SELECT count(*) FROM public.buildings WHERE owner_id = owner),
      'units', (SELECT count(*) FROM public.units u JOIN public.buildings b ON b.id = u.building_id WHERE b.owner_id = owner),
      'members', public.team_member_count(owner)
    ),
    'request', (SELECT jsonb_build_object('plan', r.plan, 'created_at', r.created_at)
      FROM public.subscription_requests r WHERE r.owner_id = owner AND r.status = 'requested')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.acting_owner(), public.team_role_allows(text, text), public.building_access(uuid, text),
  public.unit_access(uuid, text), public.contract_access(uuid, text), public.is_company_owner(), public.assign_company_owner(),
  public.require_company_owner(), public.team_member_count(uuid), public.clean_building_scope(uuid, boolean, uuid[]),
  public.owner_team(), public.owner_invite_team_member(text, text, boolean, uuid[]), public.owner_cancel_team_invite(uuid),
  public.owner_update_team_member(uuid, text, boolean, uuid[]), public.owner_remove_team_member(uuid),
  public.accept_team_invite(text), public.my_team_context(), public.leave_team() FROM PUBLIC, anon;
-- Policies and functions call these helpers as the signed-in user.
GRANT EXECUTE ON FUNCTION public.acting_owner(), public.team_role_allows(text, text), public.building_access(uuid, text),
  public.unit_access(uuid, text), public.contract_access(uuid, text), public.is_company_owner(),
  public.owner_team(), public.owner_invite_team_member(text, text, boolean, uuid[]), public.owner_cancel_team_invite(uuid),
  public.owner_update_team_member(uuid, text, boolean, uuid[]), public.owner_remove_team_member(uuid),
  public.accept_team_invite(text), public.my_team_context(), public.leave_team() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.assign_company_owner(), public.require_company_owner(), public.team_member_count(uuid),
  public.clean_building_scope(uuid, boolean, uuid[]) FROM authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
