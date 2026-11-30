BEGIN;

ALTER TABLE public.contracts ADD COLUMN renewal_history jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK (jsonb_typeof(renewal_history) = 'array');

CREATE FUNCTION public.contract_latest_terms(c public.contracts)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'start_date', COALESCE((c.renewal_history -> -1 -> 'next' ->> 'start_date')::date, c.start_date),
    'end_date', c.end_date, 'deposit', c.deposit, 'monthly_rent', c.monthly_rent, 'maintenance_fee', c.maintenance_fee
  );
$$;

CREATE FUNCTION public.contract_terms_at(c public.contracts, p_day date)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT item -> 'previous' FROM jsonb_array_elements(c.renewal_history) WITH ORDINALITY AS history(item, position)
    WHERE (item -> 'next' ->> 'start_date')::date > p_day ORDER BY position LIMIT 1
  ), public.contract_latest_terms(c));
$$;

CREATE FUNCTION public.protect_contract_renewal_history()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.renewal_history <> '[]'::jsonb THEN
        RAISE EXCEPTION '계약 갱신 기능을 사용해 주세요.' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.renewal_history IS DISTINCT FROM OLD.renewal_history THEN
      RAISE EXCEPTION '계약 갱신 기능을 사용해 주세요.' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF jsonb_array_length(NEW.renewal_history) > 0 AND (
    NEW.start_date >= (NEW.renewal_history -> 0 -> 'next' ->> 'start_date')::date
    OR NEW.end_date <= (NEW.renewal_history -> -1 -> 'next' ->> 'start_date')::date
  ) THEN
    RAISE EXCEPTION '갱신 이력과 계약 기간이 맞는지 확인해 주세요.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER protect_contract_renewal_history BEFORE INSERT OR UPDATE OF renewal_history, start_date, end_date ON public.contracts
FOR EACH ROW EXECUTE FUNCTION public.protect_contract_renewal_history();

CREATE FUNCTION public.owner_renew_contract(p_contract uuid, p_expected jsonb, p_end_date date,
  p_deposit integer, p_monthly_rent integer, p_maintenance_fee integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  prior public.contracts;
  previous_terms jsonb;
  next_terms jsonb;
  next_start date;
  saved_history jsonb;
BEGIN
  SELECT c.* INTO prior FROM public.contracts c
  JOIN public.units u ON u.id = c.unit_id JOIN public.buildings b ON b.id = u.building_id
  WHERE c.id = p_contract AND b.owner_id = auth.uid() AND NOT public.is_managed_tenant()
  FOR UPDATE OF c FOR SHARE OF u, b;
  IF NOT FOUND THEN RAISE EXCEPTION '이 계약을 갱신할 권한이 없습니다.' USING ERRCODE = '42501'; END IF;
  IF prior.status <> 'active' THEN RAISE EXCEPTION '종료 처리된 계약은 계약 다시 진행 후 갱신할 수 있습니다.'; END IF;
  IF p_expected IS DISTINCT FROM jsonb_build_object('start_date', prior.start_date, 'end_date', prior.end_date, 'unit_id', prior.unit_id,
    'deposit', prior.deposit, 'monthly_rent', prior.monthly_rent, 'maintenance_fee', prior.maintenance_fee,
    'tenant_name', prior.tenant_name, 'tenant_phone', prior.tenant_phone) THEN
    RAISE EXCEPTION '계약 정보가 바뀌었습니다. 새로고침 후 다시 시도해 주세요.';
  END IF;

  next_start := prior.end_date + 1;
  IF p_end_date IS NULL OR p_end_date <= next_start THEN RAISE EXCEPTION '새 종료일은 갱신 시작일 이후여야 합니다.'; END IF;
  IF p_deposit IS NULL OR p_monthly_rent IS NULL OR p_maintenance_fee IS NULL
    OR least(p_deposit, p_monthly_rent, p_maintenance_fee) < 0 OR p_monthly_rent::bigint + p_maintenance_fee > 2147483647 THEN
    RAISE EXCEPTION '보증금, 월세, 관리비 금액을 확인해 주세요.';
  END IF;

  previous_terms := public.contract_latest_terms(prior);
  next_terms := jsonb_build_object('start_date', next_start, 'end_date', p_end_date,
    'deposit', p_deposit, 'monthly_rent', p_monthly_rent, 'maintenance_fee', p_maintenance_fee);
  UPDATE public.contracts SET end_date = p_end_date, deposit = p_deposit, monthly_rent = p_monthly_rent, maintenance_fee = p_maintenance_fee,
    renewal_history = prior.renewal_history || jsonb_build_array(jsonb_build_object('previous', previous_terms, 'next', next_terms, 'created_at', now()))
  WHERE id = prior.id RETURNING renewal_history INTO saved_history;
  RETURN saved_history;
EXCEPTION WHEN exclusion_violation THEN
  RAISE EXCEPTION '갱신 기간에 같은 호실의 다른 계약이 이미 등록되어 있습니다.';
END;
$$;

-- Monthly bills use the conditions in force on the first day of their billing month.
CREATE FUNCTION public.payment_receipt_charge_for_month(p public.payments, c public.contracts, p_month text)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT greatest(0, COALESCE(p.invoice_rent::bigint + p.invoice_fee,
    CASE WHEN p.status = 'paid' AND p.amount_paid > 0 THEN p.amount_paid END,
    (terms ->> 'monthly_rent')::bigint + (terms ->> 'maintenance_fee')::bigint))
  FROM public.contract_terms_at(c, CASE WHEN p_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND p_month >= '0001-01' THEN (p_month || '-01')::date END) AS terms;
$$;

CREATE OR REPLACE FUNCTION public.payment_receipt_charge(p public.payments, c public.contracts)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT public.payment_receipt_charge_for_month(p, c, p.period_ym);
$$;

CREATE OR REPLACE FUNCTION public.payment_receipt_context(p_contract uuid, p_month text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  month_start date;
  can_manage_notes boolean;
BEGIN
  can_manage_notes := public.payment_receipt_owner(p_contract, p_month) = auth.uid();
  month_start := (p_month || '-01')::date;
  RETURN (
    SELECT jsonb_build_object(
      'charged', charged.amount,
      'received', CASE WHEN p.status IN ('paid', 'partial') THEN greatest(p.amount_paid, 0) ELSE 0 END,
      'remaining', CASE WHEN p.status = 'paid' THEN 0 ELSE greatest(0, charged.amount -
        CASE WHEN p.status = 'partial' THEN greatest(p.amount_paid, 0) ELSE 0 END) END,
      'due_date', COALESCE(p.invoice_due_date, greatest(c.start_date,
        least(month_start + (c.payment_day - 1), (month_start + interval '1 month - 1 day')::date))),
      'can_manage_notes', can_manage_notes,
      'receipts', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'amount_paid', r.amount_paid,
        'paid_at', r.paid_at, 'memo', CASE WHEN can_manage_notes THEN r.memo ELSE '' END) ORDER BY r.paid_at DESC NULLS LAST, r.id)
        FROM public.payment_cash_receipts r WHERE r.payment_id = p.id), '[]'::jsonb)
    ) FROM public.contracts c
    LEFT JOIN public.payments p ON p.contract_id = c.id AND p.period_ym = p_month
    CROSS JOIN LATERAL public.payment_receipt_charge_for_month(p, c, p_month) charged(amount) WHERE c.id = p_contract
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.issue_current_rent_invoices(p_owner uuid)
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  month_start date := date_trunc('month', today)::date;
  month_key text := to_char(month_start, 'YYYY-MM');
  issued integer;
BEGIN
  INSERT INTO public.payments (contract_id, owner_id, period_ym, invoice_rent, invoice_fee, invoice_due_date, invoice_issued_at)
  SELECT c.id, b.owner_id, month_key, terms.monthly_rent, terms.maintenance_fee,
    greatest(month_start + (c.payment_day - 1), c.start_date), now()
  FROM public.contracts c
  JOIN public.units u ON u.id = c.unit_id
  JOIN public.buildings b ON b.id = u.building_id
  CROSS JOIN LATERAL jsonb_to_record(public.contract_terms_at(c, month_start)) terms(monthly_rent integer, maintenance_fee integer)
  LEFT JOIN public.payments p ON p.contract_id = c.id AND p.period_ym = month_key
  WHERE b.auto_invoice_enabled AND (p_owner IS NULL OR b.owner_id = p_owner)
    AND c.status = 'active' AND c.start_date <= today AND c.end_date >= month_start
    AND terms.monthly_rent >= 0 AND terms.maintenance_fee >= 0
    AND terms.monthly_rent::bigint + terms.maintenance_fee BETWEEN 1 AND 2147483647
    AND p.invoice_issued_at IS NULL
  ORDER BY c.id
  ON CONFLICT (contract_id, period_ym) DO UPDATE SET invoice_rent = EXCLUDED.invoice_rent,
    invoice_fee = EXCLUDED.invoice_fee, invoice_due_date = EXCLUDED.invoice_due_date,
    invoice_issued_at = EXCLUDED.invoice_issued_at
  WHERE public.payments.invoice_issued_at IS NULL;
  GET DIAGNOSTICS issued = ROW_COUNT;
  RETURN issued;
END;
$$;

CREATE OR REPLACE FUNCTION public.tenant_portal_overview()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', c.id, 'building_name', b.name, 'room_number', u.room_number,
    'deposit', c.deposit, 'monthly_rent', c.monthly_rent, 'maintenance_fee', c.maintenance_fee,
    'start_date', c.start_date, 'end_date', c.end_date, 'payment_day', c.payment_day, 'status', c.status,
    'renewal_history', c.renewal_history,
    'can_request_repair', c.status = 'active' AND (now() AT TIME ZONE 'Asia/Seoul')::date BETWEEN c.start_date AND c.end_date,
    'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'period_ym', p.period_ym, 'status', p.status, 'amount_paid', p.amount_paid, 'paid_at', p.paid_at,
      'invoice_rent', p.invoice_rent, 'invoice_fee', p.invoice_fee,
      'invoice_due_date', p.invoice_due_date, 'invoice_issued_at', p.invoice_issued_at
    ) ORDER BY p.period_ym DESC) FROM public.payments p WHERE p.contract_id = c.id), '[]'::jsonb),
    'repairs', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'title', r.title, 'description', r.description, 'status', r.status, 'created_at', r.created_at
    ) ORDER BY r.created_at DESC, r.id) FROM public.tenant_repairs r
      WHERE r.contract_id = c.id AND r.tenant_id = l.tenant_id), '[]'::jsonb)
  ) ORDER BY c.start_date DESC, c.id), '[]'::jsonb)
  FROM public.tenant_portal_links l
  JOIN public.contracts c ON c.id = l.contract_id
  JOIN public.units u ON u.id = c.unit_id
  JOIN public.buildings b ON b.id = u.building_id
  WHERE l.tenant_id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.staff_ledger()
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
      'expected', public.payment_receipt_charge_for_month(pay, c, p.ym),
      'due_date', COALESCE(pay.invoice_due_date, greatest(p.month_start + c.payment_day - 1, c.start_date)),
      'payment', CASE WHEN pay.id IS NOT NULL THEN jsonb_build_object('id', pay.id, 'status', pay.status, 'amount', pay.amount_paid, 'date', pay.paid_at) END
    ) ORDER BY u.room_number, c.id)
    FROM public.units u JOIN public.contracts c ON c.unit_id = u.id
    LEFT JOIN public.payments pay ON pay.contract_id = c.id AND pay.period_ym = p.ym
    WHERE u.building_id = b.id AND c.status = 'active' AND c.start_date <= p.today AND c.end_date >= p.month_start), '[]'::jsonb)
  ) ORDER BY b.name, b.id) FROM public.building_staff s JOIN public.buildings b ON b.id = s.building_id
  WHERE s.member_id = auth.uid()), '[]'::jsonb)) FROM period p;
$$;

CREATE OR REPLACE FUNCTION public.staff_record_payment(p_contract uuid, p_month text, p_status text, p_amount integer, p_date date, p_expected jsonb)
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
  billed := public.payment_receipt_charge_for_month(previous, target, p_month);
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

CREATE OR REPLACE FUNCTION public.owner_save_deposit_settlement(
  p_contract_id uuid, p_expected_deposit integer, p_arrears integer, p_repair_cost integer, p_other_cost integer, p_notes text
) RETURNS public.contract_deposit_settlements LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  current_deposit integer;
  result public.contract_deposit_settlements;
BEGIN
  SELECT (public.contract_terms_at(c, (now() AT TIME ZONE 'Asia/Seoul')::date) ->> 'deposit')::integer
  INTO current_deposit FROM public.contracts c WHERE id = p_contract_id AND public.is_contract_landlord(id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '이 계약에 접근할 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  IF current_deposit IS DISTINCT FROM p_expected_deposit THEN
    RAISE EXCEPTION '계약 보증금이 변경되었습니다. 계약 상세를 다시 열어 주세요.';
  END IF;
  INSERT INTO public.contract_deposit_settlements (contract_id, deposit_amount, arrears, repair_cost, other_cost, notes)
  VALUES (p_contract_id, current_deposit, p_arrears, p_repair_cost, p_other_cost, p_notes)
  ON CONFLICT (contract_id) DO UPDATE SET deposit_amount = EXCLUDED.deposit_amount, arrears = EXCLUDED.arrears,
    repair_cost = EXCLUDED.repair_cost, other_cost = EXCLUDED.other_cost, notes = EXCLUDED.notes, updated_at = now()
  RETURNING * INTO result;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.contract_latest_terms(public.contracts), public.contract_terms_at(public.contracts, date),
  public.protect_contract_renewal_history(), public.payment_receipt_charge_for_month(public.payments, public.contracts, text),
  public.owner_renew_contract(uuid, jsonb, date, integer, integer, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.owner_renew_contract(uuid, jsonb, date, integer, integer, integer) TO authenticated;
NOTIFY pgrst, 'reload schema';

COMMIT;
