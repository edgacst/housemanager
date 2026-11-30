BEGIN;

-- Automatic arrears notices by e-mail and web push, configured per building.
CREATE FUNCTION public.reminder_steps_valid(steps smallint[])
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT cardinality(steps) BETWEEN 1 AND 3
    AND NOT EXISTS (SELECT 1 FROM unnest(steps) WITH ORDINALITY AS s(day, position)
      WHERE s.day IS NULL OR s.day NOT BETWEEN 1 AND 365
        OR (s.position > 1 AND s.day <= steps[s.position - 1]));
$$;

ALTER TABLE public.buildings
  ADD COLUMN reminder_enabled boolean NOT NULL DEFAULT false,
  -- Days after the oldest unpaid due date at which the 1st, 2nd and 3rd notice go out.
  ADD COLUMN reminder_steps smallint[] NOT NULL DEFAULT '{1,7,30}' CHECK (public.reminder_steps_valid(reminder_steps)),
  ADD COLUMN reminder_min_amount integer NOT NULL DEFAULT 10000 CHECK (reminder_min_amount BETWEEN 0 AND 100000000),
  -- Earliest hour (Asia/Seoul) to send. Nothing is sent from 21:00.
  ADD COLUMN reminder_hour smallint NOT NULL DEFAULT 10 CHECK (reminder_hour BETWEEN 8 AND 20);

ALTER TABLE public.device_push_deliveries DROP CONSTRAINT device_push_deliveries_kind_check,
  ADD CONSTRAINT device_push_deliveries_kind_check
  CHECK (kind IN ('invoice', 'payment', 'repair_submitted', 'repair_updated', 'staff_assigned', 'test', 'arrears'));
ALTER TABLE public.device_push_inbox DROP CONSTRAINT device_push_inbox_kind_check,
  ADD CONSTRAINT device_push_inbox_kind_check
  CHECK (kind IN ('invoice', 'payment', 'repair_submitted', 'repair_updated', 'staff_assigned', 'test', 'arrears'));

-- One row per notice. The unique key keeps a step from being sent twice for the same oldest unpaid month.
CREATE TABLE public.arrears_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contract_id uuid NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
  anchor_period text NOT NULL CHECK (anchor_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  step smallint NOT NULL CHECK (step BETWEEN 1 AND 3),
  total_amount bigint NOT NULL CHECK (total_amount >= 0),
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  email_to text NOT NULL DEFAULT '',
  email_status text NOT NULL DEFAULT 'skipped' CHECK (email_status IN ('pending', 'sent', 'failed', 'skipped')),
  push_status text NOT NULL DEFAULT 'skipped' CHECK (push_status IN ('queued', 'skipped')),
  error text NOT NULL DEFAULT '' CHECK (char_length(error) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (contract_id, anchor_period, step)
);
CREATE INDEX arrears_reminders_owner_idx ON public.arrears_reminders (owner_id, created_at DESC);
ALTER TABLE public.arrears_reminders ENABLE ROW LEVEL SECURITY;
CREATE POLICY arrears_reminders_owner_read ON public.arrears_reminders FOR SELECT TO authenticated USING (owner_id = auth.uid());
REVOKE ALL ON public.arrears_reminders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.arrears_reminders TO authenticated;

-- Notices that are due now. p_owner NULL means every owner (the local scheduler).
-- p_respect_start_hour false lets an owner send now from the screen; quiet hours (21:00-08:00) always apply.
CREATE FUNCTION public.due_arrears_reminders(p_owner uuid, p_respect_start_hour boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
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
        'days_overdue', today - arrears.anchor_due, 'step', stage.step, 'step_count', cardinality(b.reminder_steps),
        'items', arrears.items, 'total', arrears.total
      ) AS candidate
      FROM public.contracts c
      JOIN public.units u ON u.id = c.unit_id
      JOIN public.buildings b ON b.id = u.building_id
      LEFT JOIN public.tenant_portal_links l ON l.contract_id = c.id
      CROSS JOIN LATERAL (
        SELECT items, (SELECT sum((i ->> 'amount')::bigint) FROM jsonb_array_elements(items) i) AS total,
          items -> 0 ->> 'period_ym' AS anchor_period, (items -> 0 ->> 'due_date')::date AS anchor_due
        FROM (SELECT public.deposit_arrears_items(c, today) AS items) found
      ) arrears
      CROSS JOIN LATERAL (
        SELECT max(s.position)::smallint AS step FROM unnest(b.reminder_steps) WITH ORDINALITY AS s(day, position)
        WHERE today - arrears.anchor_due >= s.day
      ) stage
      WHERE b.reminder_enabled AND c.status = 'active'
        AND (p_owner IS NULL OR b.owner_id = p_owner)
        AND (NOT p_respect_start_hour OR now_hour >= b.reminder_hour)
        AND jsonb_array_length(arrears.items) > 0 AND arrears.total >= b.reminder_min_amount
        AND stage.step IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.arrears_reminders sent
          WHERE sent.contract_id = c.id AND sent.anchor_period = arrears.anchor_period AND sent.step >= stage.step
        )
    ) due
  ), '[]'::jsonb);
END;
$$;

-- Records the notice before it is sent so a crash never sends it twice, and queues the web push.
-- Returns NULL when another run already took this notice.
CREATE FUNCTION public.claim_arrears_reminder(p_contract uuid, p_anchor text, p_step smallint, p_total bigint, p_items jsonb, p_email text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid;
  recipient uuid;
  claimed uuid;
BEGIN
  SELECT b.owner_id, l.tenant_id INTO owner, recipient
  FROM public.contracts c JOIN public.units u ON u.id = c.unit_id JOIN public.buildings b ON b.id = u.building_id
  LEFT JOIN public.tenant_portal_links l ON l.contract_id = c.id
  WHERE c.id = p_contract;
  IF owner IS NULL THEN RETURN NULL; END IF;

  INSERT INTO public.arrears_reminders (owner_id, contract_id, anchor_period, step, total_amount, items, email_to, email_status, push_status)
  VALUES (owner, p_contract, p_anchor, p_step, p_total, p_items, COALESCE(p_email, ''),
    CASE WHEN COALESCE(p_email, '') = '' THEN 'skipped' ELSE 'pending' END,
    CASE WHEN recipient IS NULL THEN 'skipped' ELSE 'queued' END)
  ON CONFLICT (contract_id, anchor_period, step) DO NOTHING
  RETURNING id INTO claimed;
  IF claimed IS NOT NULL AND recipient IS NOT NULL THEN
    PERFORM public.enqueue_device_push(recipient, 'arrears');
  END IF;
  RETURN claimed;
END;
$$;

CREATE FUNCTION public.finish_arrears_reminder(p_id uuid, p_email_status text, p_error text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.arrears_reminders SET email_status = p_email_status, error = left(COALESCE(p_error, ''), 300)
  WHERE id = p_id AND email_status = 'pending' AND p_email_status IN ('sent', 'failed', 'skipped');
$$;

-- What the owner's screen previews: notices due now for this account, regardless of the building's start hour.
CREATE FUNCTION public.owner_due_arrears_reminders()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN public.due_arrears_reminders(auth.uid(), false);
END;
$$;

REVOKE ALL ON FUNCTION public.reminder_steps_valid(smallint[]), public.due_arrears_reminders(uuid, boolean),
  public.claim_arrears_reminder(uuid, text, smallint, bigint, jsonb, text), public.finish_arrears_reminder(uuid, text, text),
  public.owner_due_arrears_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reminder_steps_valid(smallint[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.due_arrears_reminders(uuid, boolean), public.claim_arrears_reminder(uuid, text, smallint, bigint, jsonb, text),
  public.finish_arrears_reminder(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.owner_due_arrears_reminders() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
