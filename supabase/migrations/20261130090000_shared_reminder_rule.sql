BEGIN;

-- One arrears notice rule per owner applies to every building, including buildings added later.
-- A building can follow it ('default'), use its own schedule ('custom') or opt out ('off').
CREATE TABLE public.owner_reminder_settings (
  owner_id uuid PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  steps smallint[] NOT NULL DEFAULT '{1,7,30}' CHECK (public.reminder_steps_valid(steps)),
  min_amount integer NOT NULL DEFAULT 10000 CHECK (min_amount BETWEEN 0 AND 100000000),
  send_hour smallint NOT NULL DEFAULT 10 CHECK (send_hour BETWEEN 8 AND 20),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.owner_reminder_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY owner_reminder_settings_own ON public.owner_reminder_settings FOR ALL TO authenticated
  USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
REVOKE ALL ON public.owner_reminder_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.owner_reminder_settings TO authenticated;

ALTER TABLE public.buildings ADD COLUMN reminder_mode text NOT NULL DEFAULT 'default'
  CHECK (reminder_mode IN ('default', 'custom', 'off'));

-- Carry over what owners set per building: the first enabled building's values become the shared rule.
INSERT INTO public.owner_reminder_settings (owner_id, enabled, steps, min_amount, send_hour)
SELECT DISTINCT ON (b.owner_id) b.owner_id, true, b.reminder_steps, b.reminder_min_amount, b.reminder_hour
FROM public.buildings b WHERE b.reminder_enabled
ORDER BY b.owner_id, b.created_at, b.id;
UPDATE public.buildings b SET reminder_mode = CASE
  WHEN NOT b.reminder_enabled THEN 'off'
  WHEN (b.reminder_steps, b.reminder_min_amount, b.reminder_hour) = (s.steps, s.min_amount, s.send_hour) THEN 'default'
  ELSE 'custom' END
FROM public.owner_reminder_settings s WHERE s.owner_id = b.owner_id;
ALTER TABLE public.buildings DROP COLUMN reminder_enabled;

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
        'items', arrears.items, 'total', arrears.total
      ) AS candidate
      FROM public.contracts c
      JOIN public.units u ON u.id = c.unit_id
      JOIN public.buildings b ON b.id = u.building_id
      JOIN public.owner_reminder_settings s ON s.owner_id = b.owner_id AND s.enabled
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

NOTIFY pgrst, 'reload schema';

COMMIT;
