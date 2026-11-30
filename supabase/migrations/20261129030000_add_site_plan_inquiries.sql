BEGIN;

CREATE TABLE public.site_plan_inquiries (
  id uuid PRIMARY KEY,
  plan text NOT NULL CHECK (plan IN ('starter', 'pro', 'enterprise')),
  contact_name text NOT NULL CHECK (char_length(contact_name) <= 80 AND contact_name ~ '[^[:space:]]'),
  phone text NOT NULL CHECK (
    char_length(phone) <= 32 AND regexp_replace(phone, '[[:space:]().-]', '', 'g') ~ '^\+?[0-9]{7,15}$'
  ),
  message text NOT NULL CHECK (char_length(message) <= 2000 AND message ~ '[^[:space:]]'),
  handled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX site_plan_inquiries_recent_idx ON public.site_plan_inquiries (created_at DESC, id DESC);
ALTER TABLE public.site_plan_inquiries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_plan_inquiries FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, UPDATE (handled) ON public.site_plan_inquiries TO authenticated;

CREATE POLICY "Site administrators can read plan inquiries" ON public.site_plan_inquiries FOR SELECT TO authenticated
USING ((SELECT public.is_site_admin()));
CREATE POLICY "Site administrators can mark plan inquiries handled" ON public.site_plan_inquiries FOR UPDATE TO authenticated
USING ((SELECT public.is_site_admin())) WITH CHECK ((SELECT public.is_site_admin()));

CREATE FUNCTION public.submit_site_plan_inquiry(p_id uuid, p_plan text, p_contact_name text, p_phone text, p_message text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.site_plan_inquiries (id, plan, contact_name, phone, message)
  VALUES (p_id, p_plan, btrim(p_contact_name), btrim(p_phone), btrim(p_message))
  ON CONFLICT (id) DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_site_plan_inquiry(uuid, text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_site_plan_inquiry(uuid, text, text, text, text) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';

COMMIT;
