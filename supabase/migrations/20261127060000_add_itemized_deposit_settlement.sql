BEGIN;

ALTER TABLE public.contract_deposit_settlements ADD COLUMN report_details jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(report_details) = 'object');

CREATE FUNCTION public.deposit_arrears_items(lease public.contracts, p_day date)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH periods AS (
    SELECT period_ym FROM public.payments WHERE contract_id = lease.id AND period_ym <= to_char(p_day, 'YYYY-MM')
      AND period_ym ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND period_ym >= '0001-01'
    UNION SELECT to_char(p_day, 'YYYY-MM')
  ), bills AS (
    SELECT m.period_ym,
      COALESCE(p.invoice_due_date, greatest(lease.start_date,
        least(d.start_date + (lease.payment_day - 1), (d.start_date + interval '1 month - 1 day')::date))) AS due_date,
      greatest(0, public.payment_receipt_charge_for_month(p, lease, m.period_ym)
        - CASE WHEN p.status = 'partial' THEN greatest(0, p.amount_paid) ELSE 0 END) AS amount
    FROM periods m
    CROSS JOIN LATERAL (SELECT (m.period_ym || '-01')::date AS start_date) d
    LEFT JOIN public.payments p ON p.contract_id = lease.id AND p.period_ym = m.period_ym
    WHERE p.status IS DISTINCT FROM 'paid' AND (p.invoice_issued_at IS NOT NULL OR (
      lease.status = 'active' AND to_char(lease.start_date, 'YYYY-MM') <= m.period_ym
      AND to_char(lease.end_date, 'YYYY-MM') >= m.period_ym
    ))
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(bills) ORDER BY period_ym), '[]'::jsonb)
  FROM bills WHERE amount > 0 AND due_date < p_day;
$$;

CREATE FUNCTION public.deposit_repair_items(lease public.contracts, p_day date)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', e.id, 'expense_date', e.expense_date, 'amount', e.amount, 'memo', e.memo)
    ORDER BY e.expense_date DESC, e.id), '[]'::jsonb)
  FROM public.expenses e JOIN public.units u ON u.id = e.unit_id AND u.building_id = e.building_id
  WHERE e.unit_id = lease.unit_id AND e.owner_id = auth.uid() AND e.category = 'repair'
    AND e.expense_date BETWEEN lease.start_date AND least(p_day, lease.end_date);
$$;

CREATE FUNCTION public.owner_deposit_settlement_sources(p_contract_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  lease public.contracts;
  today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
BEGIN
  SELECT c.* INTO lease FROM public.contracts c WHERE c.id = p_contract_id AND public.is_contract_landlord(c.id);
  IF NOT FOUND THEN RAISE EXCEPTION '이 계약에 접근할 권한이 없습니다.' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('arrears', public.deposit_arrears_items(lease, today), 'repairs', public.deposit_repair_items(lease, today));
END;
$$;

CREATE FUNCTION public.owner_save_itemized_deposit_settlement(
  p_contract_id uuid, p_expected_deposit integer, p_arrears integer, p_repair_cost integer, p_other_cost integer,
  p_notes text, p_sources jsonb, p_expected_updated_at timestamptz
) RETURNS public.contract_deposit_settlements LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  lease public.contracts;
  current_deposit integer;
  today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  saved_at timestamptz;
  party jsonb;
  arrears_items jsonb;
  repair_items jsonb;
  result public.contract_deposit_settlements;
BEGIN
  SELECT c.* INTO lease FROM public.contracts c WHERE c.id = p_contract_id AND public.is_contract_landlord(c.id) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '이 계약에 접근할 권한이 없습니다.' USING ERRCODE = '42501'; END IF;
  current_deposit := (public.contract_terms_at(lease, today) ->> 'deposit')::integer;
  IF current_deposit IS DISTINCT FROM p_expected_deposit THEN
    RAISE EXCEPTION '계약 보증금이 변경되었습니다. 계약 상세를 다시 열어 주세요.';
  END IF;
  SELECT updated_at INTO saved_at FROM public.contract_deposit_settlements WHERE contract_id = lease.id;
  IF saved_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION '정산 기록이 변경되었습니다. 계약 상세를 다시 열어 주세요.';
  END IF;
  IF p_arrears IS NULL OR p_repair_cost IS NULL OR p_other_cost IS NULL OR least(p_arrears, p_repair_cost, p_other_cost) < 0 THEN
    RAISE EXCEPTION '공제 금액을 확인해 주세요.';
  END IF;

  IF jsonb_typeof(p_sources -> 'arrears') = 'array' THEN
    arrears_items := public.deposit_arrears_items(lease, today);
    IF arrears_items IS DISTINCT FROM (p_sources -> 'arrears') OR p_arrears IS DISTINCT FROM
      (SELECT COALESCE(sum((item ->> 'amount')::bigint), 0) FROM jsonb_array_elements(arrears_items) item) THEN
      RAISE EXCEPTION '미납 내역이 변경되었습니다. 미납액을 다시 불러와 주세요.';
    END IF;
  END IF;

  IF jsonb_typeof(p_sources -> 'repairs') = 'array' THEN
    SELECT COALESCE(jsonb_agg(item ORDER BY (item ->> 'expense_date') DESC, item ->> 'id'), '[]'::jsonb) INTO repair_items
    FROM jsonb_array_elements(public.deposit_repair_items(lease, today)) item
    WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(p_sources -> 'repairs') selected WHERE selected ->> 'id' = item ->> 'id');
    IF repair_items IS DISTINCT FROM (p_sources -> 'repairs') OR p_repair_cost IS DISTINCT FROM
      (SELECT COALESCE(sum((item ->> 'amount')::bigint), 0) FROM jsonb_array_elements(repair_items) item) THEN
      RAISE EXCEPTION '수리비 내역이 변경되었습니다. 수리비를 다시 선택해 주세요.';
    END IF;
  END IF;

  SELECT jsonb_build_object('tenant_name', lease.tenant_name, 'building_name', b.name, 'room_number', u.room_number)
  INTO party FROM public.units u JOIN public.buildings b ON b.id = u.building_id WHERE u.id = lease.unit_id;
  INSERT INTO public.contract_deposit_settlements (contract_id, deposit_amount, arrears, repair_cost, other_cost, notes, report_details, updated_at)
  VALUES (lease.id, current_deposit, p_arrears, p_repair_cost, p_other_cost, p_notes,
    jsonb_build_object('party', party, 'arrears', arrears_items, 'repairs', repair_items), clock_timestamp())
  ON CONFLICT (contract_id) DO UPDATE SET deposit_amount = EXCLUDED.deposit_amount, arrears = EXCLUDED.arrears,
    repair_cost = EXCLUDED.repair_cost, other_cost = EXCLUDED.other_cost, notes = EXCLUDED.notes,
    report_details = EXCLUDED.report_details, updated_at = EXCLUDED.updated_at
  RETURNING * INTO result;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.owner_save_deposit_settlement(
  p_contract_id uuid, p_expected_deposit integer, p_arrears integer, p_repair_cost integer, p_other_cost integer, p_notes text
) RETURNS public.contract_deposit_settlements LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.owner_save_itemized_deposit_settlement(p_contract_id, p_expected_deposit, p_arrears, p_repair_cost, p_other_cost,
    p_notes, '{}'::jsonb, (SELECT updated_at FROM public.contract_deposit_settlements WHERE contract_id = p_contract_id));
$$;

REVOKE ALL ON FUNCTION public.deposit_arrears_items(public.contracts, date), public.deposit_repair_items(public.contracts, date),
  public.owner_deposit_settlement_sources(uuid), public.owner_save_itemized_deposit_settlement(uuid, integer, integer, integer, integer, text, jsonb, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.owner_deposit_settlement_sources(uuid),
  public.owner_save_itemized_deposit_settlement(uuid, integer, integer, integer, integer, text, jsonb, timestamptz) TO authenticated;
NOTIFY pgrst, 'reload schema';

COMMIT;
