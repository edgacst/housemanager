BEGIN;

-- Opening one alert from the alert list marks only that alert read (2026-12-02).
CREATE FUNCTION public.mark_device_notice_read(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.device_push_inbox SET read_at = now() WHERE id = p_id AND user_id = auth.uid() AND read_at IS NULL;
  IF FOUND THEN
    UPDATE public.device_push_badges SET unread = greatest(unread - 1, 0), revision = revision + 1 WHERE user_id = auth.uid();
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_device_notice_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_device_notice_read(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
