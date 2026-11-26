CREATE TABLE public.building_staff (
  building_id uuid REFERENCES public.buildings(id) ON DELETE CASCADE,
  member_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('viewer', 'operator')),
  PRIMARY KEY (building_id, member_id)
);
CREATE INDEX building_staff_member_idx ON public.building_staff (member_id);

CREATE TABLE public.building_staff_invites (
  building_id uuid PRIMARY KEY REFERENCES public.buildings(id) ON DELETE CASCADE,
  code_hash bytea NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('viewer', 'operator')),
  expires_at timestamptz NOT NULL
);

ALTER TABLE public.building_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.building_staff_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.building_staff, public.building_staff_invites FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.owner_building_staff(p_building uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.buildings WHERE id = p_building AND owner_id = auth.uid()) THEN
    RAISE EXCEPTION '이 건물의 소유자만 직원을 관리할 수 있습니다.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'members', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.member_id, 'email', u.email, 'role', s.role) ORDER BY u.email, s.member_id)
      FROM public.building_staff s JOIN auth.users u ON u.id = s.member_id WHERE s.building_id = p_building), '[]'::jsonb),
    'invite_expires_at', (SELECT expires_at FROM public.building_staff_invites WHERE building_id = p_building AND expires_at > now())
  );
END;
$$;

CREATE FUNCTION public.owner_issue_staff_invite(p_building uuid, p_role text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  code text;
BEGIN
  PERFORM 1 FROM public.buildings WHERE id = p_building AND owner_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '이 건물에 접근할 권한이 없습니다.' USING ERRCODE = '42501'; END IF;
  code := replace(gen_random_uuid()::text, '-', '');
  INSERT INTO public.building_staff_invites (building_id, code_hash, role, expires_at)
  VALUES (p_building, sha256(convert_to(code, 'UTF8')), p_role, now() + interval '24 hours')
  ON CONFLICT (building_id) DO UPDATE SET code_hash = EXCLUDED.code_hash, role = EXCLUDED.role, expires_at = EXCLUDED.expires_at;
  RETURN code;
END;
$$;

CREATE FUNCTION public.owner_revoke_staff(p_building uuid, p_member uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.buildings WHERE id = p_building AND owner_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '이 건물에 접근할 권한이 없습니다.' USING ERRCODE = '42501'; END IF;
  IF p_member IS NULL THEN
    DELETE FROM public.building_staff_invites WHERE building_id = p_building;
  ELSE
    DELETE FROM public.building_staff WHERE building_id = p_building AND member_id = p_member;
  END IF;
END;
$$;

CREATE FUNCTION public.claim_staff_invite(p_code text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  target uuid;
  landlord uuid;
  invite_hash bytea;
  assigned_role text;
BEGIN
  IF actor IS NULL OR p_code IS NULL OR p_code !~ '^[0-9a-fA-F]{32}$' THEN RAISE EXCEPTION '유효한 직원 초대 코드를 입력해 주세요.'; END IF;
  invite_hash := sha256(convert_to(lower(p_code), 'UTF8'));
  SELECT building_id INTO target FROM public.building_staff_invites WHERE code_hash = invite_hash AND expires_at > now();
  SELECT owner_id INTO landlord FROM public.buildings WHERE id = target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '초대 코드가 만료되었거나 이미 사용되었습니다.'; END IF;
  IF landlord = actor THEN RAISE EXCEPTION '직원 계정으로 로그인해 주세요.'; END IF;
  DELETE FROM public.building_staff_invites WHERE building_id = target AND code_hash = invite_hash AND expires_at > now()
    RETURNING role INTO assigned_role;
  IF NOT FOUND THEN RAISE EXCEPTION '초대 코드가 만료되었거나 이미 사용되었습니다.'; END IF;
  INSERT INTO public.building_staff (building_id, member_id, role) VALUES (target, actor, assigned_role)
  ON CONFLICT (building_id, member_id) DO UPDATE SET role = EXCLUDED.role;
END;
$$;

CREATE FUNCTION public.staff_ledger()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH dates AS (
    SELECT (now() AT TIME ZONE 'Asia/Seoul')::date AS today
  ), period AS (
    SELECT today, date_trunc('month', today)::date AS month_start, to_char(today, 'YYYY-MM') AS ym FROM dates
  )
  SELECT jsonb_build_object('month', p.ym, 'buildings', COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'id', b.id, 'name', b.name, 'role', s.role,
    'unit_count', (SELECT count(*) FROM public.units u WHERE u.building_id = b.id),
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'contract_id', c.id, 'room', u.room_number, 'tenant', c.tenant_name,
      'expected', COALESCE(pay.invoice_rent::bigint + pay.invoice_fee, greatest(0, c.monthly_rent::bigint + c.maintenance_fee)),
      'due_date', COALESCE(pay.invoice_due_date, greatest(p.month_start + c.payment_day - 1, c.start_date)),
      'payment', CASE WHEN pay.id IS NOT NULL THEN jsonb_build_object('id', pay.id, 'status', pay.status, 'amount', pay.amount_paid, 'date', pay.paid_at) END
    ) ORDER BY u.room_number, c.id)
    FROM public.units u JOIN public.contracts c ON c.unit_id = u.id
    LEFT JOIN public.payments pay ON pay.contract_id = c.id AND pay.period_ym = p.ym
    WHERE u.building_id = b.id AND c.status = 'active' AND c.start_date <= p.today AND c.end_date >= p.month_start), '[]'::jsonb)
  ) ORDER BY b.name, b.id) FROM public.building_staff s JOIN public.buildings b ON b.id = s.building_id
  WHERE s.member_id = auth.uid()), '[]'::jsonb)) FROM period p;
$$;

CREATE FUNCTION public.staff_record_payment(p_contract uuid, p_month text, p_status text, p_amount integer, p_date date, p_expected jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  target public.contracts;
  previous public.payments;
  previous_state jsonb := 'null'::jsonb;
  building uuid;
  landlord uuid;
  billed bigint;
BEGIN
  IF p_month IS DISTINCT FROM to_char(today, 'YYYY-MM') THEN RAISE EXCEPTION '이번 달 수납만 처리할 수 있습니다.'; END IF;
  SELECT b.id, b.owner_id INTO building, landlord FROM public.contracts c JOIN public.units u ON u.id = c.unit_id
    JOIN public.buildings b ON b.id = u.building_id JOIN public.building_staff s ON s.building_id = b.id
    WHERE c.id = p_contract AND s.member_id = auth.uid() AND s.role = 'operator' FOR SHARE OF b;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.building_staff WHERE building_id = building AND member_id = auth.uid() AND role = 'operator') THEN
    RAISE EXCEPTION '이 건물의 수납 처리 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  SELECT c.* INTO target FROM public.contracts c JOIN public.units u ON u.id = c.unit_id
    WHERE c.id = p_contract AND u.building_id = building AND c.status = 'active'
      AND c.start_date <= today AND c.end_date >= date_trunc('month', today)::date FOR SHARE OF c, u;
  IF NOT FOUND THEN RAISE EXCEPTION '현재 처리할 수 없는 계약입니다.'; END IF;
  SELECT * INTO previous FROM public.payments WHERE contract_id = p_contract AND period_ym = p_month FOR UPDATE;
  IF previous.id IS NOT NULL THEN
    previous_state := jsonb_build_object('id', previous.id, 'status', previous.status, 'amount', previous.amount_paid, 'date', previous.paid_at);
  END IF;
  IF COALESCE(p_expected, 'null'::jsonb) IS DISTINCT FROM previous_state THEN
    RAISE EXCEPTION '수납 기록이 바뀌었습니다. 새로고침 후 다시 시도해 주세요.';
  END IF;
  billed := COALESCE(previous.invoice_rent::bigint + previous.invoice_fee, target.monthly_rent::bigint + target.maintenance_fee);
  IF p_status IS NULL OR p_amount IS NULL OR NOT (
    (p_status = 'unpaid' AND p_amount = 0 AND p_date IS NULL) OR
    (p_status = 'paid' AND p_amount = billed AND p_amount > 0 AND p_date IS NOT NULL AND p_date <= today) OR
    (p_status = 'partial' AND p_amount > 0 AND p_amount < billed AND p_date IS NOT NULL AND p_date <= today)
  ) THEN RAISE EXCEPTION '납부 금액, 상태 또는 날짜를 확인해 주세요.'; END IF;
  IF previous.id IS NOT NULL THEN
    UPDATE public.payments SET status = p_status, amount_paid = p_amount, paid_at = p_date WHERE id = previous.id;
  ELSE
    INSERT INTO public.payments (contract_id, owner_id, period_ym, status, amount_paid, paid_at)
    VALUES (p_contract, landlord, p_month, p_status, p_amount, p_date);
  END IF;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION '수납 기록이 바뀌었습니다. 새로고침 후 다시 시도해 주세요.';
END;
$$;

REVOKE ALL ON FUNCTION public.owner_building_staff(uuid), public.owner_issue_staff_invite(uuid, text),
  public.owner_revoke_staff(uuid, uuid), public.claim_staff_invite(text), public.staff_ledger(),
  public.staff_record_payment(uuid, text, text, integer, date, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_building_staff(uuid), public.owner_issue_staff_invite(uuid, text),
  public.owner_revoke_staff(uuid, uuid), public.claim_staff_invite(text), public.staff_ledger(),
  public.staff_record_payment(uuid, text, text, integer, date, jsonb) TO authenticated;
