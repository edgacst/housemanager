BEGIN;

-- Starter vs Pro (2026-12-01): both plans keep the core features. Pro adds
--   automatic arrears notices and pre-due notices (server sends nothing for starter companies),
--   the VAT/deemed-rent report (screen) and per-building scope for team members.
-- The one-month trial, enterprise and site operators get the Pro features.
CREATE FUNCTION public.plan_has_pro_features(p_owner uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT plan ->> 'plan' IN ('pro', 'enterprise') OR COALESCE((plan ->> 'trial')::boolean, false) OR COALESCE((plan ->> 'operator')::boolean, false)
  FROM (SELECT public.account_plan(p_owner) AS plan) p;
$$;
REVOKE ALL ON FUNCTION public.plan_has_pro_features(uuid) FROM PUBLIC, anon, authenticated;

-- due_arrears_reminders
CREATE OR REPLACE FUNCTION public.due_arrears_reminders(p_owner uuid, p_respect_start_hour boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  seoul timestamp := now() AT TIME ZONE 'Asia/Seoul';
  today date := seoul::date;
  now_hour integer := extract(hour FROM seoul)::integer;
BEGIN
  IF now_hour < 8 OR now_hour >= 21 THEN RETURN '[]'::jsonb; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(candidate ORDER BY candidate ->> 'building_name', candidate ->> 'room_number')
    FROM (
      SELECT jsonb_build_object(
        'contract_id', c.id, 'owner_id', b.owner_id, 'building_name', b.name, 'room_number', u.room_number,
        'tenant_name', c.tenant_name, 'tenant_email', c.tenant_email, 'tenant_id', l.tenant_id,
        'payment_account', b.fee_notice_account, 'anchor_period', arrears.anchor_period, 'anchor_due', arrears.anchor_due,
        'days_overdue', today - arrears.anchor_due, 'step', stage.step, 'step_count', cardinality(rule.steps),
        'items', arrears.items, 'total', arrears.total,
        'sender_name', public.owner_sender_name(b.owner_id, b.name),
        'reply_to', COALESCE(NULLIF(s.reply_to, ''), owner_account.email, '')
      ) AS candidate
      FROM public.contracts c
      JOIN public.units u ON u.id = c.unit_id
      JOIN public.buildings b ON b.id = u.building_id
      JOIN public.owner_reminder_settings s ON s.owner_id = b.owner_id AND s.enabled
      LEFT JOIN auth.users owner_account ON owner_account.id = b.owner_id
      LEFT JOIN public.tenant_portal_links l ON l.contract_id = c.id
      CROSS JOIN LATERAL (
        SELECT CASE WHEN b.reminder_mode = 'custom' THEN b.reminder_steps ELSE s.steps END AS steps,
          CASE WHEN b.reminder_mode = 'custom' THEN b.reminder_min_amount ELSE s.min_amount END AS min_amount,
          CASE WHEN b.reminder_mode = 'custom' THEN b.reminder_hour ELSE s.send_hour END AS send_hour
      ) rule
      CROSS JOIN LATERAL (
        SELECT items, (SELECT sum((i ->> 'amount')::bigint) FROM jsonb_array_elements(items) i) AS total,
          items -> 0 ->> 'period_ym' AS anchor_period, (items -> 0 ->> 'due_date')::date AS anchor_due
        FROM (SELECT public.deposit_arrears_items(c, today) AS items) found
      ) arrears
      CROSS JOIN LATERAL (
        SELECT max(step_days.position)::smallint AS step FROM unnest(rule.steps) WITH ORDINALITY AS step_days(day, position)
        WHERE today - arrears.anchor_due >= step_days.day
      ) stage
      WHERE b.reminder_mode <> 'off' AND c.status = 'active' AND public.plan_has_pro_features(b.owner_id)
        AND (p_owner IS NULL OR b.owner_id = p_owner)
        AND (NOT p_respect_start_hour OR now_hour >= rule.send_hour)
        AND jsonb_array_length(arrears.items) > 0 AND arrears.total >= rule.min_amount
        AND stage.step IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.arrears_reminders sent
          WHERE sent.contract_id = c.id AND sent.anchor_period = arrears.anchor_period AND sent.step >= stage.step
        )
    ) due
  ), '[]'::jsonb);
END;
$function$;

-- due_pre_due_notices
CREATE OR REPLACE FUNCTION public.due_pre_due_notices(p_owner uuid, p_respect_start_hour boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  seoul timestamp := now() AT TIME ZONE 'Asia/Seoul';
  today date := seoul::date;
  now_hour integer := extract(hour FROM seoul)::integer;
BEGIN
  IF now_hour < 8 OR now_hour >= 21 THEN RETURN '[]'::jsonb; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(candidate ORDER BY candidate ->> 'due_date', candidate ->> 'building_name', candidate ->> 'room_number')
    FROM (
      SELECT jsonb_build_object(
        'contract_id', c.id, 'owner_id', b.owner_id, 'building_name', b.name, 'room_number', u.room_number,
        'tenant_name', c.tenant_name, 'tenant_email', c.tenant_email, 'has_portal', l.tenant_id IS NOT NULL,
        'period_ym', to_char(month.start, 'YYYY-MM'), 'due_date', due.day, 'days_left', due.day - today,
        'amount', bill.remaining, 'items', bill.items, 'payment_account', b.fee_notice_account,
        'sender_name', public.owner_sender_name(b.owner_id, b.name),
        'reply_to', COALESCE(NULLIF(s.reply_to, ''), owner_account.email, '')
      ) AS candidate
      FROM public.contracts c
      JOIN public.units u ON u.id = c.unit_id
      JOIN public.buildings b ON b.id = u.building_id
      JOIN public.owner_reminder_settings s ON s.owner_id = b.owner_id AND s.pre_due_enabled
      LEFT JOIN auth.users owner_account ON owner_account.id = b.owner_id
      LEFT JOIN public.tenant_portal_links l ON l.contract_id = c.id
      CROSS JOIN LATERAL (VALUES (date_trunc('month', today)::date), ((date_trunc('month', today) + interval '1 month')::date)) AS month(start)
      LEFT JOIN public.payments p ON p.contract_id = c.id AND p.period_ym = to_char(month.start, 'YYYY-MM')
      CROSS JOIN LATERAL (
        SELECT COALESCE(p.invoice_due_date, greatest(c.start_date,
          least(month.start + (c.payment_day - 1), (month.start + interval '1 month - 1 day')::date))) AS day
      ) due
      CROSS JOIN LATERAL (
        SELECT CASE WHEN b.reminder_mode = 'custom' THEN b.reminder_hour ELSE s.send_hour END AS send_hour
      ) rule
      CROSS JOIN LATERAL (
        SELECT charge.amount - CASE WHEN p.status = 'partial' THEN greatest(p.amount_paid, 0) ELSE 0 END AS remaining,
          COALESCE(
            (SELECT jsonb_agg(jsonb_build_object('label', item ->> 'label', 'amount', (item ->> 'amount')::bigint))
               FROM public.fee_notices n CROSS JOIN LATERAL jsonb_array_elements(n.items) item WHERE n.payment_id = p.id),
            (SELECT jsonb_agg(line) FROM (
               SELECT jsonb_build_object('label', '월세', 'amount', (terms ->> 'monthly_rent')::bigint) AS line WHERE (terms ->> 'monthly_rent')::bigint > 0
               UNION ALL
               SELECT jsonb_build_object('label', '관리비', 'amount', (terms ->> 'maintenance_fee')::bigint) WHERE (terms ->> 'maintenance_fee')::bigint > 0
             ) lines)
          ) AS items
        FROM (SELECT public.payment_receipt_charge_for_month(p, c, to_char(month.start, 'YYYY-MM')) AS amount) charge
        CROSS JOIN LATERAL (SELECT public.contract_terms_at(c, month.start) AS terms) t
      ) bill
      WHERE c.status = 'active' AND b.reminder_mode <> 'off' AND public.plan_has_pro_features(b.owner_id)
        AND c.tenant_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
        AND (p_owner IS NULL OR b.owner_id = p_owner)
        AND (NOT p_respect_start_hour OR now_hour >= rule.send_hour)
        AND c.start_date <= (month.start + interval '1 month - 1 day')::date AND c.end_date >= month.start
        AND due.day >= today AND due.day <= today + s.pre_due_days
        AND COALESCE(p.status, 'unpaid') <> 'paid' AND bill.remaining > 0
        AND NOT EXISTS (SELECT 1 FROM public.pre_due_notices sent WHERE sent.contract_id = c.id AND sent.period_ym = to_char(month.start, 'YYYY-MM'))
    ) due_list
  ), '[]'::jsonb);
END;
$function$;

-- owner_add_team_member
CREATE OR REPLACE FUNCTION public.owner_add_team_member(p_email text, p_role text, p_all_buildings boolean, p_building_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  IF NOT COALESCE(p_all_buildings, true) AND NOT public.plan_has_pro_features(owner) THEN
    RAISE EXCEPTION '건물별 담당 지정은 프로 요금제 기능입니다. 스타터에서는 모든 건물을 맡는 팀원으로 등록해 주세요.' USING ERRCODE = 'P0001';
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
$function$;

-- owner_update_team_member
CREATE OR REPLACE FUNCTION public.owner_update_team_member(p_member uuid, p_role text, p_all_buildings boolean, p_building_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  owner uuid := public.require_company_owner();
BEGIN
  IF p_role NOT IN ('admin', 'cashier', 'accountant', 'viewer') THEN RAISE EXCEPTION '역할을 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  -- 스타터는 새로 건물별 담당을 정할 수 없다. 이미 정해 둔 담당 건물을 그대로 두고 역할만 바꾸는 것은 허용한다.
  IF NOT COALESCE(p_all_buildings, true) AND NOT public.plan_has_pro_features(owner) AND NOT EXISTS (
    SELECT 1 FROM public.team_members m WHERE m.member_id = p_member AND m.owner_id = owner AND NOT m.all_buildings
      AND m.building_ids = public.clean_building_scope(owner, false, p_building_ids)
  ) THEN
    RAISE EXCEPTION '건물별 담당 지정은 프로 요금제 기능입니다.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.team_members SET role = p_role, all_buildings = COALESCE(p_all_buildings, true),
    building_ids = public.clean_building_scope(owner, COALESCE(p_all_buildings, true), p_building_ids)
  WHERE member_id = p_member AND owner_id = owner;
  IF NOT FOUND THEN RAISE EXCEPTION '팀원을 찾을 수 없습니다.' USING ERRCODE = 'P0001'; END IF;
END;
$function$;

-- owner_plan_usage: tell the screen whether the Pro features are on
CREATE OR REPLACE FUNCTION public.owner_plan_usage()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  owner uuid := public.acting_owner();
BEGIN
  IF owner IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN public.account_plan(owner) || jsonb_build_object(
    'pro_features', public.plan_has_pro_features(owner),
    'usage', jsonb_build_object(
      'buildings', (SELECT count(*) FROM public.buildings WHERE owner_id = owner),
      'units', (SELECT count(*) FROM public.units u JOIN public.buildings b ON b.id = u.building_id WHERE b.owner_id = owner),
      'members', public.team_member_count(owner)
    ),
    'request', (SELECT jsonb_build_object('plan', r.plan, 'created_at', r.created_at)
      FROM public.subscription_requests r WHERE r.owner_id = owner AND r.status = 'requested')
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
