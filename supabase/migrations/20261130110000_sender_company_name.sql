BEGIN;

-- The name a notice is sent and signed with: the owner's own setting, then the company name given at sign-up
-- (business members), then the member's name, and finally "<building> 임대인".
CREATE FUNCTION public.owner_sender_name(p_owner uuid, p_building_name text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT left(regexp_replace(btrim(COALESCE(
    NULLIF(btrim(s.sender_name), ''),
    NULLIF(btrim(CASE WHEN account.raw_user_meta_data ->> 'account_type' = 'personal' THEN NULL
      ELSE account.raw_user_meta_data ->> 'company_name' END), ''),
    NULLIF(btrim(account.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(btrim(account.raw_user_meta_data ->> 'display_name'), ''),
    NULLIF(btrim(account.raw_user_meta_data ->> 'name'), ''),
    NULLIF(btrim(COALESCE(p_building_name, '')), '') || ' 임대인',
    '임대인'
  )), '[\r\n"<>]', '', 'g'), 40)
  FROM (SELECT p_owner AS id) owner
  LEFT JOIN auth.users account ON account.id = owner.id
  LEFT JOIN public.owner_reminder_settings s ON s.owner_id = owner.id;
$$;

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
        'sender_name', public.owner_sender_name(b.owner_id, b.name),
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

CREATE OR REPLACE FUNCTION public.owner_reminder_identity()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN (
    SELECT jsonb_build_object(
      'login_email', COALESCE(account.email, ''),
      'sender_name', COALESCE(s.sender_name, ''),
      -- With no saved name and no company or member name this falls back to "<first building> 임대인".
      'effective_sender_name', public.owner_sender_name(actor,
        (SELECT b.name FROM public.buildings b WHERE b.owner_id = actor ORDER BY b.created_at, b.id LIMIT 1)),
      'reply_to', COALESCE(s.reply_to, ''),
      'effective_reply_to', COALESCE(NULLIF(s.reply_to, ''), account.email, ''),
      'daily_cap', public.reminder_daily_email_cap()
    )
    FROM auth.users account LEFT JOIN public.owner_reminder_settings s ON s.owner_id = account.id
    WHERE account.id = actor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.owner_sender_name(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_sender_name(uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
