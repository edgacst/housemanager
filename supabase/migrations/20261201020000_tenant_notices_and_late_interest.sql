BEGIN;

-- Landlord notices to tenants (spec p.3: portal notices). A notice is for one building or for every building
-- of the company. Tenants linked to a contract in those buildings read it in the tenant portal.
CREATE TABLE public.tenant_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  building_id uuid REFERENCES public.buildings(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 100),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tenant_notices_owner_idx ON public.tenant_notices (owner_id, created_at DESC);
CREATE INDEX tenant_notices_building_idx ON public.tenant_notices (building_id, created_at DESC);
ALTER TABLE public.tenant_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tenant_notices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.tenant_notices TO authenticated;
CREATE POLICY tenant_notices_view ON public.tenant_notices FOR SELECT TO authenticated
  USING (owner_id = public.acting_owner() AND (building_id IS NULL OR public.building_access(building_id, 'view')));

-- Push alerts: allow the new 'notice' kind.
ALTER TABLE public.device_push_deliveries DROP CONSTRAINT device_push_deliveries_kind_check;
ALTER TABLE public.device_push_deliveries ADD CONSTRAINT device_push_deliveries_kind_check
  CHECK (kind = ANY (ARRAY['invoice', 'payment', 'repair_submitted', 'repair_updated', 'staff_assigned', 'test', 'arrears', 'notice']));
ALTER TABLE public.device_push_inbox DROP CONSTRAINT device_push_inbox_kind_check;
ALTER TABLE public.device_push_inbox ADD CONSTRAINT device_push_inbox_kind_check
  CHECK (kind = ANY (ARRAY['invoice', 'payment', 'repair_submitted', 'repair_updated', 'staff_assigned', 'test', 'arrears', 'notice']));

CREATE FUNCTION public.owner_post_tenant_notice(p_building uuid, p_title text, p_body text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  company uuid := public.acting_owner();
  new_id uuid;
  recipient uuid;
BEGIN
  IF company IS NULL OR public.is_managed_tenant() THEN
    RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501';
  END IF;
  IF p_building IS NULL THEN
    IF NOT public.company_wide_access('manage') THEN
      RAISE EXCEPTION '모든 건물 공지는 대표 또는 모든 건물을 맡은 관리자만 올릴 수 있습니다.' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT public.building_access(p_building, 'manage') THEN
    RAISE EXCEPTION '이 건물에 공지를 올릴 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  IF char_length(btrim(COALESCE(p_title, ''))) NOT BETWEEN 1 AND 100 OR char_length(btrim(COALESCE(p_body, ''))) NOT BETWEEN 1 AND 4000 THEN
    RAISE EXCEPTION '제목(100자 이내)과 내용(4000자 이내)을 입력해 주세요.';
  END IF;
  INSERT INTO public.tenant_notices (owner_id, building_id, title, body, created_by)
  VALUES (company, p_building, btrim(p_title), btrim(p_body), auth.uid()) RETURNING id INTO new_id;

  FOR recipient IN
    SELECT DISTINCT l.tenant_id FROM public.tenant_portal_links l
    JOIN public.contracts c ON c.id = l.contract_id AND c.status = 'active'
    JOIN public.units u ON u.id = c.unit_id
    JOIN public.buildings b ON b.id = u.building_id AND b.owner_id = company
    WHERE p_building IS NULL OR b.id = p_building
  LOOP
    PERFORM public.enqueue_device_push(recipient, 'notice');
  END LOOP;
  RETURN new_id;
END;
$$;

CREATE FUNCTION public.owner_delete_tenant_notice(p_notice uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.tenant_notices n
  WHERE n.id = p_notice AND n.owner_id = public.acting_owner()
    AND CASE WHEN n.building_id IS NULL THEN public.company_wide_access('manage') ELSE public.building_access(n.building_id, 'manage') END;
  IF NOT FOUND THEN RAISE EXCEPTION '이 공지를 지울 권한이 없거나 이미 지워졌습니다.' USING ERRCODE = '42501'; END IF;
END;
$$;

-- Tenant portal: notices for the buildings of the tenant's linked contracts (newest 30), with the sender company.
CREATE FUNCTION public.tenant_notice_list()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH places AS (
    SELECT DISTINCT b.id AS building_id, b.owner_id, b.name
    FROM public.tenant_portal_links l
    JOIN public.contracts c ON c.id = l.contract_id
    JOIN public.units u ON u.id = c.unit_id
    JOIN public.buildings b ON b.id = u.building_id
    WHERE l.tenant_id = auth.uid()
  ), visible AS (
    SELECT DISTINCT ON (n.id) n.id, n.title, n.body, n.created_at, n.owner_id,
      CASE WHEN n.building_id IS NULL THEN NULL ELSE p.name END AS building_name
    FROM public.tenant_notices n
    JOIN places p ON p.owner_id = n.owner_id AND (n.building_id IS NULL OR n.building_id = p.building_id)
    ORDER BY n.id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', v.id, 'title', v.title, 'body', v.body, 'created_at', v.created_at,
    'building_name', v.building_name, 'company', public.owner_sender_name(v.owner_id, NULL)) ORDER BY v.created_at DESC), '[]'::jsonb)
  FROM (SELECT * FROM visible ORDER BY created_at DESC LIMIT 30) v;
$$;

REVOKE ALL ON FUNCTION public.owner_post_tenant_notice(uuid, text, text), public.owner_delete_tenant_notice(uuid),
  public.tenant_notice_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_post_tenant_notice(uuid, text, text), public.owner_delete_tenant_notice(uuid),
  public.tenant_notice_list() TO authenticated;

-- Late payment interest (spec p.1, optional): the company sets an annual rate (0 = off, at most 20% under the
-- Interest Limitation Act). The app shows the interest for reference on overdue amounts; it is not charged automatically.
ALTER TABLE public.owner_reminder_settings
  ADD COLUMN late_interest_rate numeric(4,1) NOT NULL DEFAULT 0 CHECK (late_interest_rate >= 0 AND late_interest_rate <= 20);
GRANT SELECT (late_interest_rate), INSERT (late_interest_rate), UPDATE (late_interest_rate) ON public.owner_reminder_settings TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
