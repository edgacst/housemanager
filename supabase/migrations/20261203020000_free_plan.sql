BEGIN;

-- Free plan (2026-12-03): buildings 3, units 3, no team members, 100MB of files,
-- and only the building and contract screens. It never expires.
-- New accounts still start with the 3-month starter trial. When a trial or a paid period
-- ends without renewal the account moves to the free plan instead of being locked:
-- every record stays, only the free limits and screens apply ('lapsed' says so).
-- Storage limits are now counted in MB ('storage_mb') so the free plan can have 100MB.

ALTER TABLE public.account_subscriptions DROP CONSTRAINT account_subscriptions_plan_check,
  ADD CONSTRAINT account_subscriptions_plan_check CHECK (plan IN ('free', 'starter', 'pro', 'enterprise'));

CREATE OR REPLACE FUNCTION public.account_plan(p_owner uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH saved AS (
    SELECT s.* FROM public.account_subscriptions s WHERE s.owner_id = p_owner
  ), state AS (
    SELECT COALESCE((SELECT plan FROM saved), 'starter') AS plan,
      CASE WHEN EXISTS (SELECT 1 FROM saved) THEN (SELECT ends_at FROM saved) ELSE public.account_trial_end(p_owner) END AS ends_at,
      COALESCE((SELECT trial FROM saved), true) AS trial,
      EXISTS (SELECT 1 FROM public.site_admins a WHERE a.user_id = p_owner) AS operator
  ), effective AS (
    SELECT st.*,
      st.plan <> 'free' AND COALESCE(st.ends_at < (now() AT TIME ZONE 'Asia/Seoul')::date, false) AS lapsed
    FROM state st
  )
  SELECT CASE WHEN e.operator THEN jsonb_build_object(
      'plan', 'enterprise', 'saved_plan', e.plan, 'trial', false, 'ends_at', NULL, 'expired', false, 'lapsed', false, 'operator', true,
      'limits', jsonb_build_object('buildings', NULL, 'units', NULL, 'members', NULL, 'storage_gb', NULL, 'storage_mb', NULL))
  WHEN e.plan = 'free' OR e.lapsed THEN jsonb_build_object(
      'plan', 'free', 'saved_plan', e.plan, 'trial', false, 'ends_at', NULL, 'expired', false, 'operator', false,
      'lapsed', e.lapsed, 'lapsed_trial', e.lapsed AND e.trial, 'lapsed_on', CASE WHEN e.lapsed THEN e.ends_at END,
      'limits', jsonb_build_object('buildings', 3, 'units', 3, 'members', 0, 'storage_gb', NULL, 'storage_mb', 100))
  ELSE jsonb_build_object(
    'plan', e.plan, 'saved_plan', e.plan, 'trial', e.trial, 'ends_at', e.ends_at, 'operator', false,
    'expired', false, 'lapsed', false,
    'limits', CASE e.plan
      WHEN 'starter' THEN jsonb_build_object('buildings', 10, 'units', 100, 'members', 5, 'storage_gb', 1, 'storage_mb', 1024)
      WHEN 'pro' THEN jsonb_build_object('buildings', 20, 'units', 400, 'members', 10, 'storage_gb', 10, 'storage_mb', 10240)
      ELSE jsonb_build_object('buildings', (SELECT max_buildings FROM saved), 'units', (SELECT max_units FROM saved),
        'members', (SELECT max_members FROM saved), 'storage_gb', (SELECT max_storage_gb FROM saved),
        'storage_mb', (SELECT max_storage_gb * 1024 FROM saved))
    END
  ) END FROM effective e;
$$;

CREATE OR REPLACE FUNCTION public.enforce_storage_quota()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner uuid;
  v_limit bigint;
  v_used bigint;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.byte_size <= OLD.byte_size THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'contract_files' THEN
    SELECT c.owner_id INTO v_owner FROM public.contracts c WHERE c.id = NEW.contract_id;
  ELSIF TG_TABLE_NAME = 'repair_photos' THEN
    SELECT c.owner_id INTO v_owner FROM public.tenant_repairs r JOIN public.contracts c ON c.id = r.contract_id WHERE r.id = NEW.repair_id;
  ELSIF TG_TABLE_NAME IN ('meter_readings', 'listing_photos') THEN
    SELECT b.owner_id INTO v_owner FROM public.units u JOIN public.buildings b ON b.id = u.building_id WHERE u.id = NEW.unit_id;
  ELSE
    SELECT x.owner_id INTO v_owner FROM public.expenses x WHERE x.id = NEW.expense_id;
  END IF;
  IF v_owner IS NULL THEN RETURN NEW; END IF;
  v_limit := (public.account_plan(v_owner) -> 'limits' ->> 'storage_mb')::bigint;
  IF v_limit IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storage:' || v_owner::text));
  v_used := public.storage_used_bytes(v_owner) - CASE WHEN TG_OP = 'UPDATE' THEN OLD.byte_size ELSE 0 END;
  IF v_used + NEW.byte_size > v_limit * 1048576 THEN
    RAISE EXCEPTION '저장 공간(%)을 모두 사용했습니다. 사용하지 않는 파일을 지우거나 더 큰 요금제를 이용해 주세요.',
      CASE WHEN v_limit % 1024 = 0 THEN (v_limit / 1024) || 'GB' ELSE v_limit || 'MB' END USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

-- Administrators can also put an account on the free plan (no end date, no custom limits).
CREATE OR REPLACE FUNCTION public.site_admin_set_plan(p_owner uuid, p_plan text, p_ends_at date, p_max_buildings integer, p_max_units integer,
  p_max_members integer, p_note text, p_trial boolean DEFAULT false, p_max_storage_gb integer DEFAULT NULL::integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin() THEN RAISE EXCEPTION '운영 관리자 권한이 필요합니다.' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_owner AND deleted_at IS NULL) THEN
    RAISE EXCEPTION '회원을 찾을 수 없습니다.' USING ERRCODE = 'P0001';
  END IF;
  IF p_plan NOT IN ('free', 'starter', 'pro', 'enterprise') THEN RAISE EXCEPTION '요금제를 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  IF COALESCE(p_trial, false) AND (p_plan <> 'starter' OR p_ends_at IS NULL) THEN
    RAISE EXCEPTION '무료 체험은 스타터 요금제와 종료일을 함께 지정해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.account_subscriptions AS s (owner_id, plan, ends_at, trial, max_buildings, max_units, max_members, max_storage_gb, note, updated_at, updated_by)
  VALUES (p_owner, p_plan, CASE WHEN p_plan = 'free' THEN NULL ELSE p_ends_at END, COALESCE(p_trial, false),
    CASE WHEN p_plan = 'enterprise' THEN p_max_buildings END,
    CASE WHEN p_plan = 'enterprise' THEN p_max_units END,
    CASE WHEN p_plan = 'enterprise' THEN p_max_members END,
    CASE WHEN p_plan = 'enterprise' THEN p_max_storage_gb END,
    left(btrim(COALESCE(p_note, '')), 200), now(), auth.uid())
  ON CONFLICT (owner_id) DO UPDATE SET plan = EXCLUDED.plan, ends_at = EXCLUDED.ends_at, trial = EXCLUDED.trial,
    max_buildings = EXCLUDED.max_buildings, max_units = EXCLUDED.max_units, max_members = EXCLUDED.max_members, max_storage_gb = EXCLUDED.max_storage_gb,
    note = EXCLUDED.note, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by;
  RETURN public.account_plan(p_owner);
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
