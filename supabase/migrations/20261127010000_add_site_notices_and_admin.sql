CREATE TABLE public.site_admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);

ALTER TABLE public.site_admins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_admins FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.is_site_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.site_admins a JOIN auth.users u ON u.id = a.user_id
    WHERE a.user_id = auth.uid() AND u.deleted_at IS NULL
      AND COALESCE(u.raw_app_meta_data ->> 'managed_tenant', 'false') <> 'true'
  );
$$;

REVOKE ALL ON FUNCTION public.is_site_admin() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_site_admin() TO authenticated;

CREATE TABLE public.site_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) <= 120 AND title ~ '[^[:space:]]'),
  body text NOT NULL CHECK (char_length(body) <= 10000 AND body ~ '[^[:space:]]'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  pinned boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

CREATE INDEX site_notices_public_idx ON public.site_notices (pinned DESC, published_at DESC, id DESC) WHERE status = 'published';
CREATE INDEX site_notices_admin_idx ON public.site_notices (updated_at DESC, id DESC);

CREATE FUNCTION public.set_site_notice_dates()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  IF NEW.status = 'published' AND NEW.published_at IS NULL THEN
    NEW.published_at := NEW.updated_at;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_site_notice_dates() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER site_notice_dates BEFORE INSERT OR UPDATE ON public.site_notices
FOR EACH ROW EXECUTE FUNCTION public.set_site_notice_dates();

ALTER TABLE public.site_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_notices FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.site_notices TO anon, authenticated;
GRANT INSERT (title, body, status, pinned), UPDATE (title, body, status, pinned) ON public.site_notices TO authenticated;

CREATE POLICY "Published notices are public" ON public.site_notices FOR SELECT TO anon, authenticated
USING (status = 'published');
CREATE POLICY "Site administrators can see all notices" ON public.site_notices FOR SELECT TO authenticated
USING ((SELECT public.is_site_admin()));
CREATE POLICY "Site administrators can create notices" ON public.site_notices FOR INSERT TO authenticated
WITH CHECK ((SELECT public.is_site_admin()));
CREATE POLICY "Site administrators can edit notices" ON public.site_notices FOR UPDATE TO authenticated
USING ((SELECT public.is_site_admin())) WITH CHECK ((SELECT public.is_site_admin()));

CREATE FUNCTION public.site_admin_overview()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin() THEN
    RAISE EXCEPTION 'Site administrator access required' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'accounts', count(*),
      'business_accounts', count(*) FILTER (WHERE raw_user_meta_data ->> 'account_type' = 'business'
        AND COALESCE(raw_app_meta_data ->> 'managed_tenant', 'false') <> 'true'),
      'buildings', (SELECT count(*) FROM public.buildings),
      'units', (SELECT count(*) FROM public.units),
      'contracts', (SELECT count(*) FROM public.contracts),
      'published_notices', (SELECT count(*) FROM public.site_notices WHERE status = 'published'),
      'draft_notices', (SELECT count(*) FROM public.site_notices WHERE status = 'draft'),
      'archived_notices', (SELECT count(*) FROM public.site_notices WHERE status = 'archived')
    ) FROM auth.users WHERE deleted_at IS NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.site_admin_overview() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.site_admin_overview() TO authenticated;

CREATE OR REPLACE FUNCTION public.account_portal_context()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'owns_buildings', EXISTS (SELECT 1 FROM public.buildings WHERE owner_id = auth.uid()),
    'has_tenant_contract', EXISTS (SELECT 1 FROM public.tenant_portal_links WHERE tenant_id = auth.uid()),
    'has_staff_assignment', EXISTS (SELECT 1 FROM public.building_staff WHERE member_id = auth.uid()),
    'is_site_admin', public.is_site_admin()
  );
$$;
