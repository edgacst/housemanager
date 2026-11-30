BEGIN;

-- No free plan. Every new account starts a one-month starter trial from its sign-up date.
-- When a period ends without renewal, existing data stays usable but nothing new can be added.
UPDATE public.account_subscriptions SET plan = 'starter' WHERE plan = 'free';
ALTER TABLE public.account_subscriptions DROP CONSTRAINT account_subscriptions_plan_check,
  ADD CONSTRAINT account_subscriptions_plan_check CHECK (plan IN ('starter', 'pro', 'enterprise')),
  ADD COLUMN trial boolean NOT NULL DEFAULT false;

-- Last day of the free trial for an account: one month after sign-up, inclusive (Asia/Seoul).
CREATE FUNCTION public.account_trial_end(p_owner uuid)
RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT ((u.created_at AT TIME ZONE 'Asia/Seoul')::date + interval '1 month' - interval '1 day')::date
  FROM auth.users u WHERE u.id = p_owner;
$$;

-- Effective plan and limits of an account. NULL limit = unlimited.
-- An account without a saved subscription is on its starter trial. Kept in step with src/lib/subscriptionPlans.ts.
CREATE OR REPLACE FUNCTION public.account_plan(p_owner uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH saved AS (
    SELECT s.* FROM public.account_subscriptions s WHERE s.owner_id = p_owner
  ), state AS (
    SELECT COALESCE((SELECT plan FROM saved), 'starter') AS plan,
      CASE WHEN EXISTS (SELECT 1 FROM saved) THEN (SELECT ends_at FROM saved) ELSE public.account_trial_end(p_owner) END AS ends_at,
      COALESCE((SELECT trial FROM saved), true) AS trial
  )
  SELECT jsonb_build_object(
    'plan', st.plan, 'saved_plan', st.plan, 'trial', st.trial, 'ends_at', st.ends_at,
    'expired', COALESCE(st.ends_at < (now() AT TIME ZONE 'Asia/Seoul')::date, false),
    'limits', CASE st.plan
      WHEN 'starter' THEN jsonb_build_object('buildings', 3, 'units', 50, 'members', 5)
      WHEN 'pro' THEN jsonb_build_object('buildings', 10, 'units', 200, 'members', 10)
      ELSE jsonb_build_object('buildings', (SELECT max_buildings FROM saved), 'units', (SELECT max_units FROM saved),
        'members', (SELECT max_members FROM saved))
    END
  ) FROM state st;
$$;

CREATE OR REPLACE FUNCTION public.enforce_plan_building_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  plan jsonb;
  limit_count integer;
BEGIN
  -- Only what a signed-in subscriber adds directly. Owner backup restores and database-owner work are not limited.
  IF current_setting('role', true) IS DISTINCT FROM 'authenticated'
    OR current_setting('housemanager.owner_backup_restore', true) = 'on' THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('plan-limit:' || NEW.owner_id::text));
  plan := public.account_plan(NEW.owner_id);
  IF (plan ->> 'expired')::boolean THEN
    RAISE EXCEPTION '%이 %에 끝나 새 건물을 등록할 수 없습니다. 요금제를 문의해 주세요.',
      CASE WHEN (plan ->> 'trial')::boolean THEN '무료 체험 기간' ELSE '이용 기간' END, plan ->> 'ends_at' USING ERRCODE = 'P0001';
  END IF;
  limit_count := (plan -> 'limits' ->> 'buildings')::integer;
  IF limit_count IS NOT NULL AND (SELECT count(*) FROM public.buildings WHERE owner_id = NEW.owner_id) >= limit_count THEN
    RAISE EXCEPTION '현재 요금제(%)는 건물 %동까지 등록할 수 있습니다. 더 등록하려면 요금제를 변경해 주세요.',
      public.plan_label(plan ->> 'plan'), limit_count USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_plan_unit_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid;
  plan jsonb;
  limit_count integer;
BEGIN
  -- Only what a signed-in subscriber adds directly. Owner backup restores and database-owner work are not limited.
  IF current_setting('role', true) IS DISTINCT FROM 'authenticated'
    OR current_setting('housemanager.owner_backup_restore', true) = 'on' THEN RETURN NEW; END IF;
  SELECT owner_id INTO owner FROM public.buildings WHERE id = NEW.building_id;
  IF owner IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('plan-limit:' || owner::text));
  plan := public.account_plan(owner);
  IF (plan ->> 'expired')::boolean THEN
    RAISE EXCEPTION '%이 %에 끝나 새 호실을 등록할 수 없습니다. 요금제를 문의해 주세요.',
      CASE WHEN (plan ->> 'trial')::boolean THEN '무료 체험 기간' ELSE '이용 기간' END, plan ->> 'ends_at' USING ERRCODE = 'P0001';
  END IF;
  limit_count := (plan -> 'limits' ->> 'units')::integer;
  IF limit_count IS NOT NULL AND (
    SELECT count(*) FROM public.units u JOIN public.buildings b ON b.id = u.building_id WHERE b.owner_id = owner
  ) >= limit_count THEN
    RAISE EXCEPTION '현재 요금제(%)는 호실 %개까지 등록할 수 있습니다. 더 등록하려면 요금제를 변경해 주세요.',
      public.plan_label(plan ->> 'plan'), limit_count USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

-- Administrators record paid plans (or extend a trial by saving starter with trial on).
DROP FUNCTION public.site_admin_set_plan(uuid, text, date, integer, integer, integer, text);
CREATE FUNCTION public.site_admin_set_plan(p_owner uuid, p_plan text, p_ends_at date, p_max_buildings integer,
  p_max_units integer, p_max_members integer, p_note text, p_trial boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin() THEN RAISE EXCEPTION '운영 관리자 권한이 필요합니다.' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_owner AND deleted_at IS NULL) THEN
    RAISE EXCEPTION '회원을 찾을 수 없습니다.' USING ERRCODE = 'P0001';
  END IF;
  IF p_plan NOT IN ('starter', 'pro', 'enterprise') THEN RAISE EXCEPTION '요금제를 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  IF COALESCE(p_trial, false) AND (p_plan <> 'starter' OR p_ends_at IS NULL) THEN
    RAISE EXCEPTION '무료 체험은 스타터 요금제와 종료일을 함께 지정해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.account_subscriptions AS s (owner_id, plan, ends_at, trial, max_buildings, max_units, max_members, note, updated_at, updated_by)
  VALUES (p_owner, p_plan, p_ends_at, COALESCE(p_trial, false),
    CASE WHEN p_plan = 'enterprise' THEN p_max_buildings END,
    CASE WHEN p_plan = 'enterprise' THEN p_max_units END,
    CASE WHEN p_plan = 'enterprise' THEN p_max_members END,
    left(btrim(COALESCE(p_note, '')), 200), now(), auth.uid())
  ON CONFLICT (owner_id) DO UPDATE SET plan = EXCLUDED.plan, ends_at = EXCLUDED.ends_at, trial = EXCLUDED.trial,
    max_buildings = EXCLUDED.max_buildings, max_units = EXCLUDED.max_units, max_members = EXCLUDED.max_members,
    note = EXCLUDED.note, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by;
  RETURN public.account_plan(p_owner);
END;
$$;

REVOKE ALL ON FUNCTION public.account_trial_end(uuid),
  public.site_admin_set_plan(uuid, text, date, integer, integer, integer, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.site_admin_set_plan(uuid, text, date, integer, integer, integer, text, boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
