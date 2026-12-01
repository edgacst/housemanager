BEGIN;

-- Pre-due notice (납부일 전 안내): a few days before the payment day, e-mail the tenant the amount, due date and
-- payment account in the company's name. Same sender, send hour and daily e-mail cap as the arrears notices.
ALTER TABLE public.owner_reminder_settings
  ADD COLUMN pre_due_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN pre_due_days smallint NOT NULL DEFAULT 3 CHECK (pre_due_days BETWEEN 1 AND 14);
GRANT SELECT (pre_due_enabled, pre_due_days), INSERT (pre_due_enabled, pre_due_days), UPDATE (pre_due_enabled, pre_due_days)
  ON public.owner_reminder_settings TO authenticated;

CREATE TABLE public.pre_due_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contract_id uuid NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
  period_ym text NOT NULL CHECK (period_ym ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  due_date date NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  items jsonb NOT NULL DEFAULT '[]',
  email_to text NOT NULL,
  email_status text NOT NULL CHECK (email_status IN ('pending', 'sent', 'failed', 'skipped')),
  error text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (contract_id, period_ym)
);
CREATE INDEX pre_due_notices_owner_idx ON public.pre_due_notices (owner_id, created_at DESC);
ALTER TABLE public.pre_due_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pre_due_notices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.pre_due_notices TO authenticated;
CREATE POLICY pre_due_notices_view ON public.pre_due_notices FOR SELECT TO authenticated USING (public.contract_access(contract_id, 'view'));

-- E-mails sent today by one company (arrears + pre-due share the daily cap).
CREATE FUNCTION public.service_emails_today(p_owner uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT ((SELECT count(*) FROM public.arrears_reminders r WHERE r.owner_id = p_owner AND r.email_status IN ('pending', 'sent')
      AND r.created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul')
    + (SELECT count(*) FROM public.pre_due_notices n WHERE n.owner_id = p_owner AND n.email_status IN ('pending', 'sent')
      AND n.created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul'))::integer;
$$;

-- Contracts whose payment day falls within the next N days (today included), with something still to pay and no notice yet.
CREATE FUNCTION public.due_pre_due_notices(p_owner uuid, p_respect_start_hour boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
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
      WHERE c.status = 'active' AND b.reminder_mode <> 'off'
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
$$;

CREATE FUNCTION public.claim_pre_due_notice(p_contract uuid, p_period text, p_due date, p_amount bigint, p_items jsonb, p_email text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid;
  claimed uuid;
  over_cap boolean;
BEGIN
  SELECT b.owner_id INTO owner FROM public.contracts c JOIN public.units u ON u.id = c.unit_id JOIN public.buildings b ON b.id = u.building_id
  WHERE c.id = p_contract;
  IF owner IS NULL OR COALESCE(p_amount, 0) <= 0 THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('arrears_reminders:' || owner::text));
  over_cap := public.service_emails_today(owner) >= public.reminder_daily_email_cap();
  INSERT INTO public.pre_due_notices (owner_id, contract_id, period_ym, due_date, amount, items, email_to, email_status, error)
  VALUES (owner, p_contract, p_period, p_due, p_amount, COALESCE(p_items, '[]'), COALESCE(p_email, ''),
    CASE WHEN over_cap THEN 'skipped' ELSE 'pending' END,
    CASE WHEN over_cap THEN '하루 이메일 발송 한도를 넘어 보내지 않았습니다.' ELSE '' END)
  ON CONFLICT (contract_id, period_ym) DO NOTHING
  RETURNING id INTO claimed;
  RETURN claimed;
END;
$$;

CREATE FUNCTION public.pre_due_notice_email_pending(p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.pre_due_notices WHERE id = p_id AND email_status = 'pending');
$$;

CREATE FUNCTION public.finish_pre_due_notice(p_id uuid, p_email_status text, p_error text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.pre_due_notices SET email_status = p_email_status, error = left(COALESCE(p_error, ''), 300)
  WHERE id = p_id AND email_status = 'pending' AND p_email_status IN ('sent', 'failed', 'skipped');
$$;

-- Arrears claims now count pre-due e-mails toward the same daily cap.
CREATE OR REPLACE FUNCTION public.claim_arrears_reminder(p_contract uuid, p_anchor text, p_step smallint, p_total bigint, p_items jsonb, p_email text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid;
  recipient uuid;
  claimed uuid;
  email text := COALESCE(p_email, '');
  over_cap boolean := false;
BEGIN
  SELECT b.owner_id, l.tenant_id INTO owner, recipient
  FROM public.contracts c JOIN public.units u ON u.id = c.unit_id JOIN public.buildings b ON b.id = u.building_id
  LEFT JOIN public.tenant_portal_links l ON l.contract_id = c.id
  WHERE c.id = p_contract;
  IF owner IS NULL THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('arrears_reminders:' || owner::text));
  IF email <> '' AND public.service_emails_today(owner) >= public.reminder_daily_email_cap() THEN
    over_cap := true;
  END IF;
  INSERT INTO public.arrears_reminders (owner_id, contract_id, anchor_period, step, total_amount, items, email_to, email_status, push_status, error)
  VALUES (owner, p_contract, p_anchor, p_step, p_total, p_items, email,
    CASE WHEN email = '' OR over_cap THEN 'skipped' ELSE 'pending' END,
    CASE WHEN recipient IS NULL THEN 'skipped' ELSE 'queued' END,
    CASE WHEN over_cap THEN '하루 이메일 발송 한도를 넘어 이메일은 보내지 않았습니다.' ELSE '' END)
  ON CONFLICT (contract_id, anchor_period, step) DO NOTHING
  RETURNING id INTO claimed;
  IF claimed IS NOT NULL AND recipient IS NOT NULL THEN
    PERFORM public.enqueue_device_push(recipient, 'arrears');
  END IF;
  RETURN claimed;
END;
$$;

-- Screen: who would get a pre-due notice now (members see their buildings only).
CREATE FUNCTION public.owner_due_pre_due_notices()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(item) FROM jsonb_array_elements(public.due_pre_due_notices(public.acting_owner(), false)) item
    WHERE public.contract_access((item ->> 'contract_id')::uuid, 'view')), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.service_emails_today(uuid), public.due_pre_due_notices(uuid, boolean),
  public.claim_pre_due_notice(uuid, text, date, bigint, jsonb, text), public.pre_due_notice_email_pending(uuid),
  public.finish_pre_due_notice(uuid, text, text), public.owner_due_pre_due_notices() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.due_pre_due_notices(uuid, boolean), public.claim_pre_due_notice(uuid, text, date, bigint, jsonb, text),
  public.pre_due_notice_email_pending(uuid), public.finish_pre_due_notice(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.owner_due_pre_due_notices() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
