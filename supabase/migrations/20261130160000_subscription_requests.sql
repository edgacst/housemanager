BEGIN;

-- "이 플랜 구독하기": a signed-in subscriber asks to subscribe. Until online payment exists, an administrator
-- confirms payment and applies the plan (site_admin_set_plan), then closes the request.
CREATE TABLE public.subscription_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  plan text NOT NULL CHECK (plan IN ('starter', 'pro')),
  contact_name text NOT NULL CHECK (char_length(contact_name) BETWEEN 1 AND 80),
  phone text NOT NULL CHECK (char_length(phone) <= 32 AND regexp_replace(phone, '[[:space:]().-]', '', 'g') ~ '^\+?[0-9]{7,15}$'),
  memo text NOT NULL DEFAULT '' CHECK (char_length(memo) <= 1000),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'done', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  handled_at timestamptz,
  handled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
-- One open request per account; a new request replaces the open one.
CREATE UNIQUE INDEX subscription_requests_open_idx ON public.subscription_requests (owner_id) WHERE status = 'requested';
CREATE INDEX subscription_requests_recent_idx ON public.subscription_requests (created_at DESC);
ALTER TABLE public.subscription_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY subscription_requests_own_read ON public.subscription_requests FOR SELECT TO authenticated USING (owner_id = auth.uid());
REVOKE ALL ON public.subscription_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.subscription_requests TO authenticated;

CREATE FUNCTION public.submit_subscription_request(p_plan text, p_contact_name text, p_phone text, p_memo text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  request uuid;
BEGIN
  IF actor IS NULL OR public.is_managed_tenant() THEN RAISE EXCEPTION '임대인 계정으로 로그인해 주세요.' USING ERRCODE = '42501'; END IF;
  IF p_plan NOT IN ('starter', 'pro') THEN RAISE EXCEPTION '구독할 요금제를 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  IF char_length(btrim(COALESCE(p_contact_name, ''))) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION '담당자 이름 또는 회사명을 입력해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  IF regexp_replace(COALESCE(p_phone, ''), '[[:space:]().-]', '', 'g') !~ '^\+?[0-9]{7,15}$' OR char_length(p_phone) > 32 THEN
    RAISE EXCEPTION '연락받을 전화번호를 확인해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.subscription_requests SET status = 'cancelled', handled_at = now()
  WHERE owner_id = actor AND status = 'requested';
  INSERT INTO public.subscription_requests (owner_id, plan, contact_name, phone, memo)
  VALUES (actor, p_plan, btrim(p_contact_name), btrim(p_phone), left(btrim(COALESCE(p_memo, '')), 1000))
  RETURNING id INTO request;
  RETURN request;
END;
$$;

CREATE FUNCTION public.cancel_subscription_request()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.subscription_requests SET status = 'cancelled', handled_at = now()
  WHERE owner_id = auth.uid() AND status = 'requested';
$$;

-- Administrator list: requests with the account's login, name and current plan.
CREATE FUNCTION public.site_admin_subscription_requests(p_status text DEFAULT 'requested', p_offset integer DEFAULT 0, p_limit integer DEFAULT 20)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin() THEN RAISE EXCEPTION '운영 관리자 권한이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN (
    WITH matching AS (
      SELECT r.*, u.email AS login,
        COALESCE(NULLIF(btrim(u.raw_user_meta_data ->> 'company_name'), ''), NULLIF(btrim(u.raw_user_meta_data ->> 'full_name'), '')) AS account_name,
        public.account_plan(r.owner_id) AS current_plan
      FROM public.subscription_requests r JOIN auth.users u ON u.id = r.owner_id
      WHERE p_status IS NULL OR r.status = p_status
    )
    SELECT jsonb_build_object(
      'total', (SELECT count(*) FROM matching),
      'rows', COALESCE((SELECT jsonb_agg(to_jsonb(page) ORDER BY page.created_at DESC) FROM (
        SELECT * FROM matching ORDER BY created_at DESC
        LIMIT least(greatest(COALESCE(p_limit, 20), 1), 50) OFFSET greatest(COALESCE(p_offset, 0), 0)
      ) page), '[]'::jsonb)
    )
  );
END;
$$;

-- Administrator closes a request: 'done' after applying the plan, or 'cancelled'.
CREATE FUNCTION public.site_admin_close_subscription_request(p_id uuid, p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin() THEN RAISE EXCEPTION '운영 관리자 권한이 필요합니다.' USING ERRCODE = '42501'; END IF;
  IF p_status NOT IN ('done', 'cancelled') THEN RAISE EXCEPTION '처리 상태를 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  UPDATE public.subscription_requests SET status = p_status, handled_at = now(), handled_by = auth.uid()
  WHERE id = p_id AND status = 'requested';
  IF NOT FOUND THEN RAISE EXCEPTION '이미 처리된 신청입니다.' USING ERRCODE = 'P0001'; END IF;
END;
$$;

-- The subscriber's dashboard also shows an open request.
CREATE OR REPLACE FUNCTION public.owner_plan_usage()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN public.account_plan(actor) || jsonb_build_object(
    'usage', jsonb_build_object(
      'buildings', (SELECT count(*) FROM public.buildings WHERE owner_id = actor),
      'units', (SELECT count(*) FROM public.units u JOIN public.buildings b ON b.id = u.building_id WHERE b.owner_id = actor),
      'members', 0
    ),
    'request', (SELECT jsonb_build_object('plan', r.plan, 'created_at', r.created_at)
      FROM public.subscription_requests r WHERE r.owner_id = actor AND r.status = 'requested')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_subscription_request(text, text, text, text), public.cancel_subscription_request(),
  public.site_admin_subscription_requests(text, integer, integer), public.site_admin_close_subscription_request(uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_subscription_request(text, text, text, text), public.cancel_subscription_request(),
  public.site_admin_subscription_requests(text, integer, integer), public.site_admin_close_subscription_request(uuid, text)
  TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
