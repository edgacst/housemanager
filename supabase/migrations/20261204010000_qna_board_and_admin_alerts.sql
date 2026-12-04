BEGIN;

-- Public Q&A board and operator push alerts (2026-12-04).
-- 1. Push notices can carry a short detail line (no contact details) shown as the notification text.
-- 2. Site admins get alerts for sign-ups, board posts, plan inquiries and a 9 a.m. daily summary,
--    with per-kind muting and quiet hours (notices still land in the bell; only the push is held back).
-- 3. Q&A board: anyone reads, signed-in accounts write. Author names are masked, secret posts are
--    visible only to their author and site admins, and posting is rate limited.

/* ───────── 1. Push detail line and new kinds ───────── */
ALTER TABLE public.device_push_deliveries ADD COLUMN detail text CHECK (detail IS NULL OR char_length(detail) <= 120);
ALTER TABLE public.device_push_inbox ADD COLUMN detail text CHECK (detail IS NULL OR char_length(detail) <= 120);

ALTER TABLE public.device_push_deliveries DROP CONSTRAINT device_push_deliveries_kind_check;
ALTER TABLE public.device_push_deliveries ADD CONSTRAINT device_push_deliveries_kind_check
  CHECK (kind = ANY (ARRAY['invoice', 'payment', 'repair_submitted', 'repair_updated', 'staff_assigned', 'test', 'arrears', 'notice',
    'tenant_message', 'owner_message', 'admin_signup', 'admin_board', 'admin_inquiry', 'admin_daily', 'board_answer']));
ALTER TABLE public.device_push_inbox DROP CONSTRAINT device_push_inbox_kind_check;
ALTER TABLE public.device_push_inbox ADD CONSTRAINT device_push_inbox_kind_check
  CHECK (kind = ANY (ARRAY['invoice', 'payment', 'repair_submitted', 'repair_updated', 'staff_assigned', 'test', 'arrears', 'notice',
    'tenant_message', 'owner_message', 'admin_signup', 'admin_board', 'admin_inquiry', 'admin_daily', 'board_answer']));

DROP FUNCTION public.claim_device_push_with_badge(uuid);
DROP FUNCTION public.claim_device_push(uuid);

CREATE FUNCTION public.claim_device_push(p_lease uuid)
RETURNS TABLE (id uuid, kind text, endpoint text, p256dh text, auth_key text, detail text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.device_push_deliveries d
  WHERE d.available_at <= now() AND (d.created_at < now() - interval '1 day' OR d.attempts >= 5);

  RETURN QUERY WITH ready AS (
    SELECT d.id FROM public.device_push_deliveries d
    WHERE d.available_at <= now() AND d.attempts < 5
    ORDER BY d.available_at, d.id LIMIT 20 FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.device_push_deliveries d SET lease = p_lease, available_at = now() + interval '2 minutes', attempts = attempts + 1
    FROM ready WHERE d.id = ready.id RETURNING d.id, d.kind, d.subscription_id, d.detail
  )
  SELECT c.id, c.kind, s.endpoint, s.p256dh, s.auth_key, c.detail FROM claimed c
  JOIN public.device_push_subscriptions s ON s.id = c.subscription_id;
END;
$$;

CREATE FUNCTION public.claim_device_push_with_badge(p_lease uuid)
RETURNS TABLE (id uuid, kind text, endpoint text, p256dh text, auth_key text, detail text, account_id uuid, badge_count integer, badge_revision bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT d.id, d.kind, d.endpoint, d.p256dh, d.auth_key, d.detail, s.user_id, COALESCE(b.unread, 0), COALESCE(b.revision, 0)
  FROM public.claim_device_push(p_lease) d
  JOIN public.device_push_subscriptions s ON s.endpoint = d.endpoint
  LEFT JOIN public.device_push_badges b ON b.user_id = s.user_id;
$$;
REVOKE ALL ON FUNCTION public.claim_device_push(uuid), public.claim_device_push_with_badge(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_device_push(uuid), public.claim_device_push_with_badge(uuid) TO service_role;

/** A notice with a detail line; p_deliver = false keeps it in the bell without a push (quiet hours). */
CREATE FUNCTION public.push_with_detail(p_recipient uuid, p_kind text, p_detail text, p_deliver boolean)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM auth.users WHERE id = p_recipient FOR KEY SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO public.device_push_badges AS b (user_id, unread, revision) VALUES (p_recipient, 1, 1)
  ON CONFLICT (user_id) DO UPDATE SET unread = b.unread + 1, revision = b.revision + 1;
  INSERT INTO public.device_push_inbox (user_id, kind, detail) VALUES (p_recipient, p_kind, left(p_detail, 120));
  IF p_deliver THEN
    INSERT INTO public.device_push_deliveries (subscription_id, kind, detail)
    SELECT s.id, p_kind, left(p_detail, 120) FROM public.device_push_subscriptions s WHERE s.user_id = p_recipient
    ORDER BY s.id FOR KEY SHARE OF s;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.push_with_detail(uuid, text, text, boolean) FROM PUBLIC, anon, authenticated, service_role;

/* ───────── 2. Operator alerts ───────── */
CREATE TABLE public.site_admin_alerts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  muted text[] NOT NULL DEFAULT '{}' CHECK (muted <@ ARRAY['admin_signup', 'admin_board', 'admin_inquiry', 'admin_daily']),
  quiet_start smallint CHECK (quiet_start BETWEEN 0 AND 23),
  quiet_end smallint CHECK (quiet_end BETWEEN 0 AND 23),
  CHECK ((quiet_start IS NULL) = (quiet_end IS NULL))
);
ALTER TABLE public.site_admin_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_admin_alerts FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.notify_site_admins(p_kind text, p_detail text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r record;
  h integer := extract(hour FROM now() AT TIME ZONE 'Asia/Seoul');
  qs integer;
  qe integer;
  quiet boolean;
BEGIN
  FOR r IN
    SELECT a.user_id, s.user_id IS NOT NULL AS has_row, s.muted, s.quiet_start, s.quiet_end
    FROM public.site_admins a JOIN auth.users u ON u.id = a.user_id AND u.deleted_at IS NULL
    LEFT JOIN public.site_admin_alerts s ON s.user_id = a.user_id
  LOOP
    IF r.has_row AND p_kind = ANY (r.muted) THEN CONTINUE; END IF;
    -- Without saved settings, quiet hours default to 22:00-08:00.
    qs := CASE WHEN r.has_row THEN r.quiet_start ELSE 22 END;
    qe := CASE WHEN r.has_row THEN r.quiet_end ELSE 8 END;
    quiet := qs IS NOT NULL AND qs <> qe AND CASE WHEN qs < qe THEN h >= qs AND h < qe ELSE h >= qs OR h < qe END;
    PERFORM public.push_with_detail(r.user_id, p_kind, p_detail, NOT quiet);
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_site_admins(text, text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.site_admin_alert_settings()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.site_admin_alerts;
BEGIN
  IF NOT public.is_site_admin() THEN RAISE EXCEPTION '운영 관리자만 볼 수 있습니다.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM public.site_admin_alerts WHERE user_id = auth.uid();
  IF NOT FOUND THEN RETURN jsonb_build_object('muted', '[]'::jsonb, 'quiet_start', 22, 'quiet_end', 8); END IF;
  RETURN jsonb_build_object('muted', to_jsonb(s.muted), 'quiet_start', s.quiet_start, 'quiet_end', s.quiet_end);
END;
$$;

CREATE FUNCTION public.site_admin_save_alert_settings(p_muted text[], p_quiet_start integer, p_quiet_end integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin() THEN RAISE EXCEPTION '운영 관리자만 바꿀 수 있습니다.' USING ERRCODE = '42501'; END IF;
  IF (p_quiet_start IS NULL) <> (p_quiet_end IS NULL) THEN RAISE EXCEPTION '방해 금지 시작과 끝 시각을 함께 정해 주세요.' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.site_admin_alerts (user_id, muted, quiet_start, quiet_end)
  VALUES (auth.uid(), COALESCE(p_muted, '{}'), p_quiet_start, p_quiet_end)
  ON CONFLICT (user_id) DO UPDATE SET muted = EXCLUDED.muted, quiet_start = EXCLUDED.quiet_start, quiet_end = EXCLUDED.quiet_end;
END;
$$;
REVOKE ALL ON FUNCTION public.site_admin_alert_settings(), public.site_admin_save_alert_settings(text[], integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_alert_settings(), public.site_admin_save_alert_settings(text[], integer, integer) TO authenticated;

-- New member (landlord accounts only; tenant logins made by landlords are skipped). Never blocks the sign-up.
CREATE FUNCTION public.alert_admins_on_signup()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE today_count integer; total integer;
BEGIN
  IF COALESCE(NEW.raw_app_meta_data ->> 'managed_tenant', 'false') = 'true'
     OR current_setting('housemanager.silent_import', true) = 'on' THEN RETURN NEW; END IF;
  BEGIN
    SELECT count(*) FILTER (WHERE (created_at AT TIME ZONE 'Asia/Seoul')::date = (now() AT TIME ZONE 'Asia/Seoul')::date), count(*)
      INTO today_count, total
    FROM auth.users WHERE deleted_at IS NULL AND COALESCE(raw_app_meta_data ->> 'managed_tenant', 'false') <> 'true';
    PERFORM public.notify_site_admins('admin_signup', format('새 회원 가입 · 오늘 %s번째 (전체 %s명)', today_count, total));
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.alert_admins_on_signup() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER alert_admins_on_signup AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.alert_admins_on_signup();

CREATE FUNCTION public.alert_admins_on_plan_inquiry()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  BEGIN
    PERFORM public.notify_site_admins('admin_inquiry', format('요금제 문의 접수 · %s',
      CASE NEW.plan WHEN 'starter' THEN '스타터' WHEN 'pro' THEN '프로' WHEN 'enterprise' THEN '엔터프라이즈' ELSE NEW.plan END));
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.alert_admins_on_plan_inquiry() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER alert_admins_on_plan_inquiry AFTER INSERT ON public.site_plan_inquiries
  FOR EACH ROW EXECUTE FUNCTION public.alert_admins_on_plan_inquiry();

/* ───────── 3. Q&A board ───────── */
CREATE TABLE public.board_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  author_label text NOT NULL CHECK (char_length(author_label) <= 40),
  category text NOT NULL CHECK (category IN ('usage', 'bug', 'billing', 'idea', 'etc')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 5000),
  secret boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'answered')),
  hidden boolean NOT NULL DEFAULT false,
  reply_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX board_posts_recent_idx ON public.board_posts (created_at DESC, id DESC);
CREATE INDEX board_posts_author_idx ON public.board_posts (author_id, created_at DESC);

CREATE TABLE public.board_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.board_posts(id) ON DELETE CASCADE,
  author_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  from_admin boolean NOT NULL,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 3000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX board_replies_post_idx ON public.board_replies (post_id, created_at);
CREATE INDEX board_replies_author_idx ON public.board_replies (author_id, created_at DESC);

ALTER TABLE public.board_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.board_replies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.board_posts, public.board_replies FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.board_category_label(p_category text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_category WHEN 'usage' THEN '이용 방법' WHEN 'bug' THEN '오류 신고' WHEN 'billing' THEN '요금·결제'
    WHEN 'idea' THEN '기능 제안' ELSE '기타' END;
$$;

/** 게시판에 보일 작성자 이름: 회사명·이름·이메일 아이디의 첫 글자만 남긴다 (예: 김**). */
CREATE FUNCTION public.board_author_label(p_user uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH u AS (
    SELECT btrim(regexp_replace(COALESCE(
      NULLIF(btrim(raw_user_meta_data ->> 'company_name'), ''), NULLIF(btrim(raw_user_meta_data ->> 'full_name'), ''),
      NULLIF(btrim(raw_user_meta_data ->> 'display_name'), ''), NULLIF(btrim(raw_user_meta_data ->> 'name'), ''),
      NULLIF(split_part(email, '@', 1), ''), '회원'), '^[\(（][^\)）]*[\)）]', '')) AS n
    FROM auth.users WHERE id = p_user
  )
  SELECT CASE WHEN n = '' THEN '회원**' WHEN char_length(n) = 1 THEN n || '*'
    ELSE left(n, 1) || repeat('*', LEAST(char_length(n) - 1, 3)) END FROM u;
$$;
REVOKE ALL ON FUNCTION public.board_author_label(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.board_list(p_page integer DEFAULT 1, p_category text DEFAULT NULL, p_mine boolean DEFAULT false, p_waiting boolean DEFAULT false)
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
    'reply_count', p.reply_count, 'created_at', p.created_at, 'mine', actor IS NOT NULL AND p.author_id = actor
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

CREATE FUNCTION public.board_post(p_id uuid)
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
      'secret', true, 'status', p.status, 'created_at', p.created_at);
  END IF;
  RETURN jsonb_build_object(
    'id', p.id, 'locked', false, 'category', p.category, 'title', p.title, 'body', p.body, 'author_label', p.author_label,
    'secret', p.secret, 'status', p.status, 'hidden', p.hidden, 'created_at', p.created_at, 'updated_at', p.updated_at,
    'mine', mine, 'admin', admin, 'can_reply', mine OR admin,
    'can_edit', mine AND NOT EXISTS (SELECT 1 FROM public.board_replies r WHERE r.post_id = p.id AND r.from_admin),
    'replies', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'from_admin', r.from_admin, 'body', r.body, 'created_at', r.created_at,
      'author_label', CASE WHEN r.from_admin THEN '하우스매니저 운영자' ELSE p.author_label END,
      'mine', actor IS NOT NULL AND r.author_id = actor
    ) ORDER BY r.created_at, r.id) FROM public.board_replies r WHERE r.post_id = p.id), '[]'::jsonb));
END;
$$;

CREATE FUNCTION public.board_create(p_category text, p_title text, p_body text, p_secret boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  admin boolean;
  new_id uuid;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '로그인한 회원만 글을 쓸 수 있습니다.' USING ERRCODE = '42501'; END IF;
  IF (SELECT COALESCE(raw_app_meta_data ->> 'managed_tenant', 'false') = 'true' FROM auth.users WHERE id = actor) THEN
    RAISE EXCEPTION '세입자 계정은 게시판에 글을 쓸 수 없습니다. 집 관련 문의는 세입자 포털에서 임대인에게 보내 주세요.' USING ERRCODE = '42501';
  END IF;
  admin := public.is_site_admin();
  IF NOT admin AND (SELECT count(*) FROM public.board_posts WHERE author_id = actor AND created_at > now() - interval '1 day') >= 5 THEN
    RAISE EXCEPTION '글은 하루에 5개까지 쓸 수 있습니다. 내일 다시 시도해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.board_posts (author_id, author_label, category, title, body, secret)
  VALUES (actor, CASE WHEN admin THEN '하우스매니저 운영자' ELSE public.board_author_label(actor) END,
    p_category, btrim(p_title), btrim(p_body), COALESCE(p_secret, false))
  RETURNING id INTO new_id;
  IF NOT admin THEN
    PERFORM public.notify_site_admins('admin_board', CASE WHEN COALESCE(p_secret, false)
      THEN format('새 비밀 문의 · %s', public.board_category_label(p_category))
      ELSE format('새 문의 · [%s] %s', public.board_category_label(p_category), left(btrim(p_title), 40)) END);
  END IF;
  RETURN new_id;
END;
$$;

CREATE FUNCTION public.board_reply(p_post uuid, p_body text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  admin boolean;
  p public.board_posts;
  subject text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '로그인한 회원만 답글을 쓸 수 있습니다.' USING ERRCODE = '42501'; END IF;
  admin := public.is_site_admin();
  SELECT * INTO p FROM public.board_posts WHERE id = p_post FOR UPDATE;
  IF NOT FOUND OR (p.hidden AND NOT admin) THEN RAISE EXCEPTION '글을 찾을 수 없습니다.' USING ERRCODE = 'P0002'; END IF;
  IF NOT admin AND p.author_id IS DISTINCT FROM actor THEN
    RAISE EXCEPTION '글쓴이와 운영자만 답글을 쓸 수 있습니다.' USING ERRCODE = '42501';
  END IF;
  IF NOT admin AND (SELECT count(*) FROM public.board_replies WHERE author_id = actor AND created_at > now() - interval '1 day') >= 30 THEN
    RAISE EXCEPTION '답글은 하루에 30개까지 쓸 수 있습니다.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.board_replies (post_id, author_id, from_admin, body) VALUES (p.id, actor, admin, btrim(p_body));
  UPDATE public.board_posts SET reply_count = reply_count + 1, updated_at = now(),
    status = CASE WHEN admin THEN 'answered' ELSE 'waiting' END WHERE id = p.id;

  subject := CASE WHEN p.secret THEN '비밀글' ELSE left(p.title, 40) END;
  IF admin AND p.author_id IS NOT NULL AND p.author_id <> actor THEN
    PERFORM public.push_with_detail(p.author_id, 'board_answer', format('문의에 답변이 달렸습니다 · %s', subject), true);
  ELSIF NOT admin THEN
    PERFORM public.notify_site_admins('admin_board', format('추가 문의 · %s', subject));
  END IF;
END;
$$;

CREATE FUNCTION public.board_update(p_id uuid, p_category text, p_title text, p_body text, p_secret boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.board_posts WHERE id = p_id AND author_id = auth.uid()) THEN
    RAISE EXCEPTION '내가 쓴 글만 고칠 수 있습니다.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.board_replies WHERE post_id = p_id AND from_admin) THEN
    RAISE EXCEPTION '운영자 답변이 달린 글은 고칠 수 없습니다. 답글로 추가해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.board_posts SET category = p_category, title = btrim(p_title), body = btrim(p_body),
    secret = COALESCE(p_secret, false), updated_at = now() WHERE id = p_id;
END;
$$;

CREATE FUNCTION public.board_delete(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.board_posts WHERE id = p_id AND (author_id = auth.uid() OR public.is_site_admin());
  IF NOT FOUND THEN RAISE EXCEPTION '내가 쓴 글만 지울 수 있습니다.' USING ERRCODE = '42501'; END IF;
END;
$$;

CREATE FUNCTION public.board_set_hidden(p_id uuid, p_hidden boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin() THEN RAISE EXCEPTION '운영 관리자만 숨길 수 있습니다.' USING ERRCODE = '42501'; END IF;
  UPDATE public.board_posts SET hidden = COALESCE(p_hidden, true) WHERE id = p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.board_category_label(text), public.board_list(integer, text, boolean, boolean), public.board_post(uuid),
  public.board_create(text, text, text, boolean), public.board_reply(uuid, text), public.board_update(uuid, text, text, text, boolean),
  public.board_delete(uuid), public.board_set_hidden(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.board_list(integer, text, boolean, boolean), public.board_post(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.board_create(text, text, text, boolean), public.board_reply(uuid, text),
  public.board_update(uuid, text, text, text, boolean), public.board_delete(uuid), public.board_set_hidden(uuid, boolean) TO authenticated;

/* ───────── 4. Daily summary (the server calls this every minute; it sends once a day after 9 a.m.) ───────── */
CREATE TABLE public.site_admin_digests (
  day date PRIMARY KEY,
  sent_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.site_admin_digests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_admin_digests FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.site_admin_daily_digest()
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  local_now timestamp := now() AT TIME ZONE 'Asia/Seoul';
  today date := local_now::date;
  y_start timestamptz := ((today - 1)::timestamp) AT TIME ZONE 'Asia/Seoul';
  y_end timestamptz := (today::timestamp) AT TIME ZONE 'Asia/Seoul';
  signups integer; posts integer; inquiries integer; active integer; waiting integer;
BEGIN
  IF extract(hour FROM local_now) < 9 THEN RETURN false; END IF;
  INSERT INTO public.site_admin_digests (day) VALUES (today) ON CONFLICT (day) DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;

  SELECT count(*) FILTER (WHERE created_at >= y_start AND created_at < y_end),
         count(*) FILTER (WHERE last_sign_in_at >= y_start AND last_sign_in_at < y_end)
    INTO signups, active
  FROM auth.users WHERE deleted_at IS NULL AND COALESCE(raw_app_meta_data ->> 'managed_tenant', 'false') <> 'true';
  SELECT count(*) INTO posts FROM public.board_posts WHERE created_at >= y_start AND created_at < y_end;
  SELECT count(*) INTO inquiries FROM public.site_plan_inquiries WHERE created_at >= y_start AND created_at < y_end;
  SELECT count(*) INTO waiting FROM public.board_posts WHERE status = 'waiting' AND NOT hidden;

  PERFORM public.notify_site_admins('admin_daily',
    format('어제 요약 · 가입 %s · 로그인 %s · 게시판 %s · 요금제 문의 %s · 답변 대기 %s', signups, active, posts, inquiries, waiting));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.site_admin_daily_digest() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.site_admin_daily_digest() TO service_role;

/* ───────── 5. The bell list shows the detail line too ───────── */
CREATE OR REPLACE FUNCTION public.my_device_notices()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('unread', COALESCE(b.unread, 0), 'revision', COALESCE(b.revision, 0), 'items',
    COALESCE((SELECT jsonb_agg(to_jsonb(n) ORDER BY n.created_at DESC, n.id DESC) FROM (
      SELECT id, kind, detail, created_at, read_at FROM public.device_push_inbox WHERE user_id = auth.uid()
      ORDER BY created_at DESC, id DESC LIMIT 15
    ) n), '[]'::jsonb))
  FROM (SELECT auth.uid() AS user_id) u LEFT JOIN public.device_push_badges b USING (user_id);
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
