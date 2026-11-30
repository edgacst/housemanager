BEGIN;

-- 1. Terminating a lease keeps the unpaid months that fell due before the termination day.
ALTER TABLE public.contracts ADD COLUMN terminated_on date;

COMMENT ON COLUMN public.contracts.terminated_on IS
  'Day the lease was terminated (Asia/Seoul). Recorded months due on or before this day stay billable. NULL for leases terminated before this column existed.';

CREATE FUNCTION public.track_contract_termination()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'active' THEN
    NEW.terminated_on := NULL;
  ELSIF OLD.status = 'active' THEN
    NEW.terminated_on := (now() AT TIME ZONE 'Asia/Seoul')::date;
  ELSE
    NEW.terminated_on := OLD.terminated_on;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER track_contract_termination BEFORE UPDATE OF status, terminated_on ON public.contracts
FOR EACH ROW EXECUTE FUNCTION public.track_contract_termination();

REVOKE ALL ON FUNCTION public.track_contract_termination() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.deposit_arrears_items(lease public.contracts, p_day date)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH periods AS (
    SELECT period_ym FROM public.payments WHERE contract_id = lease.id AND period_ym <= to_char(p_day, 'YYYY-MM')
      AND period_ym ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND period_ym >= '0001-01'
    UNION SELECT to_char(p_day, 'YYYY-MM')
  ), bills AS (
    SELECT m.period_ym, due.due_date,
      greatest(0, public.payment_receipt_charge_for_month(p, lease, m.period_ym)
        - CASE WHEN p.status = 'partial' THEN greatest(0, p.amount_paid) ELSE 0 END) AS amount
    FROM periods m
    CROSS JOIN LATERAL (SELECT (m.period_ym || '-01')::date AS start_date) d
    LEFT JOIN public.payments p ON p.contract_id = lease.id AND p.period_ym = m.period_ym
    CROSS JOIN LATERAL (SELECT COALESCE(p.invoice_due_date, greatest(lease.start_date,
      least(d.start_date + (lease.payment_day - 1), (d.start_date + interval '1 month - 1 day')::date))) AS due_date) due
    WHERE p.status IS DISTINCT FROM 'paid' AND (p.invoice_issued_at IS NOT NULL OR (
      to_char(lease.start_date, 'YYYY-MM') <= m.period_ym AND to_char(lease.end_date, 'YYYY-MM') >= m.period_ym
      AND (lease.status = 'active'
        OR (p.id IS NOT NULL AND (lease.terminated_on IS NULL OR due.due_date <= lease.terminated_on)))
    ))
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(bills) ORDER BY period_ym), '[]'::jsonb)
  FROM bills WHERE amount > 0 AND due_date < p_day;
$$;

-- 2. Months passed while nobody opened the app still get an unpaid record.
-- Only months after the lease was registered are filled, so entering an existing lease
-- with an earlier start date does not create past arrears.
CREATE FUNCTION public.fill_missing_rent_months(p_owner uuid)
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  current_month timestamp := date_trunc('month', (now() AT TIME ZONE 'Asia/Seoul')::date::timestamp);
  filled integer;
BEGIN
  INSERT INTO public.payments (contract_id, owner_id, period_ym, status, amount_paid, paid_at, memo)
  SELECT c.id, b.owner_id, to_char(m.month, 'YYYY-MM'), 'unpaid', 0, NULL, ''
  FROM public.contracts c
  JOIN public.units u ON u.id = c.unit_id
  JOIN public.buildings b ON b.id = u.building_id
  CROSS JOIN LATERAL generate_series(
    greatest(date_trunc('month', c.start_date::timestamp), date_trunc('month', c.created_at AT TIME ZONE 'Asia/Seoul')),
    least(date_trunc('month', c.end_date::timestamp), current_month - interval '1 month'),
    interval '1 month') AS m(month)
  WHERE c.status = 'active' AND (p_owner IS NULL OR b.owner_id = p_owner)
    AND NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.contract_id = c.id AND p.period_ym = to_char(m.month, 'YYYY-MM'))
  ORDER BY c.id, m.month
  ON CONFLICT (contract_id, period_ym) DO NOTHING;
  GET DIAGNOSTICS filled = ROW_COUNT;
  RETURN filled;
END;
$$;

CREATE FUNCTION public.fill_my_missing_rent_months()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid := auth.uid();
BEGIN
  IF owner IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN public.fill_missing_rent_months(owner);
END;
$$;

REVOKE ALL ON FUNCTION public.fill_missing_rent_months(uuid), public.fill_my_missing_rent_months()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fill_my_missing_rent_months() TO authenticated;

COMMIT;
