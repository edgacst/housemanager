BEGIN;

-- Fee item template per building: [{id, label, kind: fixed|metered|manual, amount?, unit?}].
ALTER TABLE public.buildings ADD COLUMN fee_items jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK (jsonb_typeof(fee_items) = 'array' AND jsonb_array_length(fee_items) <= 20);

-- One notice line. Metered lines also keep the readings and the building bill they were allocated from.
CREATE FUNCTION public.fee_item_valid(i jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN jsonb_typeof(i) = 'object' AND jsonb_typeof(i -> 'label') = 'string' AND jsonb_typeof(i -> 'amount') = 'number'
    AND (NOT i ? 'kind' OR i ->> 'kind' IN ('fixed', 'metered', 'manual'))
    AND (NOT i ? 'unit' OR jsonb_typeof(i -> 'unit') = 'string')
    AND (NOT i ? 'template_id' OR jsonb_typeof(i -> 'template_id') = 'string')
    AND NOT EXISTS (
      SELECT 1 FROM unnest(ARRAY['previous_reading', 'current_reading', 'usage', 'building_total_amount', 'building_total_usage']) k
      WHERE i ? k AND jsonb_typeof(i -> k) <> 'number'
    )
  THEN char_length(btrim(i ->> 'label')) BETWEEN 1 AND 30
    AND (i ->> 'amount')::numeric = trunc((i ->> 'amount')::numeric)
    AND (i ->> 'amount')::numeric BETWEEN 0 AND 100000000
    AND char_length(COALESCE(i ->> 'unit', '')) <= 10
    AND char_length(COALESCE(i ->> 'template_id', '')) <= 64
    AND NOT EXISTS (
      SELECT 1 FROM unnest(ARRAY['previous_reading', 'current_reading', 'usage', 'building_total_amount', 'building_total_usage']) k
      WHERE i ? k AND (i ->> k)::numeric NOT BETWEEN 0 AND 1000000000
    )
  ELSE false END;
$$;

CREATE FUNCTION public.fee_item_clean(i jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'label', btrim(i ->> 'label'),
    'amount', (i ->> 'amount')::bigint,
    'kind', i ->> 'kind',
    'template_id', i ->> 'template_id',
    'unit', NULLIF(btrim(COALESCE(i ->> 'unit', '')), ''),
    'previous_reading', (i ->> 'previous_reading')::numeric,
    'current_reading', (i ->> 'current_reading')::numeric,
    'usage', (i ->> 'usage')::numeric,
    'building_total_amount', (i ->> 'building_total_amount')::bigint,
    'building_total_usage', (i ->> 'building_total_usage')::numeric
  ));
$$;

CREATE OR REPLACE FUNCTION public.issue_fee_notice(p_contract uuid, p_month text, p_items jsonb, p_account text, p_memo text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  lease public.contracts;
  bill public.payments;
  month_start date;
  clean_items jsonb;
  fee_total bigint;
  rent bigint;
  account text := btrim(COALESCE(p_account, ''));
  note text := btrim(COALESCE(p_memo, ''));
  recipient uuid;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR p_month < '0001-01' THEN
    RAISE EXCEPTION '고지 월이 올바르지 않습니다.' USING ERRCODE = '22023';
  END IF;
  month_start := (p_month || '-01')::date;

  SELECT c.* INTO lease FROM public.contracts c
  JOIN public.units u ON u.id = c.unit_id
  JOIN public.buildings b ON b.id = u.building_id
  WHERE c.id = p_contract AND b.owner_id = actor
  FOR UPDATE OF c;
  IF NOT FOUND THEN RAISE EXCEPTION '계약을 찾을 수 없습니다.' USING ERRCODE = '42501'; END IF;
  IF lease.status <> 'active' OR to_char(lease.start_date, 'YYYY-MM') > p_month OR to_char(lease.end_date, 'YYYY-MM') < p_month THEN
    RAISE EXCEPTION '진행 중인 계약 기간의 월만 고지서를 발행할 수 있습니다.' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 20
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) i WHERE NOT public.fee_item_valid(i)) THEN
    RAISE EXCEPTION '관리비 항목은 1~20개, 항목명은 30자 이내, 금액은 0원 이상 1억 원 이하의 정수로 입력해 주세요.' USING ERRCODE = '22023';
  END IF;
  IF char_length(account) > 100 OR char_length(note) > 500 THEN
    RAISE EXCEPTION '입금 계좌는 100자, 안내 문구는 500자 이내로 입력해 주세요.' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(public.fee_item_clean(i) ORDER BY position), sum((i ->> 'amount')::bigint)
  INTO clean_items, fee_total
  FROM jsonb_array_elements(p_items) WITH ORDINALITY AS items(i, position);

  rent := (public.contract_terms_at(lease, month_start) ->> 'monthly_rent')::bigint;
  IF rent < 0 OR rent + fee_total NOT BETWEEN 1 AND 2147483647 THEN
    RAISE EXCEPTION '고지 금액 합계는 1원 이상이어야 합니다.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.payments (contract_id, owner_id, period_ym) VALUES (lease.id, actor, p_month)
  ON CONFLICT (contract_id, period_ym) DO NOTHING;
  SELECT * INTO bill FROM public.payments WHERE contract_id = lease.id AND period_ym = p_month FOR UPDATE;
  IF bill.status <> 'unpaid' THEN
    RAISE EXCEPTION '입금이 기록된 달은 고지서를 발행하거나 고칠 수 없습니다. (%)', lease.tenant_name USING ERRCODE = '22023';
  END IF;

  UPDATE public.payments SET invoice_rent = rent, invoice_fee = fee_total,
    invoice_due_date = COALESCE(bill.invoice_due_date, greatest(month_start + (lease.payment_day - 1), lease.start_date)),
    invoice_issued_at = now()
  WHERE id = bill.id;

  INSERT INTO public.fee_notices (payment_id, owner_id, items, payment_account, memo, issued_at)
  VALUES (bill.id, actor, clean_items, account, note, now())
  ON CONFLICT (payment_id) DO UPDATE SET items = EXCLUDED.items, payment_account = EXCLUDED.payment_account,
    memo = EXCLUDED.memo, issued_at = EXCLUDED.issued_at;

  -- A first issue notifies the tenant through the payment trigger; a corrected notice notifies here.
  IF bill.invoice_issued_at IS NOT NULL THEN
    SELECT tenant_id INTO recipient FROM public.tenant_portal_links WHERE contract_id = lease.id;
    IF recipient IS NOT NULL THEN PERFORM public.enqueue_device_push(recipient, 'invoice'); END IF;
  END IF;

  RETURN bill.id;
END;
$$;

-- Issue several notices of one month together: all of them are saved, or none.
CREATE FUNCTION public.issue_fee_notices(p_month text, p_notices jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  entry jsonb;
  issued integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_notices) IS DISTINCT FROM 'array' OR jsonb_array_length(p_notices) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION '발행할 고지서를 1~300건으로 보내 주세요.' USING ERRCODE = '22023';
  END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(p_notices) LOOP
    IF jsonb_typeof(entry) <> 'object' OR jsonb_typeof(entry -> 'contract_id') <> 'string'
      OR entry ->> 'contract_id' !~ '^[0-9a-fA-F-]{36}$' THEN
      RAISE EXCEPTION '고지서 정보가 올바르지 않습니다.' USING ERRCODE = '22023';
    END IF;
    PERFORM public.issue_fee_notice((entry ->> 'contract_id')::uuid, p_month, entry -> 'items', entry ->> 'account', entry ->> 'memo');
    issued := issued + 1;
  END LOOP;
  RETURN issued;
END;
$$;

REVOKE ALL ON FUNCTION public.fee_item_valid(jsonb), public.fee_item_clean(jsonb),
  public.issue_fee_notices(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_fee_notices(text, jsonb) TO authenticated;

COMMIT;
