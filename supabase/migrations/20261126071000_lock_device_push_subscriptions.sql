CREATE OR REPLACE FUNCTION public.enqueue_device_push(p_recipient uuid, p_kind text)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.device_push_deliveries (subscription_id, kind)
  SELECT s.id, p_kind FROM public.device_push_subscriptions s WHERE s.user_id = p_recipient
  ORDER BY s.id FOR KEY SHARE OF s;
$$;
