BEGIN;

-- SaaS sending: every notice goes out from the service's own address (e.g. notice@houserent365.com).
-- Each owner only chooses the display name and the reply-to address. By default replies go to the
-- owner's login e-mail and the name is "<building> 임대인".
ALTER TABLE public.owner_reminder_settings
  ADD COLUMN sender_name text NOT NULL DEFAULT ''
    CHECK (char_length(sender_name) <= 40 AND sender_name !~ '[\r\n"<>]'),
  ADD COLUMN reply_to text NOT NULL DEFAULT ''
    CHECK (reply_to = '' OR (char_length(reply_to) <= 254 AND reply_to ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'));

-- Daily e-mail cap per owner so one account cannot use the service to send mail in bulk.
CREATE FUNCTION public.reminder_daily_email_cap()
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT 300 $$;

CREATE OR REPLACE FUNCTION public.due_arrears_reminders(p_owner uuid, p_respect_start_hour boolean)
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
        'days_overdue', today - arrears.anchor_due, 'step', stage.step, 'step_count', cardinality(rule.steps),
        'items', arrears.items, 'total', arrears.total,
        'sender_name', COALESCE(NULLIF(s.sender_name, ''), b.name || ' 임대인'),
        'reply_to', COALESCE(NULLIF(s.reply_to, ''), owner_account.email, '')
      ) AS candidate
      FROM public.contracts c
      JOIN public.units u ON u.id = c.unit_id
      JOIN public.buildings b ON b.id = u.building_id
      JOIN public.owner_reminder_settings s ON s.owner_id = b.owner_id AND s.enabled
      LEFT JOIN auth.users owner_account ON owner_account.id = b.owner_id
      LEFT JOIN public.tenant_portal_links l ON l.contract_id = c.id
      CROSS JOIN LATERAL (
        SELECT CASE WHEN b.reminder_mode = 'custom' THEN b.reminder_steps ELSE s.steps END AS steps,
          CASE WHEN b.reminder_mode = 'custom' THEN b.reminder_min_amount ELSE s.min_amount END AS min_amount,
          CASE WHEN b.reminder_mode = 'custom' THEN b.reminder_hour ELSE s.send_hour END AS send_hour
      ) rule
      CROSS JOIN LATERAL (
        SELECT items, (SELECT sum((i ->> 'amount')::bigint) FROM jsonb_array_elements(items) i) AS total,
          items -> 0 ->> 'period_ym' AS anchor_period, (items -> 0 ->> 'due_date')::date AS anchor_due
        FROM (SELECT public.deposit_arrears_items(c, today) AS items) found
      ) arrears
      CROSS JOIN LATERAL (
        SELECT max(step_days.position)::smallint AS step FROM unnest(rule.steps) WITH ORDINALITY AS step_days(day, position)
        WHERE today - arrears.anchor_due >= step_days.day
      ) stage
      WHERE b.reminder_mode <> 'off' AND c.status = 'active'
        AND (p_owner IS NULL OR b.owner_id = p_owner)
        AND (NOT p_respect_start_hour OR now_hour >= rule.send_hour)
        AND jsonb_array_length(arrears.items) > 0 AND arrears.total >= rule.min_amount
        AND stage.step IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.arrears_reminders sent
          WHERE sent.contract_id = c.id AND sent.anchor_period = arrears.anchor_period AND sent.step >= stage.step
        )
    ) due
  ), '[]'::jsonb);
END;
$$;

-- Same as before, plus the daily cap: past the cap the notice is still recorded and pushed, but not e-mailed.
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

  -- Serialize claims of one owner so concurrent runs cannot pass the cap together.
  PERFORM pg_advisory_xact_lock(hashtext('arrears_reminders:' || owner::text));
  IF email <> '' AND (
    SELECT count(*) FROM public.arrears_reminders r
    WHERE r.owner_id = owner AND r.email_status IN ('pending', 'sent')
      AND r.created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul'
  ) >= public.reminder_daily_email_cap() THEN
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

-- Lets the sender know whether to e-mail after claiming (the cap may have turned e-mail off).
CREATE FUNCTION public.arrears_reminder_email_pending(p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.arrears_reminders WHERE id = p_id AND email_status = 'pending');
$$;

-- What the owner's screen shows as the sender identity, with defaults filled in.
CREATE FUNCTION public.owner_reminder_identity()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN (
    SELECT jsonb_build_object(
      'login_email', COALESCE(account.email, ''),
      'sender_name', COALESCE(s.sender_name, ''),
      'reply_to', COALESCE(s.reply_to, ''),
      'effective_reply_to', COALESCE(NULLIF(s.reply_to, ''), account.email, ''),
      'daily_cap', public.reminder_daily_email_cap()
    )
    FROM auth.users account LEFT JOIN public.owner_reminder_settings s ON s.owner_id = account.id
    WHERE account.id = actor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reminder_daily_email_cap(), public.arrears_reminder_email_pending(uuid),
  public.owner_reminder_identity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reminder_daily_email_cap(), public.arrears_reminder_email_pending(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.owner_reminder_identity() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
