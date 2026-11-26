ALTER TABLE public.buildings ADD COLUMN auto_invoice_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE public.payments
  ADD COLUMN invoice_rent integer,
  ADD COLUMN invoice_fee integer,
  ADD COLUMN invoice_due_date date,
  ADD COLUMN invoice_issued_at timestamptz,
  ADD CONSTRAINT payment_invoice_snapshot CHECK (
    (invoice_rent IS NULL AND invoice_fee IS NULL AND invoice_due_date IS NULL AND invoice_issued_at IS NULL)
    OR (invoice_rent IS NOT NULL AND invoice_fee IS NOT NULL AND invoice_due_date IS NOT NULL AND invoice_issued_at IS NOT NULL
      AND invoice_rent >= 0 AND invoice_fee >= 0 AND invoice_rent::bigint + invoice_fee BETWEEN 1 AND 2147483647)
  );

CREATE FUNCTION public.protect_invoice_snapshot()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'DELETE' THEN
      IF OLD.invoice_issued_at IS NOT NULL AND pg_trigger_depth() = 1 THEN
        RAISE EXCEPTION '발행된 청구서는 삭제할 수 없습니다.' USING ERRCODE = '42501';
      END IF;
    ELSIF TG_OP = 'INSERT' THEN
      IF NEW.invoice_issued_at IS NOT NULL THEN
        RAISE EXCEPTION '청구서 발행 기능을 사용해 주세요.' USING ERRCODE = '42501';
      END IF;
    ELSIF (NEW.invoice_rent, NEW.invoice_fee, NEW.invoice_due_date, NEW.invoice_issued_at)
      IS DISTINCT FROM (OLD.invoice_rent, OLD.invoice_fee, OLD.invoice_due_date, OLD.invoice_issued_at)
      OR (OLD.invoice_issued_at IS NOT NULL AND (NEW.contract_id, NEW.period_ym) IS DISTINCT FROM (OLD.contract_id, OLD.period_ym)) THEN
      RAISE EXCEPTION '이미 발행된 청구서는 변경할 수 없습니다.' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

-- Deleting a contract still cascades to its payment history using the existing contract workflow.
CREATE TRIGGER protect_invoice_fields BEFORE INSERT OR UPDATE OR DELETE ON public.payments
FOR EACH ROW EXECUTE FUNCTION public.protect_invoice_snapshot();

CREATE FUNCTION public.issue_current_rent_invoices(p_owner uuid)
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  month_start date := date_trunc('month', today)::date;
  month_key text := to_char(month_start, 'YYYY-MM');
  issued integer;
BEGIN
  INSERT INTO public.payments (contract_id, owner_id, period_ym, invoice_rent, invoice_fee, invoice_due_date, invoice_issued_at)
  SELECT c.id, b.owner_id, month_key, c.monthly_rent, c.maintenance_fee,
    greatest(month_start + (c.payment_day - 1), c.start_date), now()
  FROM public.contracts c
  JOIN public.units u ON u.id = c.unit_id
  JOIN public.buildings b ON b.id = u.building_id
  LEFT JOIN public.payments p ON p.contract_id = c.id AND p.period_ym = month_key
  WHERE b.auto_invoice_enabled AND (p_owner IS NULL OR b.owner_id = p_owner)
    AND c.status = 'active' AND c.start_date <= today AND c.end_date >= month_start
    AND c.monthly_rent >= 0 AND c.maintenance_fee >= 0
    AND c.monthly_rent::bigint + c.maintenance_fee BETWEEN 1 AND 2147483647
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

CREATE FUNCTION public.issue_my_current_rent_invoices()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid := auth.uid();
BEGIN
  IF owner IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN public.issue_current_rent_invoices(owner);
END;
$$;

REVOKE ALL ON FUNCTION public.protect_invoice_snapshot(), public.issue_current_rent_invoices(uuid),
  public.issue_my_current_rent_invoices() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_my_current_rent_invoices() TO authenticated;

CREATE OR REPLACE FUNCTION public.tenant_portal_overview()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', c.id, 'building_name', b.name, 'room_number', u.room_number,
    'deposit', c.deposit, 'monthly_rent', c.monthly_rent, 'maintenance_fee', c.maintenance_fee,
    'start_date', c.start_date, 'end_date', c.end_date, 'payment_day', c.payment_day, 'status', c.status,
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
