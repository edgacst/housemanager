BEGIN;

CREATE FUNCTION public.site_admin_members(p_search text DEFAULT '', p_offset integer DEFAULT 0, p_limit integer DEFAULT 20)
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
        a.user_id IS NOT NULL AND COALESCE(u.raw_app_meta_data ->> 'managed_tenant', 'false') <> 'true' AS is_site_admin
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

REVOKE ALL ON FUNCTION public.site_admin_members(text, integer, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.site_admin_members(text, integer, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
