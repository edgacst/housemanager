CREATE TABLE public.device_push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE CHECK (length(endpoint) <= 2048 AND endpoint LIKE 'https://%'),
  p256dh text NOT NULL CHECK (p256dh ~ '^[A-Za-z0-9_-]{87}=?$'),
  auth_key text NOT NULL CHECK (auth_key ~ '^[A-Za-z0-9_-]{22}(==)?$'),
  last_test_at timestamptz
);
CREATE INDEX device_push_subscriptions_user_idx ON public.device_push_subscriptions (user_id);

CREATE TABLE public.device_push_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES public.device_push_subscriptions(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('invoice', 'payment', 'repair_submitted', 'repair_updated', 'staff_assigned', 'test')),
  created_at timestamptz NOT NULL DEFAULT now(),
  available_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  lease uuid
);
CREATE INDEX device_push_deliveries_ready_idx ON public.device_push_deliveries (available_at, id);
CREATE INDEX device_push_deliveries_subscription_idx ON public.device_push_deliveries (subscription_id);

ALTER TABLE public.device_push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_push_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.device_push_subscriptions, public.device_push_deliveries FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.save_device_push(p_endpoint text, p_p256dh text, p_auth_key text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.device_push_subscriptions AS s (user_id, endpoint, p256dh, auth_key)
  VALUES (auth.uid(), p_endpoint, p_p256dh, p_auth_key)
  ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth_key = EXCLUDED.auth_key
  WHERE s.user_id = EXCLUDED.user_id;
  IF NOT FOUND THEN RAISE EXCEPTION '이 기기의 알림을 다시 등록해 주세요.' USING ERRCODE = '42501'; END IF;
END;
$$;

CREATE FUNCTION public.has_device_push(p_endpoint text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.device_push_subscriptions WHERE user_id = auth.uid() AND endpoint = p_endpoint);
$$;

CREATE FUNCTION public.remove_device_push(p_endpoint text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.device_push_subscriptions WHERE user_id = auth.uid() AND endpoint = p_endpoint;
$$;

CREATE FUNCTION public.test_device_push(p_endpoint text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  target uuid;
BEGIN
  UPDATE public.device_push_subscriptions SET last_test_at = now()
  WHERE endpoint = p_endpoint AND user_id = auth.uid()
    AND (last_test_at IS NULL OR last_test_at <= now() - interval '1 minute')
  RETURNING id INTO target;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.device_push_deliveries (subscription_id, kind) VALUES (target, 'test');
  RETURN true;
END;
$$;

CREATE FUNCTION public.enqueue_device_push(p_recipient uuid, p_kind text)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.device_push_deliveries (subscription_id, kind)
  SELECT id, p_kind FROM public.device_push_subscriptions WHERE user_id = p_recipient;
$$;

CREATE FUNCTION public.notify_device_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  recipient uuid;
BEGIN
  SELECT tenant_id INTO recipient FROM public.tenant_portal_links WHERE contract_id = NEW.contract_id;
  IF recipient IS NULL THEN RETURN NEW; END IF;
  IF NEW.invoice_issued_at IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.invoice_issued_at IS NULL) THEN
    PERFORM public.enqueue_device_push(recipient, 'invoice');
  END IF;
  IF NEW.amount_paid > 0 AND NEW.status IN ('paid', 'partial')
    AND (TG_OP = 'INSERT' OR (NEW.status, NEW.amount_paid, NEW.paid_at) IS DISTINCT FROM (OLD.status, OLD.amount_paid, OLD.paid_at)) THEN
    PERFORM public.enqueue_device_push(recipient, 'payment');
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER notify_device_payment AFTER INSERT OR UPDATE OF invoice_issued_at, status, amount_paid, paid_at ON public.payments
FOR EACH ROW EXECUTE FUNCTION public.notify_device_payment();

CREATE FUNCTION public.notify_device_repair()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  landlord uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT b.owner_id INTO landlord FROM public.contracts c JOIN public.units u ON u.id = c.unit_id
    JOIN public.buildings b ON b.id = u.building_id WHERE c.id = NEW.contract_id;
    PERFORM public.enqueue_device_push(landlord, 'repair_submitted');
  ELSIF NEW.status IS DISTINCT FROM OLD.status AND EXISTS (
    SELECT 1 FROM public.tenant_portal_links WHERE contract_id = NEW.contract_id AND tenant_id = NEW.tenant_id
  ) THEN
    PERFORM public.enqueue_device_push(NEW.tenant_id, 'repair_updated');
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER notify_device_repair AFTER INSERT OR UPDATE OF status ON public.tenant_repairs
FOR EACH ROW EXECUTE FUNCTION public.notify_device_repair();

CREATE FUNCTION public.notify_device_staff_assignment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.role IS DISTINCT FROM OLD.role THEN
    PERFORM public.enqueue_device_push(NEW.member_id, 'staff_assigned');
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER notify_device_staff_assignment AFTER INSERT OR UPDATE OF role ON public.building_staff
FOR EACH ROW EXECUTE FUNCTION public.notify_device_staff_assignment();

CREATE FUNCTION public.claim_device_push(p_lease uuid)
RETURNS TABLE (id uuid, kind text, endpoint text, p256dh text, auth_key text)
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
    FROM ready WHERE d.id = ready.id RETURNING d.id, d.kind, d.subscription_id
  )
  SELECT c.id, c.kind, s.endpoint, s.p256dh, s.auth_key FROM claimed c
  JOIN public.device_push_subscriptions s ON s.id = c.subscription_id;
END;
$$;

CREATE FUNCTION public.finish_device_push(p_id uuid, p_lease uuid, p_result text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  target uuid;
BEGIN
  IF p_result = 'gone' THEN
    SELECT subscription_id INTO target FROM public.device_push_deliveries WHERE id = p_id AND lease = p_lease;
    DELETE FROM public.device_push_subscriptions WHERE id = target;
  ELSIF p_result = 'retry' THEN
    UPDATE public.device_push_deliveries SET lease = NULL, available_at = now() + make_interval(secs => 15 * power(2, attempts))
    WHERE id = p_id AND lease = p_lease;
  ELSE
    DELETE FROM public.device_push_deliveries WHERE id = p_id AND lease = p_lease;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.save_device_push(text, text, text), public.has_device_push(text),
  public.remove_device_push(text), public.test_device_push(text), public.enqueue_device_push(uuid, text),
  public.notify_device_payment(), public.notify_device_repair(), public.notify_device_staff_assignment(),
  public.claim_device_push(uuid), public.finish_device_push(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_device_push(text, text, text), public.has_device_push(text),
  public.remove_device_push(text), public.test_device_push(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_device_push(uuid), public.finish_device_push(uuid, uuid, text) TO service_role;
