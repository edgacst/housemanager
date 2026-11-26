CREATE TABLE public.device_push_badges (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  unread integer NOT NULL CHECK (unread >= 0),
  revision bigint NOT NULL
);

CREATE TABLE public.device_push_inbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.device_push_badges(user_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('invoice', 'payment', 'repair_submitted', 'repair_updated', 'staff_assigned', 'test')),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);

CREATE INDEX device_push_inbox_latest_idx ON public.device_push_inbox (user_id, created_at DESC, id DESC);
CREATE INDEX device_push_inbox_unread_idx ON public.device_push_inbox (user_id) WHERE read_at IS NULL;

ALTER TABLE public.device_push_badges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_push_inbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.device_push_badges, public.device_push_inbox FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.record_device_notice(p_recipient uuid, p_kind text)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM auth.users WHERE id = p_recipient FOR KEY SHARE;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO public.device_push_badges AS b (user_id, unread, revision) VALUES (p_recipient, 1, 1)
  ON CONFLICT (user_id) DO UPDATE SET unread = b.unread + 1, revision = b.revision + 1;
  INSERT INTO public.device_push_inbox (user_id, kind) VALUES (p_recipient, p_kind);
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_device_push(p_recipient uuid, p_kind text)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM public.record_device_notice(p_recipient, p_kind);
  INSERT INTO public.device_push_deliveries (subscription_id, kind)
  SELECT s.id, p_kind FROM public.device_push_subscriptions s WHERE s.user_id = p_recipient
  ORDER BY s.id FOR KEY SHARE OF s;
END;
$$;

CREATE OR REPLACE FUNCTION public.test_device_push(p_endpoint text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  target uuid;
  actor uuid := auth.uid();
BEGIN
  -- Lock the account before its subscription, in the same order as event creation.
  PERFORM 1 FROM auth.users WHERE id = actor FOR KEY SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.device_push_badges (user_id, unread, revision) VALUES (actor, 0, 0) ON CONFLICT (user_id) DO NOTHING;
  PERFORM 1 FROM public.device_push_badges WHERE user_id = actor FOR UPDATE;

  UPDATE public.device_push_subscriptions SET last_test_at = now()
  WHERE endpoint = p_endpoint AND user_id = actor
    AND (last_test_at IS NULL OR last_test_at <= now() - interval '1 minute')
  RETURNING id INTO target;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM public.record_device_notice(actor, 'test');
  INSERT INTO public.device_push_deliveries (subscription_id, kind) VALUES (target, 'test');
  RETURN true;
END;
$$;

CREATE FUNCTION public.my_device_notices()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('unread', COALESCE(b.unread, 0), 'revision', COALESCE(b.revision, 0), 'items',
    COALESCE((SELECT jsonb_agg(to_jsonb(n) ORDER BY n.created_at DESC, n.id DESC) FROM (
      SELECT id, kind, created_at, read_at FROM public.device_push_inbox WHERE user_id = auth.uid()
      ORDER BY created_at DESC, id DESC LIMIT 15
    ) n), '[]'::jsonb))
  FROM (SELECT auth.uid() AS user_id) u LEFT JOIN public.device_push_badges b USING (user_id);
$$;

CREATE FUNCTION public.mark_device_notices_read()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.device_push_badges SET unread = 0, revision = revision + 1 WHERE user_id = auth.uid() AND unread > 0;
  IF FOUND THEN
    UPDATE public.device_push_inbox SET read_at = now() WHERE user_id = auth.uid() AND read_at IS NULL;
  END IF;
END;
$$;

CREATE FUNCTION public.claim_device_push_with_badge(p_lease uuid)
RETURNS TABLE (id uuid, kind text, endpoint text, p256dh text, auth_key text, account_id uuid, badge_count integer, badge_revision bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT d.*, s.user_id, COALESCE(b.unread, 0), COALESCE(b.revision, 0)
  FROM public.claim_device_push(p_lease) d
  JOIN public.device_push_subscriptions s ON s.endpoint = d.endpoint
  LEFT JOIN public.device_push_badges b ON b.user_id = s.user_id;
$$;

REVOKE ALL ON FUNCTION public.record_device_notice(uuid, text), public.my_device_notices(),
  public.mark_device_notices_read(), public.claim_device_push_with_badge(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_device_notices(), public.mark_device_notices_read() TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_device_push_with_badge(uuid) TO service_role;
