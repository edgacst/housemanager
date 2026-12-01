BEGIN;

-- Storage per plan (2026-12-01): files kept in the database (contract files,
-- repair photos, expense receipts) count toward the company's storage.
-- Starter 1GB, Pro 10GB, Enterprise as agreed (empty = unlimited), operators unlimited.
-- Existing files are never removed; only new uploads over the limit are refused.

ALTER TABLE public.account_subscriptions ADD COLUMN max_storage_gb integer CHECK (max_storage_gb > 0);

CREATE FUNCTION public.storage_used_bytes(p_owner uuid)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT sum(f.byte_size) FROM public.contract_files f JOIN public.contracts c ON c.id = f.contract_id WHERE c.owner_id = p_owner), 0)
    + COALESCE((SELECT sum(p.byte_size) FROM public.repair_photos p JOIN public.tenant_repairs r ON r.id = p.repair_id JOIN public.contracts c ON c.id = r.contract_id WHERE c.owner_id = p_owner), 0)
    + COALESCE((SELECT sum(e.byte_size) FROM public.expense_files e JOIN public.expenses x ON x.id = e.expense_id WHERE x.owner_id = p_owner), 0);
$$;
REVOKE ALL ON FUNCTION public.storage_used_bytes(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.enforce_storage_quota()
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
  ELSE
    SELECT x.owner_id INTO v_owner FROM public.expenses x WHERE x.id = NEW.expense_id;
  END IF;
  IF v_owner IS NULL THEN RETURN NEW; END IF;
  v_limit := (public.account_plan(v_owner) -> 'limits' ->> 'storage_gb')::bigint;
  IF v_limit IS NULL THEN RETURN NEW; END IF;
  -- 같은 회사의 업로드가 동시에 한도를 넘지 않게 차례로 확인한다.
  PERFORM pg_advisory_xact_lock(hashtext('storage:' || v_owner::text));
  v_used := public.storage_used_bytes(v_owner) - CASE WHEN TG_OP = 'UPDATE' THEN OLD.byte_size ELSE 0 END;
  IF v_used + NEW.byte_size > v_limit * 1073741824 THEN
    RAISE EXCEPTION '저장 공간(%GB)을 모두 사용했습니다. 사용하지 않는 파일을 지우거나 더 큰 요금제를 이용해 주세요.', v_limit USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_storage_quota() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER contract_files_storage_quota BEFORE INSERT OR UPDATE OF byte_size ON public.contract_files
  FOR EACH ROW EXECUTE FUNCTION public.enforce_storage_quota();
CREATE TRIGGER repair_photos_storage_quota BEFORE INSERT OR UPDATE OF byte_size ON public.repair_photos
  FOR EACH ROW EXECUTE FUNCTION public.enforce_storage_quota();
CREATE TRIGGER expense_files_storage_quota BEFORE INSERT OR UPDATE OF byte_size ON public.expense_files
  FOR EACH ROW EXECUTE FUNCTION public.enforce_storage_quota();

-- account_plan
CREATE OR REPLACE FUNCTION public.account_plan(p_owner uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH saved AS (
    SELECT s.* FROM public.account_subscriptions s WHERE s.owner_id = p_owner
  ), state AS (
    SELECT COALESCE((SELECT plan FROM saved), 'starter') AS plan,
      CASE WHEN EXISTS (SELECT 1 FROM saved) THEN (SELECT ends_at FROM saved) ELSE public.account_trial_end(p_owner) END AS ends_at,
      COALESCE((SELECT trial FROM saved), true) AS trial,
      EXISTS (SELECT 1 FROM public.site_admins a WHERE a.user_id = p_owner) AS operator
  )
  SELECT CASE WHEN st.operator THEN jsonb_build_object(
      'plan', 'enterprise', 'saved_plan', st.plan, 'trial', false, 'ends_at', NULL, 'expired', false, 'operator', true,
      'limits', jsonb_build_object('buildings', NULL, 'units', NULL, 'members', NULL, 'storage_gb', NULL))
  ELSE jsonb_build_object(
    'plan', st.plan, 'saved_plan', st.plan, 'trial', st.trial, 'ends_at', st.ends_at, 'operator', false,
    'expired', COALESCE(st.ends_at < (now() AT TIME ZONE 'Asia/Seoul')::date, false),
    'limits', CASE st.plan
      WHEN 'starter' THEN jsonb_build_object('buildings', 10, 'units', 100, 'members', 5, 'storage_gb', 1)
      WHEN 'pro' THEN jsonb_build_object('buildings', 20, 'units', 400, 'members', 10, 'storage_gb', 10)
      ELSE jsonb_build_object('buildings', (SELECT max_buildings FROM saved), 'units', (SELECT max_units FROM saved),
        'members', (SELECT max_members FROM saved), 'storage_gb', (SELECT max_storage_gb FROM saved))
    END
  ) END FROM state st;
$function$;

-- owner_plan_usage
CREATE OR REPLACE FUNCTION public.owner_plan_usage()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  owner uuid := public.acting_owner();
BEGIN
  IF owner IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN public.account_plan(owner) || jsonb_build_object(
    'pro_features', public.plan_has_pro_features(owner),
    'usage', jsonb_build_object(
      'buildings', (SELECT count(*) FROM public.buildings WHERE owner_id = owner),
      'units', (SELECT count(*) FROM public.units u JOIN public.buildings b ON b.id = u.building_id WHERE b.owner_id = owner),
      'members', public.team_member_count(owner),
      'storage_bytes', public.storage_used_bytes(owner)
    ),
    'request', (SELECT jsonb_build_object('plan', r.plan, 'created_at', r.created_at)
      FROM public.subscription_requests r WHERE r.owner_id = owner AND r.status = 'requested')
  );
END;
$function$;

-- site_admin_members
CREATE OR REPLACE FUNCTION public.site_admin_members(p_search text DEFAULT ''::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
          WHEN EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.member_id = u.id) THEN 'staff'
          WHEN u.raw_user_meta_data ->> 'account_type' = 'business' THEN 'business'
          WHEN u.raw_user_meta_data ->> 'account_type' = 'personal' THEN 'personal'
          WHEN u.raw_user_meta_data ->> 'portal_role' = 'tenant' THEN 'tenant'
          ELSE 'personal'
        END AS member_type,
        a.user_id IS NOT NULL AND COALESCE(u.raw_app_meta_data ->> 'managed_tenant', 'false') <> 'true' AS is_site_admin,
        public.account_plan(u.id) AS plan,
        (SELECT row_to_json(s) FROM (SELECT sub.max_buildings, sub.max_units, sub.max_members, sub.max_storage_gb, sub.note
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
$function$;

DROP FUNCTION public.site_admin_set_plan(uuid, text, date, integer, integer, integer, text, boolean);
-- site_admin_set_plan
CREATE OR REPLACE FUNCTION public.site_admin_set_plan(p_owner uuid, p_plan text, p_ends_at date, p_max_buildings integer, p_max_units integer, p_max_members integer, p_note text, p_trial boolean DEFAULT false, p_max_storage_gb integer DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT public.is_site_admin() THEN RAISE EXCEPTION '운영 관리자 권한이 필요합니다.' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_owner AND deleted_at IS NULL) THEN
    RAISE EXCEPTION '회원을 찾을 수 없습니다.' USING ERRCODE = 'P0001';
  END IF;
  IF p_plan NOT IN ('starter', 'pro', 'enterprise') THEN RAISE EXCEPTION '요금제를 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  IF COALESCE(p_trial, false) AND (p_plan <> 'starter' OR p_ends_at IS NULL) THEN
    RAISE EXCEPTION '무료 체험은 스타터 요금제와 종료일을 함께 지정해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.account_subscriptions AS s (owner_id, plan, ends_at, trial, max_buildings, max_units, max_members, max_storage_gb, note, updated_at, updated_by)
  VALUES (p_owner, p_plan, p_ends_at, COALESCE(p_trial, false),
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
$function$;
REVOKE ALL ON FUNCTION public.site_admin_set_plan(uuid, text, date, integer, integer, integer, text, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_set_plan(uuid, text, date, integer, integer, integer, text, boolean, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
