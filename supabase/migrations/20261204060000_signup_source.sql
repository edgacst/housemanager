-- 가입 유입 경로: 가입할 때 회원 정보(raw_user_meta_data)에 남긴 signup_source를 운영자 화면에 보여 준다.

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
        NULLIF(u.raw_user_meta_data ->> 'signup_source', '') AS signup_source,
        NULLIF(u.raw_user_meta_data ->> 'signup_campaign', '') AS signup_campaign,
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

-- 기간별 유입 경로 집계 (세입자·팀원 제외, 가입한 대표 회원만)
CREATE OR REPLACE FUNCTION public.site_admin_signup_sources(p_days integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  since timestamptz := CASE WHEN COALESCE(p_days, 0) > 0 THEN now() - make_interval(days => least(p_days, 3650)) END;
BEGIN
  IF NOT public.is_site_admin() THEN
    RAISE EXCEPTION 'Site administrator access required' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('source', source, 'count', n) ORDER BY n DESC, source)
    FROM (
      SELECT COALESCE(NULLIF(u.raw_user_meta_data ->> 'signup_source', ''), 'unknown') AS source, count(*) AS n
      FROM auth.users u
      WHERE u.deleted_at IS NULL
        AND COALESCE(u.raw_app_meta_data ->> 'managed_tenant', 'false') <> 'true'
        AND COALESCE(u.raw_user_meta_data ->> 'portal_role', 'landlord') <> 'tenant'
        AND NOT EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.member_id = u.id)
        AND (since IS NULL OR u.created_at >= since)
      GROUP BY 1
    ) t
  ), '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.site_admin_signup_sources(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_signup_sources(integer) TO authenticated;
