BEGIN;

-- Subscription plan per subscriber account. Site administrators assign it; payments come later.
CREATE TABLE public.account_subscriptions (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  plan text NOT NULL CHECK (plan IN ('free', 'starter', 'pro', 'enterprise')),
  -- Last day of use (inclusive, Asia/Seoul). NULL means no end date. After it the account falls back to free limits.
  ends_at date,
  -- Enterprise only: agreed limits. NULL means unlimited.
  max_buildings integer CHECK (max_buildings IS NULL OR max_buildings > 0),
  max_units integer CHECK (max_units IS NULL OR max_units > 0),
  max_members integer CHECK (max_members IS NULL OR max_members >= 0),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
ALTER TABLE public.account_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY account_subscriptions_own_read ON public.account_subscriptions FOR SELECT TO authenticated USING (owner_id = auth.uid());
REVOKE ALL ON public.account_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.account_subscriptions TO authenticated;

-- Effective plan and limits of an account. NULL limit = unlimited.
-- Kept in step with src/lib/subscriptionPlans.ts.
CREATE FUNCTION public.account_plan(p_owner uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH saved AS (
    SELECT s.* FROM public.account_subscriptions s WHERE s.owner_id = p_owner
  ), state AS (
    SELECT COALESCE((SELECT plan FROM saved), 'free') AS saved_plan,
      (SELECT ends_at FROM saved) AS ends_at,
      COALESCE((SELECT ends_at < (now() AT TIME ZONE 'Asia/Seoul')::date FROM saved), false) AS expired
  ), effective AS (
    SELECT CASE WHEN expired THEN 'free' ELSE saved_plan END AS plan, saved_plan, ends_at, expired FROM state
  )
  SELECT jsonb_build_object(
    'plan', e.plan, 'saved_plan', e.saved_plan, 'ends_at', e.ends_at, 'expired', e.expired,
    'limits', CASE e.plan
      WHEN 'free' THEN jsonb_build_object('buildings', 1, 'units', 3, 'members', 0)
      WHEN 'starter' THEN jsonb_build_object('buildings', 3, 'units', 50, 'members', 1)
      WHEN 'pro' THEN jsonb_build_object('buildings', 10, 'units', 200, 'members', 5)
      ELSE jsonb_build_object('buildings', (SELECT max_buildings FROM saved), 'units', (SELECT max_units FROM saved),
        'members', (SELECT max_members FROM saved))
    END
  ) FROM effective e;
$$;

-- Limits apply to what a signed-in subscriber adds. Restores and administrator work run as the database
-- owner and are not limited, so existing data is never refused.
CREATE FUNCTION public.enforce_plan_building_limit()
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
  limit_count := (plan -> 'limits' ->> 'buildings')::integer;
  IF limit_count IS NOT NULL AND (SELECT count(*) FROM public.buildings WHERE owner_id = NEW.owner_id) >= limit_count THEN
    RAISE EXCEPTION '현재 요금제(%)는 건물 %동까지 등록할 수 있습니다. 더 등록하려면 요금제를 변경해 주세요.',
      public.plan_label(plan ->> 'plan'), limit_count USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.enforce_plan_unit_limit()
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

CREATE FUNCTION public.plan_label(p_plan text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_plan WHEN 'free' THEN '무료' WHEN 'starter' THEN '스타터' WHEN 'pro' THEN '프로' WHEN 'enterprise' THEN '엔터프라이즈' ELSE p_plan END;
$$;

CREATE TRIGGER enforce_plan_building_limit BEFORE INSERT ON public.buildings
FOR EACH ROW EXECUTE FUNCTION public.enforce_plan_building_limit();
CREATE TRIGGER enforce_plan_unit_limit BEFORE INSERT ON public.units
FOR EACH ROW EXECUTE FUNCTION public.enforce_plan_unit_limit();

-- What the subscriber's dashboard shows: plan, period and usage against the limits.
CREATE FUNCTION public.owner_plan_usage()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN public.account_plan(actor) || jsonb_build_object('usage', jsonb_build_object(
    'buildings', (SELECT count(*) FROM public.buildings WHERE owner_id = actor),
    'units', (SELECT count(*) FROM public.units u JOIN public.buildings b ON b.id = u.building_id WHERE b.owner_id = actor),
    'members', 0
  ));
END;
$$;

-- Site administrators assign plans.
CREATE FUNCTION public.site_admin_set_plan(p_owner uuid, p_plan text, p_ends_at date, p_max_buildings integer,
  p_max_units integer, p_max_members integer, p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin() THEN RAISE EXCEPTION '운영 관리자 권한이 필요합니다.' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_owner AND deleted_at IS NULL) THEN
    RAISE EXCEPTION '회원을 찾을 수 없습니다.' USING ERRCODE = 'P0001';
  END IF;
  IF p_plan NOT IN ('free', 'starter', 'pro', 'enterprise') THEN RAISE EXCEPTION '요금제를 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO public.account_subscriptions AS s (owner_id, plan, ends_at, max_buildings, max_units, max_members, note, updated_at, updated_by)
  VALUES (p_owner, p_plan, p_ends_at,
    CASE WHEN p_plan = 'enterprise' THEN p_max_buildings END,
    CASE WHEN p_plan = 'enterprise' THEN p_max_units END,
    CASE WHEN p_plan = 'enterprise' THEN p_max_members END,
    left(btrim(COALESCE(p_note, '')), 200), now(), auth.uid())
  ON CONFLICT (owner_id) DO UPDATE SET plan = EXCLUDED.plan, ends_at = EXCLUDED.ends_at,
    max_buildings = EXCLUDED.max_buildings, max_units = EXCLUDED.max_units, max_members = EXCLUDED.max_members,
    note = EXCLUDED.note, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by;
  RETURN public.account_plan(p_owner);
END;
$$;

-- Member list for administrators, now with plan and usage.
CREATE OR REPLACE FUNCTION public.site_admin_members(p_search text DEFAULT '', p_offset integer DEFAULT 0, p_limit integer DEFAULT 20)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  keyword text := lower(left(btrim(COALESCE(p_search, '')), 120));
BEGIN
  IF NOT public.is_site_admin() THEN
    RAISE EXCEPTION 'Site administrator access required' USING ERRCODE = '42501';
  END IF;

  RETURN (
    WITH accounts AS (
      SELECT u.id, u.created_at,
        CASE WHEN u.raw_app_meta_data ->> 'managed_tenant' = 'true'
          THEN NULLIF(u.raw_app_meta_data ->> 'managed_username', '') ELSE NULLIF(u.email, '') END AS login,
        COALESCE(
          CASE WHEN u.raw_user_meta_data ->> 'account_type' = 'business'
            THEN NULLIF(btrim(u.raw_user_meta_data ->> 'company_name'), '') END,
          NULLIF(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
          NULLIF(btrim(u.raw_user_meta_data ->> 'display_name'), ''),
          NULLIF(btrim(u.raw_user_meta_data ->> 'name'), '')
        ) AS display_name,
        CASE
          WHEN u.raw_app_meta_data ->> 'managed_tenant' = 'true' THEN 'tenant'
          WHEN u.raw_user_meta_data ->> 'account_type' = 'business' THEN 'business'
          WHEN u.raw_user_meta_data ->> 'account_type' = 'personal' THEN 'personal'
          WHEN u.raw_user_meta_data ->> 'portal_role' = 'tenant' THEN 'tenant'
          WHEN u.raw_user_meta_data ->> 'portal_role' = 'staff' THEN 'staff'
          ELSE 'personal'
        END AS member_type,
        a.user_id IS NOT NULL AND COALESCE(u.raw_app_meta_data ->> 'managed_tenant', 'false') <> 'true' AS is_site_admin,
        public.account_plan(u.id) AS plan,
        (SELECT row_to_json(s) FROM (SELECT sub.max_buildings, sub.max_units, sub.max_members, sub.note
          FROM public.account_subscriptions sub WHERE sub.owner_id = u.id) s)::jsonb AS subscription,
        jsonb_build_object(
          'buildings', (SELECT count(*) FROM public.buildings b WHERE b.owner_id = u.id),
          'units', (SELECT count(*) FROM public.units un JOIN public.buildings b ON b.id = un.building_id WHERE b.owner_id = u.id)
        ) AS usage
      FROM auth.users u
      LEFT JOIN public.site_admins a ON a.user_id = u.id
      WHERE u.deleted_at IS NULL
    ), matching AS (
      SELECT * FROM accounts
      WHERE keyword = '' OR strpos(lower(login), keyword) > 0 OR strpos(lower(display_name), keyword) > 0
    ), page AS (
      SELECT * FROM matching
      ORDER BY created_at DESC NULLS LAST, id DESC
      LIMIT least(greatest(COALESCE(p_limit, 20), 1), 50)
      OFFSET greatest(COALESCE(p_offset, 0), 0)
    )
    SELECT jsonb_build_object(
      'total', (SELECT count(*) FROM matching),
      'rows', COALESCE((SELECT jsonb_agg(to_jsonb(page) ORDER BY created_at DESC NULLS LAST, id DESC) FROM page), '[]'::jsonb)
    )
  );
END;
$$;

-- Accounts already in use keep working: owners with buildings start on enterprise without limits until an
-- administrator assigns their plan.
INSERT INTO public.account_subscriptions (owner_id, plan, note)
SELECT DISTINCT b.owner_id, 'enterprise', '기존 계정 (2026-11-30 자동 지정, 요금제 확인 필요)'
FROM public.buildings b JOIN auth.users u ON u.id = b.owner_id
ON CONFLICT (owner_id) DO NOTHING;

REVOKE ALL ON FUNCTION public.account_plan(uuid), public.enforce_plan_building_limit(), public.enforce_plan_unit_limit(),
  public.plan_label(text), public.owner_plan_usage(), public.site_admin_set_plan(uuid, text, date, integer, integer, integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_plan_usage(), public.site_admin_set_plan(uuid, text, date, integer, integer, integer, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.account_plan(uuid), public.plan_label(text) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
