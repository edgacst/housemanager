BEGIN;

CREATE TABLE public.payment_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE CASCADE,
  amount_paid integer NOT NULL CHECK (amount_paid > 0),
  paid_at date,
  memo text NOT NULL DEFAULT ''
);

CREATE INDEX payment_receipts_payment_idx ON public.payment_receipts (payment_id);
CREATE INDEX payment_receipts_date_idx ON public.payment_receipts (paid_at, id);

INSERT INTO public.payment_receipts (id, payment_id, amount_paid, paid_at, memo)
SELECT id, id, amount_paid, paid_at, memo
FROM public.payments WHERE status IN ('paid', 'partial') AND amount_paid > 0;

ALTER TABLE public.payment_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_receipts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.payment_receipts TO authenticated;
CREATE POLICY select_own_payment_receipts ON public.payment_receipts FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.payments p WHERE p.id = payment_receipts.payment_id));

-- Older payment writers can still create a monthly total. Until it has itemized receipts,
-- read that amount as one entry. Once itemized, the monthly total is never counted again.
CREATE VIEW public.payment_cash_receipts WITH (security_invoker = true) AS
SELECT r.id, p.id AS payment_id, p.contract_id, p.period_ym, p.status, r.amount_paid, r.paid_at, r.memo
FROM public.payment_receipts r JOIN public.payments p ON p.id = r.payment_id
UNION ALL
SELECT p.id, p.id, p.contract_id, p.period_ym, p.status, p.amount_paid, p.paid_at, p.memo
FROM public.payments p
WHERE p.status IN ('paid', 'partial') AND p.amount_paid > 0
  AND NOT EXISTS (SELECT 1 FROM public.payment_receipts r WHERE r.payment_id = p.id);

REVOKE ALL ON public.payment_cash_receipts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.payment_cash_receipts TO authenticated;

CREATE FUNCTION public.payment_receipt_charge(p public.payments, c public.contracts)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT greatest(0, COALESCE(p.invoice_rent::bigint + p.invoice_fee,
    CASE WHEN p.status = 'paid' AND p.amount_paid > 0 THEN p.amount_paid END, c.monthly_rent::bigint + c.maintenance_fee));
$$;

CREATE FUNCTION public.payment_receipt_owner(p_contract uuid, p_month text)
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
  WHERE c.id = p_contract AND (b.owner_id = actor OR (
    p_month = to_char(today, 'YYYY-MM') AND c.status = 'active' AND c.start_date <= today
    AND c.end_date >= date_trunc('month', today)::date
    AND EXISTS (SELECT 1 FROM public.building_staff s WHERE s.building_id = b.id AND s.member_id = actor AND s.role = 'operator')
  )) FOR SHARE OF c, u, b;
  IF NOT FOUND THEN RAISE EXCEPTION '이 계약의 입금 처리 권한이 없습니다.' USING ERRCODE = '42501'; END IF;
  RETURN owner;
END;
$$;

CREATE FUNCTION public.payment_receipt_context(p_contract uuid, p_month text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  month_start date;
  can_manage_notes boolean;
BEGIN
  can_manage_notes := public.payment_receipt_owner(p_contract, p_month) = auth.uid();
  month_start := (p_month || '-01')::date;
  RETURN (
    SELECT jsonb_build_object(
      'charged', public.payment_receipt_charge(p, c),
      'received', CASE WHEN p.status IN ('paid', 'partial') THEN greatest(p.amount_paid, 0) ELSE 0 END,
      'remaining', CASE WHEN p.status = 'paid' THEN 0 ELSE greatest(0, public.payment_receipt_charge(p, c) -
        CASE WHEN p.status = 'partial' THEN greatest(p.amount_paid, 0) ELSE 0 END) END,
      'due_date', COALESCE(p.invoice_due_date, greatest(c.start_date,
        least(month_start + (c.payment_day - 1), (month_start + interval '1 month - 1 day')::date))),
      'can_manage_notes', can_manage_notes,
      'receipts', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'amount_paid', r.amount_paid,
        'paid_at', r.paid_at, 'memo', CASE WHEN can_manage_notes THEN r.memo ELSE '' END) ORDER BY r.paid_at DESC NULLS LAST, r.id)
        FROM public.payment_cash_receipts r WHERE r.payment_id = p.id), '[]'::jsonb)
    ) FROM public.contracts c
    LEFT JOIN public.payments p ON p.contract_id = c.id AND p.period_ym = p_month WHERE c.id = p_contract
  );
END;
$$;

CREATE FUNCTION public.protect_itemized_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  recorded bigint;
  latest date;
  lease public.contracts;
BEGIN
  SELECT sum(r.amount_paid), max(r.paid_at) INTO recorded, latest FROM public.payment_receipts r WHERE r.payment_id = OLD.id;
  IF recorded IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO lease FROM public.contracts WHERE id = OLD.contract_id;
  IF (NEW.contract_id, NEW.period_ym) IS DISTINCT FROM (OLD.contract_id, OLD.period_ym)
    OR NEW.amount_paid <> recorded OR NEW.paid_at IS DISTINCT FROM latest
    OR NEW.status <> (CASE WHEN recorded >= public.payment_receipt_charge(OLD, lease) THEN 'paid' ELSE 'partial' END) THEN
    RAISE EXCEPTION '건별 입금 기록에서 수정해 주세요.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER protect_itemized_payment BEFORE UPDATE OF contract_id, period_ym, status, amount_paid, paid_at ON public.payments
FOR EACH ROW WHEN ((NEW.contract_id, NEW.period_ym, NEW.status, NEW.amount_paid, NEW.paid_at)
  IS DISTINCT FROM (OLD.contract_id, OLD.period_ym, OLD.status, OLD.amount_paid, OLD.paid_at))
EXECUTE FUNCTION public.protect_itemized_payment();

CREATE FUNCTION public.save_payment_receipt(p_contract uuid, p_month text, p_action text, p_id uuid,
  p_amount integer DEFAULT NULL, p_date date DEFAULT NULL, p_memo text DEFAULT '', p_previous jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  owner uuid;
  can_manage_notes boolean;
  lease public.contracts;
  bill public.payments;
  entry public.payment_receipts;
  charged bigint;
  total bigint;
  latest date;
  memo_text text := btrim(COALESCE(p_memo, ''));
BEGIN
  owner := public.payment_receipt_owner(p_contract, p_month);
  can_manage_notes := owner = auth.uid();
  IF p_id IS NULL OR p_action IS NULL OR p_action NOT IN ('add', 'edit', 'remove') THEN
    RAISE EXCEPTION '입금 기록을 확인해 주세요.';
  END IF;
  IF p_action <> 'remove' AND (p_amount IS NULL OR p_amount <= 0 OR p_date IS NULL OR p_date > today) THEN
    RAISE EXCEPTION '입금 금액과 오늘 또는 이전 입금일을 입력해 주세요.';
  END IF;
  SELECT * INTO lease FROM public.contracts WHERE id = p_contract;
  IF p_action = 'add' AND NOT EXISTS (SELECT 1 FROM public.payments WHERE contract_id = p_contract AND period_ym = p_month) THEN
    IF p_month < to_char(lease.start_date, 'YYYY-MM') OR p_month > to_char(lease.end_date, 'YYYY-MM') THEN
      RAISE EXCEPTION '계약 기간에 해당하는 월을 선택해 주세요.';
    END IF;
    INSERT INTO public.payments (contract_id, owner_id, period_ym) VALUES (p_contract, owner, p_month)
      ON CONFLICT (contract_id, period_ym) DO NOTHING;
  END IF;
  SELECT * INTO bill FROM public.payments WHERE contract_id = p_contract AND period_ym = p_month FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '납부 기록을 찾을 수 없습니다.'; END IF;

  IF bill.status IN ('paid', 'partial') AND bill.amount_paid > 0 THEN
    INSERT INTO public.payment_receipts (id, payment_id, amount_paid, paid_at, memo)
      SELECT bill.id, bill.id, bill.amount_paid, bill.paid_at, bill.memo
      WHERE NOT EXISTS (SELECT 1 FROM public.payment_receipts r WHERE r.payment_id = bill.id);
  END IF;

  SELECT * INTO entry FROM public.payment_receipts WHERE id = p_id AND payment_id = bill.id;
  IF NOT can_manage_notes THEN memo_text := COALESCE(entry.memo, ''); END IF;
  IF (p_action = 'remove' AND entry.id IS NULL) OR
    (p_action <> 'remove' AND entry.id IS NOT NULL AND
      (entry.amount_paid, entry.paid_at, entry.memo) IS NOT DISTINCT FROM (p_amount, p_date, memo_text)) THEN
    RETURN public.payment_receipt_context(p_contract, p_month);
  END IF;

  IF p_action = 'add' THEN
    IF entry.id IS NOT NULL THEN RAISE EXCEPTION '이미 저장된 요청입니다. 목록을 다시 확인해 주세요.'; END IF;
    INSERT INTO public.payment_receipts (id, payment_id, amount_paid, paid_at, memo)
      VALUES (p_id, bill.id, p_amount, p_date, memo_text);
  ELSE
    IF entry.id IS NULL OR p_previous IS DISTINCT FROM jsonb_build_object('id', entry.id,
      'amount_paid', entry.amount_paid, 'paid_at', entry.paid_at, 'memo', CASE WHEN can_manage_notes THEN entry.memo ELSE '' END) THEN
      RAISE EXCEPTION '입금 기록이 바뀌었습니다. 다시 불러온 뒤 수정해 주세요.';
    END IF;
    IF p_action = 'edit' THEN
      UPDATE public.payment_receipts SET amount_paid = p_amount, paid_at = p_date, memo = memo_text WHERE id = entry.id;
    ELSE
      DELETE FROM public.payment_receipts WHERE id = entry.id;
    END IF;
  END IF;

  charged := public.payment_receipt_charge(bill, lease);
  SELECT COALESCE(sum(r.amount_paid), 0), max(r.paid_at) INTO total, latest
    FROM public.payment_receipts r WHERE r.payment_id = bill.id;
  IF total > 2147483647 OR total > greatest(charged, bill.amount_paid) THEN
    RAISE EXCEPTION '입금 합계가 납부할 금액을 초과합니다. 남은 금액을 확인해 주세요.';
  END IF;
  IF total > 0 AND latest IS NULL THEN
    RAISE EXCEPTION '날짜가 없는 기존 입금의 입금일부터 입력해 주세요.';
  END IF;
  UPDATE public.payments SET amount_paid = total::integer, paid_at = latest,
    status = CASE WHEN total = 0 THEN 'unpaid' WHEN total >= charged THEN 'paid' ELSE 'partial' END
    WHERE id = bill.id;
  RETURN public.payment_receipt_context(p_contract, p_month);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION '입금 기록이 바뀌었습니다. 다시 불러온 뒤 시도해 주세요.';
END;
$$;

REVOKE ALL ON FUNCTION public.payment_receipt_charge(public.payments, public.contracts),
  public.payment_receipt_owner(uuid, text), public.protect_itemized_payment(), public.payment_receipt_context(uuid, text),
  public.save_payment_receipt(uuid, text, text, uuid, integer, date, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.payment_receipt_context(uuid, text),
  public.save_payment_receipt(uuid, text, text, uuid, integer, date, text, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
