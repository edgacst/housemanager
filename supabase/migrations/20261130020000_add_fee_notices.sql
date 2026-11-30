BEGIN;

-- Default payment account printed on a building's fee notices.
ALTER TABLE public.buildings ADD COLUMN fee_notice_account text NOT NULL DEFAULT ''
  CHECK (char_length(fee_notice_account) <= 100);

-- An issued monthly fee notice. The charged amounts live in the payment's invoice snapshot
-- (invoice_rent + invoice_fee), so arrears, settlement and deposit deductions use them unchanged.
CREATE TABLE public.fee_notices (
  payment_id uuid PRIMARY KEY REFERENCES public.payments(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  payment_account text NOT NULL DEFAULT '' CHECK (char_length(payment_account) <= 100),
  memo text NOT NULL DEFAULT '' CHECK (char_length(memo) <= 500),
  issued_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX fee_notices_owner_idx ON public.fee_notices (owner_id);
ALTER TABLE public.fee_notices ENABLE ROW LEVEL SECURITY;
CREATE POLICY fee_notices_owner_read ON public.fee_notices FOR SELECT TO authenticated USING (owner_id = auth.uid());
REVOKE ALL ON public.fee_notices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.fee_notices TO authenticated;

CREATE FUNCTION public.fee_notice_document(p_payment uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'payment_id', p.id, 'contract_id', c.id, 'period_ym', p.period_ym,
    'tenant_name', c.tenant_name, 'building_id', b.id, 'building_name', b.name, 'room_number', u.room_number,
    'rent', p.invoice_rent, 'fee_total', p.invoice_fee, 'items', n.items,
    'due_date', p.invoice_due_date, 'issued_at', n.issued_at,
    'payment_account', n.payment_account, 'memo', n.memo, 'status', p.status,
    'amount_paid', CASE WHEN p.status IN ('paid', 'partial') THEN greatest(p.amount_paid, 0) ELSE 0 END,
    'previous_arrears', COALESCE((
      SELECT sum((e ->> 'amount')::bigint)
      FROM jsonb_array_elements(public.deposit_arrears_items(c, (now() AT TIME ZONE 'Asia/Seoul')::date)) e
      WHERE e ->> 'period_ym' < p.period_ym
    ), 0)
  )
  FROM public.fee_notices n
  JOIN public.payments p ON p.id = n.payment_id
  JOIN public.contracts c ON c.id = p.contract_id
  JOIN public.units u ON u.id = c.unit_id
  JOIN public.buildings b ON b.id = u.building_id
  WHERE n.payment_id = p_payment;
$$;

CREATE FUNCTION public.issue_fee_notice(p_contract uuid, p_month text, p_items jsonb, p_account text, p_memo text)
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
    OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_items) i
      WHERE CASE WHEN jsonb_typeof(i) = 'object' AND jsonb_typeof(i -> 'label') = 'string' AND jsonb_typeof(i -> 'amount') = 'number'
        THEN char_length(btrim(i ->> 'label')) NOT BETWEEN 1 AND 30
          OR (i ->> 'amount')::numeric <> trunc((i ->> 'amount')::numeric)
          OR (i ->> 'amount')::numeric NOT BETWEEN 0 AND 100000000
        ELSE true END
    ) THEN
    RAISE EXCEPTION '관리비 항목은 1~20개, 항목명은 30자 이내, 금액은 0원 이상 1억 원 이하의 정수로 입력해 주세요.' USING ERRCODE = '22023';
  END IF;
  IF char_length(account) > 100 OR char_length(note) > 500 THEN
    RAISE EXCEPTION '입금 계좌는 100자, 안내 문구는 500자 이내로 입력해 주세요.' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(jsonb_build_object('label', btrim(i ->> 'label'), 'amount', (i ->> 'amount')::bigint) ORDER BY position),
    sum((i ->> 'amount')::bigint)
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
    RAISE EXCEPTION '입금이 기록된 달은 고지서를 발행하거나 고칠 수 없습니다.' USING ERRCODE = '22023';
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

CREATE FUNCTION public.owner_fee_notices(p_month text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(public.fee_notice_document(n.payment_id) ORDER BY b.name, u.room_number, c.tenant_name)
    FROM public.fee_notices n
    JOIN public.payments p ON p.id = n.payment_id
    JOIN public.contracts c ON c.id = p.contract_id
    JOIN public.units u ON u.id = c.unit_id
    JOIN public.buildings b ON b.id = u.building_id
    WHERE n.owner_id = actor AND b.owner_id = actor AND p.period_ym = p_month
  ), '[]'::jsonb);
END;
$$;

CREATE FUNCTION public.tenant_fee_notices()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(public.fee_notice_document(n.payment_id) ORDER BY p.period_ym DESC)
    FROM public.tenant_portal_links l
    JOIN public.payments p ON p.contract_id = l.contract_id
    JOIN public.fee_notices n ON n.payment_id = p.id
    WHERE l.tenant_id = actor
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.fee_notice_document(uuid), public.issue_fee_notice(uuid, text, jsonb, text, text),
  public.owner_fee_notices(text), public.tenant_fee_notices() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_fee_notice(uuid, text, jsonb, text, text),
  public.owner_fee_notices(text), public.tenant_fee_notices() TO authenticated;

COMMIT;
