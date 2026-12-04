BEGIN;

-- 1) Site admins can delete a member account. Everything the account owns (buildings, units, contracts,
--    payments, files, settings) goes with it through ON DELETE CASCADE, and so do the login accounts the
--    owner made for tenants of those contracts. Another site admin or yourself cannot be deleted here.
CREATE TABLE public.site_admin_member_deletions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  deleted_user_id uuid NOT NULL,
  member_type text NOT NULL,
  buildings integer NOT NULL DEFAULT 0,
  units integer NOT NULL DEFAULT 0,
  contracts integer NOT NULL DEFAULT 0,
  tenant_accounts integer NOT NULL DEFAULT 0,
  deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.site_admin_member_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_admin_member_deletions FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.site_admin_delete_member(p_user_id uuid, p_confirm text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  target auth.users;
  login text;
  kind text;
  n_buildings integer;
  n_units integer;
  n_contracts integer;
  tenant_ids uuid[];
BEGIN
  IF actor IS NULL OR NOT public.is_site_admin() THEN
    RAISE EXCEPTION 'Site administrator access required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO target FROM auth.users WHERE id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION '이미 삭제된 회원입니다.' USING ERRCODE = 'P0002'; END IF;
  IF target.id = actor THEN RAISE EXCEPTION '내 계정은 여기서 삭제할 수 없습니다.' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM public.site_admins WHERE user_id = target.id) THEN
    RAISE EXCEPTION '운영 관리자 계정은 삭제할 수 없습니다. 먼저 운영 관리자에서 빼 주세요.' USING ERRCODE = '22023';
  END IF;

  login := CASE WHEN target.raw_app_meta_data ->> 'managed_tenant' = 'true'
    THEN target.raw_app_meta_data ->> 'managed_username' ELSE target.email END;
  IF btrim(lower(COALESCE(p_confirm, ''))) <> lower(COALESCE(login, '')) OR COALESCE(login, '') = '' THEN
    RAISE EXCEPTION '확인용 이메일(아이디)이 일치하지 않습니다.' USING ERRCODE = '22023';
  END IF;

  kind := CASE
    WHEN target.raw_app_meta_data ->> 'managed_tenant' = 'true' THEN 'tenant'
    WHEN EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.member_id = target.id) THEN 'staff'
    WHEN target.raw_user_meta_data ->> 'account_type' = 'business' THEN 'business'
    ELSE 'personal' END;
  SELECT count(*) INTO n_buildings FROM public.buildings WHERE owner_id = target.id;
  SELECT count(*) INTO n_units FROM public.units WHERE owner_id = target.id;
  SELECT count(*) INTO n_contracts FROM public.contracts WHERE owner_id = target.id;
  SELECT COALESCE(array_agg(DISTINCT m.tenant_id), '{}') INTO tenant_ids
  FROM public.managed_tenant_accounts m JOIN public.contracts c ON c.id = m.contract_id
  WHERE c.owner_id = target.id AND m.tenant_id <> target.id;

  INSERT INTO public.site_admin_member_deletions (deleted_user_id, member_type, buildings, units, contracts, tenant_accounts, deleted_by)
  VALUES (target.id, kind, n_buildings, n_units, n_contracts, cardinality(tenant_ids), actor);

  DELETE FROM auth.users WHERE id = target.id;
  DELETE FROM auth.users u WHERE u.id = ANY (tenant_ids) AND u.raw_app_meta_data ->> 'managed_tenant' = 'true';

  RETURN jsonb_build_object('buildings', n_buildings, 'units', n_units, 'contracts', n_contracts, 'tenant_accounts', cardinality(tenant_ids));
END;
$$;
REVOKE ALL ON FUNCTION public.site_admin_delete_member(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_delete_member(uuid, text) TO authenticated;

-- 2) Board posts count how many times they were read (the author's own views do not count).
ALTER TABLE public.board_posts ADD COLUMN view_count integer NOT NULL DEFAULT 0;

CREATE FUNCTION public.board_mark_viewed(p_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.board_posts SET view_count = view_count + 1
  WHERE id = p_id AND NOT hidden AND (author_id IS NULL OR author_id IS DISTINCT FROM auth.uid());
$$;
REVOKE ALL ON FUNCTION public.board_mark_viewed(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.board_mark_viewed(uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.board_list(p_page integer DEFAULT 1, p_category text DEFAULT NULL, p_mine boolean DEFAULT false, p_waiting boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  admin boolean := actor IS NOT NULL AND public.is_site_admin();
  page_no integer := LEAST(GREATEST(COALESCE(p_page, 1), 1), 100000);
  total integer;
  result jsonb;
BEGIN
  SELECT count(*) INTO total FROM public.board_posts p
  WHERE (admin OR NOT p.hidden) AND (p_category IS NULL OR p.category = p_category)
    AND (NOT p_mine OR (actor IS NOT NULL AND p.author_id = actor)) AND (NOT p_waiting OR p.status = 'waiting');

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', p.id, 'category', p.category,
    'title', CASE WHEN p.secret AND NOT (admin OR (actor IS NOT NULL AND p.author_id = actor)) THEN NULL ELSE p.title END,
    'author_label', p.author_label, 'secret', p.secret, 'status', p.status, 'hidden', p.hidden,
    'reply_count', p.reply_count, 'view_count', p.view_count, 'created_at', p.created_at, 'mine', actor IS NOT NULL AND p.author_id = actor
  ) ORDER BY p.created_at DESC, p.id DESC), '[]'::jsonb) INTO result
  FROM (
    SELECT * FROM public.board_posts p
    WHERE (admin OR NOT p.hidden) AND (p_category IS NULL OR p.category = p_category)
      AND (NOT p_mine OR (actor IS NOT NULL AND p.author_id = actor)) AND (NOT p_waiting OR p.status = 'waiting')
    ORDER BY p.created_at DESC, p.id DESC OFFSET (page_no - 1) * 15 LIMIT 15
  ) p;

  RETURN jsonb_build_object('total', total, 'page_size', 15, 'rows', result, 'admin', admin, 'signed_in', actor IS NOT NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.board_post(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  admin boolean := actor IS NOT NULL AND public.is_site_admin();
  p public.board_posts;
  mine boolean;
BEGIN
  SELECT * INTO p FROM public.board_posts WHERE id = p_id;
  IF NOT FOUND OR (p.hidden AND NOT admin) THEN RETURN NULL; END IF;
  mine := actor IS NOT NULL AND p.author_id = actor;
  IF p.secret AND NOT (admin OR mine) THEN
    RETURN jsonb_build_object('id', p.id, 'locked', true, 'category', p.category, 'author_label', p.author_label,
      'secret', true, 'status', p.status, 'created_at', p.created_at, 'view_count', p.view_count);
  END IF;
  RETURN jsonb_build_object(
    'id', p.id, 'locked', false, 'category', p.category, 'title', p.title, 'body', p.body, 'author_label', p.author_label,
    'secret', p.secret, 'status', p.status, 'hidden', p.hidden, 'created_at', p.created_at, 'updated_at', p.updated_at, 'view_count', p.view_count,
    'mine', mine, 'admin', admin, 'can_reply', mine OR admin,
    'can_edit', mine AND NOT EXISTS (SELECT 1 FROM public.board_replies r WHERE r.post_id = p.id AND r.from_admin),
    'replies', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'from_admin', r.from_admin, 'body', r.body, 'created_at', r.created_at,
      'author_label', CASE WHEN r.from_admin THEN '하우스매니저 운영자' ELSE p.author_label END,
      'mine', actor IS NOT NULL AND r.author_id = actor
    ) ORDER BY r.created_at, r.id) FROM public.board_replies r WHERE r.post_id = p.id), '[]'::jsonb));
END;
$$;

COMMIT;
