BEGIN;

-- Temporary: back-navigation diagnostics sent from a site admin's phone. Dropped once the cause is found.
CREATE TABLE public.admin_debug_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  user_agent text CHECK (char_length(user_agent) <= 400),
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND pg_column_size(lines) <= 20000),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.admin_debug_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_debug_logs FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.site_admin_debug_log(p_lines jsonb, p_user_agent text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.admin_debug_logs (user_id, user_agent, lines) VALUES (auth.uid(), left(p_user_agent, 400), p_lines);
  DELETE FROM public.admin_debug_logs WHERE created_at < now() - interval '3 days';
END;
$$;
REVOKE ALL ON FUNCTION public.site_admin_debug_log(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_admin_debug_log(jsonb, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
