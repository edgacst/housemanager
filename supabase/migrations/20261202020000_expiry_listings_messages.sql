BEGIN;

-- 2026-12-02: features other rental services have and we did not.
--   1. Lease expiry notice (Pro): N days before the end date, e-mail the tenant in the company's name to ask
--      whether they will renew. Same sender, hours and daily e-mail cap as the other notices.
--   2. Vacancy listing page (all plans): a public page per unit with photos and terms to share as a link.
--   3. Tenant 1:1 messages (all plans): a conversation per contract between the tenant portal and the company.

/* ───────── 1. Lease expiry notice ───────── */
ALTER TABLE public.owner_reminder_settings
  ADD COLUMN expiry_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN expiry_days smallint NOT NULL DEFAULT 60 CHECK (expiry_days BETWEEN 14 AND 120);
GRANT SELECT (expiry_enabled, expiry_days), INSERT (expiry_enabled, expiry_days), UPDATE (expiry_enabled, expiry_days)
  ON public.owner_reminder_settings TO authenticated;

CREATE TABLE public.lease_expiry_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contract_id uuid NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
  end_date date NOT NULL,
  email_to text NOT NULL,
  email_status text NOT NULL CHECK (email_status IN ('pending', 'sent', 'failed', 'skipped')),
  error text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (contract_id, end_date)
);
CREATE INDEX lease_expiry_notices_owner_idx ON public.lease_expiry_notices (owner_id, created_at DESC);
ALTER TABLE public.lease_expiry_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_expiry_notices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lease_expiry_notices TO authenticated;
CREATE POLICY lease_expiry_notices_view ON public.lease_expiry_notices FOR SELECT TO authenticated USING (public.contract_access(contract_id, 'view'));

-- E-mails sent today by one company: arrears + pre-due + expiry share the daily cap.
CREATE OR REPLACE FUNCTION public.service_emails_today(p_owner uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH today AS (SELECT date_trunc('day', now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul' AS start)
  SELECT ((SELECT count(*) FROM public.arrears_reminders r, today WHERE r.owner_id = p_owner AND r.email_status IN ('pending', 'sent') AND r.created_at >= today.start)
    + (SELECT count(*) FROM public.pre_due_notices n, today WHERE n.owner_id = p_owner AND n.email_status IN ('pending', 'sent') AND n.created_at >= today.start)
    + (SELECT count(*) FROM public.lease_expiry_notices e, today WHERE e.owner_id = p_owner AND e.email_status IN ('pending', 'sent') AND e.created_at >= today.start))::integer;
$$;

-- Active contracts ending within the next N days that have not had a notice for this end date.
CREATE FUNCTION public.due_lease_expiry_notices(p_owner uuid, p_respect_start_hour boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  seoul timestamp := now() AT TIME ZONE 'Asia/Seoul';
  today date := seoul::date;
  now_hour integer := extract(hour FROM seoul)::integer;
BEGIN
  IF now_hour < 8 OR now_hour >= 21 THEN RETURN '[]'::jsonb; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(candidate ORDER BY candidate ->> 'end_date', candidate ->> 'building_name', candidate ->> 'room_number')
    FROM (
      SELECT jsonb_build_object(
        'contract_id', c.id, 'owner_id', b.owner_id, 'building_name', b.name, 'room_number', u.room_number,
        'tenant_name', c.tenant_name, 'tenant_email', c.tenant_email, 'has_portal', l.tenant_id IS NOT NULL,
        'end_date', c.end_date, 'days_left', c.end_date - today,
        'deposit', (terms ->> 'deposit')::bigint, 'monthly_rent', (terms ->> 'monthly_rent')::bigint,
        'maintenance_fee', (terms ->> 'maintenance_fee')::bigint,
        'sender_name', public.owner_sender_name(b.owner_id, b.name),
        'reply_to', COALESCE(NULLIF(s.reply_to, ''), owner_account.email, '')
      ) AS candidate
      FROM public.contracts c
      JOIN public.units u ON u.id = c.unit_id
      JOIN public.buildings b ON b.id = u.building_id
      JOIN public.owner_reminder_settings s ON s.owner_id = b.owner_id AND s.expiry_enabled
      LEFT JOIN auth.users owner_account ON owner_account.id = b.owner_id
      LEFT JOIN public.tenant_portal_links l ON l.contract_id = c.id
      CROSS JOIN LATERAL (SELECT public.contract_terms_at(c, today) AS terms) t
      CROSS JOIN LATERAL (SELECT CASE WHEN b.reminder_mode = 'custom' THEN b.reminder_hour ELSE s.send_hour END AS send_hour) rule
      WHERE c.status = 'active' AND b.reminder_mode <> 'off' AND public.plan_has_pro_features(b.owner_id)
        AND c.tenant_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
        AND (p_owner IS NULL OR b.owner_id = p_owner)
        AND (NOT p_respect_start_hour OR now_hour >= rule.send_hour)
        AND c.end_date >= today AND c.end_date <= today + s.expiry_days
        AND NOT EXISTS (SELECT 1 FROM public.lease_expiry_notices sent WHERE sent.contract_id = c.id AND sent.end_date = c.end_date)
    ) due_list
  ), '[]'::jsonb);
END;
$$;

CREATE FUNCTION public.claim_lease_expiry_notice(p_contract uuid, p_end date, p_email text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner uuid;
  claimed uuid;
  over_cap boolean;
BEGIN
  SELECT b.owner_id INTO owner FROM public.contracts c JOIN public.units u ON u.id = c.unit_id JOIN public.buildings b ON b.id = u.building_id
  WHERE c.id = p_contract AND c.end_date = p_end;
  IF owner IS NULL THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('arrears_reminders:' || owner::text));
  over_cap := public.service_emails_today(owner) >= public.reminder_daily_email_cap();
  INSERT INTO public.lease_expiry_notices (owner_id, contract_id, end_date, email_to, email_status, error)
  VALUES (owner, p_contract, p_end, COALESCE(p_email, ''), CASE WHEN over_cap THEN 'skipped' ELSE 'pending' END,
    CASE WHEN over_cap THEN '하루 이메일 발송 한도를 넘어 보내지 않았습니다.' ELSE '' END)
  ON CONFLICT (contract_id, end_date) DO NOTHING
  RETURNING id INTO claimed;
  RETURN claimed;
END;
$$;

CREATE FUNCTION public.lease_expiry_notice_email_pending(p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.lease_expiry_notices WHERE id = p_id AND email_status = 'pending');
$$;

CREATE FUNCTION public.finish_lease_expiry_notice(p_id uuid, p_email_status text, p_error text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.lease_expiry_notices SET email_status = p_email_status, error = left(COALESCE(p_error, ''), 300)
  WHERE id = p_id AND email_status = 'pending' AND p_email_status IN ('sent', 'failed', 'skipped');
$$;

REVOKE ALL ON FUNCTION public.due_lease_expiry_notices(uuid, boolean), public.claim_lease_expiry_notice(uuid, date, text),
  public.lease_expiry_notice_email_pending(uuid), public.finish_lease_expiry_notice(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.due_lease_expiry_notices(uuid, boolean), public.claim_lease_expiry_notice(uuid, date, text),
  public.lease_expiry_notice_email_pending(uuid), public.finish_lease_expiry_notice(uuid, text, text) TO service_role;

-- Expiry notices about to go out, for the reminder screen (only contracts the caller can see).
CREATE FUNCTION public.owner_due_lease_expiry_notices()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(item) FROM jsonb_array_elements(public.due_lease_expiry_notices(public.acting_owner(), false)) item
    WHERE public.contract_access((item ->> 'contract_id')::uuid, 'view')), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.owner_due_lease_expiry_notices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_due_lease_expiry_notices() TO authenticated;

/* ───────── 2. Vacancy listing page ───────── */
CREATE TABLE public.unit_listings (
  unit_id uuid PRIMARY KEY REFERENCES public.units(id) ON DELETE CASCADE,
  public_id text NOT NULL UNIQUE DEFAULT substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 80),
  deposit bigint NOT NULL DEFAULT 0 CHECK (deposit BETWEEN 0 AND 100000000000),
  monthly_rent bigint NOT NULL DEFAULT 0 CHECK (monthly_rent BETWEEN 0 AND 10000000000),
  maintenance_fee bigint NOT NULL DEFAULT 0 CHECK (maintenance_fee BETWEEN 0 AND 10000000000),
  available_from date,
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  contact_phone text NOT NULL DEFAULT '' CHECK (char_length(contact_phone) <= 30),
  show_full_address boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.unit_listings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.unit_listings FROM PUBLIC, anon, authenticated;

CREATE TABLE public.listing_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES public.unit_listings(unit_id) ON DELETE CASCADE,
  content bytea NOT NULL,
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png')),
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880 AND byte_size = octet_length(content)),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX listing_photos_unit_idx ON public.listing_photos (unit_id, created_at);
ALTER TABLE public.listing_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.listing_photos FROM PUBLIC, anon, authenticated;

-- Storage now also counts listing photos.
CREATE OR REPLACE FUNCTION public.storage_used_bytes(p_owner uuid)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT sum(f.byte_size) FROM public.contract_files f JOIN public.contracts c ON c.id = f.contract_id WHERE c.owner_id = p_owner), 0)
    + COALESCE((SELECT sum(p.byte_size) FROM public.repair_photos p JOIN public.tenant_repairs r ON r.id = p.repair_id JOIN public.contracts c ON c.id = r.contract_id WHERE c.owner_id = p_owner), 0)
    + COALESCE((SELECT sum(e.byte_size) FROM public.expense_files e JOIN public.expenses x ON x.id = e.expense_id WHERE x.owner_id = p_owner), 0)
    + COALESCE((SELECT sum(m.byte_size) FROM public.meter_readings m JOIN public.units u ON u.id = m.unit_id JOIN public.buildings b ON b.id = u.building_id WHERE b.owner_id = p_owner), 0)
    + COALESCE((SELECT sum(l.byte_size) FROM public.listing_photos l JOIN public.units u ON u.id = l.unit_id JOIN public.buildings b ON b.id = u.building_id WHERE b.owner_id = p_owner), 0);
$$;

CREATE OR REPLACE FUNCTION public.enforce_storage_quota()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner uuid;
  v_limit bigint;
  v_used bigint;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.byte_size <= OLD.byte_size THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'contract_files' THEN
    SELECT c.owner_id INTO v_owner FROM public.contracts c WHERE c.id = NEW.contract_id;
  ELSIF TG_TABLE_NAME = 'repair_photos' THEN
    SELECT c.owner_id INTO v_owner FROM public.tenant_repairs r JOIN public.contracts c ON c.id = r.contract_id WHERE r.id = NEW.repair_id;
  ELSIF TG_TABLE_NAME IN ('meter_readings', 'listing_photos') THEN
    SELECT b.owner_id INTO v_owner FROM public.units u JOIN public.buildings b ON b.id = u.building_id WHERE u.id = NEW.unit_id;
  ELSE
    SELECT x.owner_id INTO v_owner FROM public.expenses x WHERE x.id = NEW.expense_id;
  END IF;
  IF v_owner IS NULL THEN RETURN NEW; END IF;
  v_limit := (public.account_plan(v_owner) -> 'limits' ->> 'storage_gb')::bigint;
  IF v_limit IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('storage:' || v_owner::text));
  v_used := public.storage_used_bytes(v_owner) - CASE WHEN TG_OP = 'UPDATE' THEN OLD.byte_size ELSE 0 END;
  IF v_used + NEW.byte_size > v_limit * 1073741824 THEN
    RAISE EXCEPTION '저장 공간(%GB)을 모두 사용했습니다. 사용하지 않는 파일을 지우거나 더 큰 요금제를 이용해 주세요.', v_limit USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER listing_photos_storage_quota BEFORE INSERT ON public.listing_photos
  FOR EACH ROW EXECUTE FUNCTION public.enforce_storage_quota();

-- Units the caller can see, with vacancy and listing state.
CREATE FUNCTION public.owner_listings()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'unit_id', u.id, 'building_id', b.id, 'building_name', b.name, 'room_number', u.room_number, 'floor', u.floor,
    'exclusive_area', u.exclusive_area, 'rooms', u.rooms, 'bathrooms', u.bathrooms,
    'vacant', NOT EXISTS (SELECT 1 FROM public.contracts c WHERE c.unit_id = u.id AND c.status = 'active'
      AND c.start_date <= (now() AT TIME ZONE 'Asia/Seoul')::date AND c.end_date >= (now() AT TIME ZONE 'Asia/Seoul')::date),
    'can_manage', public.building_access(b.id, 'manage'),
    'listing', CASE WHEN l.unit_id IS NULL THEN NULL ELSE jsonb_build_object(
      'public_id', l.public_id, 'title', l.title, 'deposit', l.deposit, 'monthly_rent', l.monthly_rent, 'maintenance_fee', l.maintenance_fee,
      'available_from', l.available_from, 'description', l.description, 'contact_phone', l.contact_phone,
      'show_full_address', l.show_full_address, 'status', l.status, 'updated_at', l.updated_at,
      'photos', COALESCE((SELECT jsonb_agg(p.id ORDER BY p.created_at) FROM public.listing_photos p WHERE p.unit_id = l.unit_id), '[]'::jsonb)) END
  ) ORDER BY b.name, u.room_number), '[]'::jsonb)
  FROM public.units u JOIN public.buildings b ON b.id = u.building_id
  LEFT JOIN public.unit_listings l ON l.unit_id = u.id
  WHERE public.building_access(b.id, 'view');
$$;

CREATE FUNCTION public.listing_unit_manager(p_unit uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_building uuid;
BEGIN
  SELECT building_id INTO v_building FROM public.units WHERE id = p_unit;
  IF v_building IS NULL OR NOT public.building_access(v_building, 'manage') THEN
    RAISE EXCEPTION '이 호실의 공실 홍보를 관리할 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  RETURN v_building;
END;
$$;
REVOKE ALL ON FUNCTION public.listing_unit_manager(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.owner_save_listing(p_unit uuid, p_title text, p_deposit bigint, p_monthly_rent bigint, p_maintenance_fee bigint,
  p_available_from date, p_description text, p_contact_phone text, p_show_full_address boolean, p_status text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_public text;
BEGIN
  PERFORM public.listing_unit_manager(p_unit);
  IF char_length(btrim(COALESCE(p_title, ''))) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION '제목은 1~80자로 입력해 주세요.' USING ERRCODE = 'P0001'; END IF;
  IF p_status NOT IN ('open', 'closed') THEN RAISE EXCEPTION '공개 상태를 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO public.unit_listings AS l (unit_id, title, deposit, monthly_rent, maintenance_fee, available_from, description, contact_phone, show_full_address, status)
  VALUES (p_unit, btrim(p_title), greatest(COALESCE(p_deposit, 0), 0), greatest(COALESCE(p_monthly_rent, 0), 0), greatest(COALESCE(p_maintenance_fee, 0), 0),
    p_available_from, left(COALESCE(p_description, ''), 2000), left(btrim(COALESCE(p_contact_phone, '')), 30), COALESCE(p_show_full_address, false), p_status)
  ON CONFLICT (unit_id) DO UPDATE SET title = EXCLUDED.title, deposit = EXCLUDED.deposit, monthly_rent = EXCLUDED.monthly_rent,
    maintenance_fee = EXCLUDED.maintenance_fee, available_from = EXCLUDED.available_from, description = EXCLUDED.description,
    contact_phone = EXCLUDED.contact_phone, show_full_address = EXCLUDED.show_full_address, status = EXCLUDED.status, updated_at = now()
  RETURNING public_id INTO v_public;
  RETURN v_public;
END;
$$;

CREATE FUNCTION public.owner_delete_listing(p_unit uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.listing_unit_manager(p_unit);
  DELETE FROM public.unit_listings WHERE unit_id = p_unit;
END;
$$;

CREATE FUNCTION public.owner_add_listing_photo(p_unit uuid, p_content_type text, p_base64 text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_content bytea;
  v_id uuid;
BEGIN
  PERFORM public.listing_unit_manager(p_unit);
  IF NOT EXISTS (SELECT 1 FROM public.unit_listings WHERE unit_id = p_unit) THEN
    RAISE EXCEPTION '홍보 내용을 먼저 저장한 뒤 사진을 올려 주세요.' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM public.listing_photos WHERE unit_id = p_unit) >= 8 THEN
    RAISE EXCEPTION '사진은 8장까지 올릴 수 있습니다.' USING ERRCODE = 'P0001';
  END IF;
  v_content := public.attachment_bytes('listing.' || CASE WHEN p_content_type = 'image/png' THEN 'png' ELSE 'jpg' END,
    p_content_type, p_base64, 5242880, ARRAY['image/jpeg', 'image/png']);
  INSERT INTO public.listing_photos (unit_id, content, content_type, byte_size) VALUES (p_unit, v_content, p_content_type, octet_length(v_content))
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE FUNCTION public.owner_delete_listing_photo(p_photo uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_unit uuid;
BEGIN
  SELECT unit_id INTO v_unit FROM public.listing_photos WHERE id = p_photo;
  IF v_unit IS NULL THEN RETURN; END IF;
  PERFORM public.listing_unit_manager(v_unit);
  DELETE FROM public.listing_photos WHERE id = p_photo;
END;
$$;

-- Public (signed-out) view of an open listing. Without "show full address" only the first three words of the address
-- (city, district, neighborhood) are shown, and the building name and room number stay hidden.
CREATE FUNCTION public.public_listing(p_public_id text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'title', l.title, 'deposit', l.deposit, 'monthly_rent', l.monthly_rent, 'maintenance_fee', l.maintenance_fee,
    'available_from', l.available_from, 'description', l.description, 'contact_phone', l.contact_phone,
    'company', public.owner_sender_name(b.owner_id, b.name), 'building_type', b.building_type,
    'address', CASE WHEN l.show_full_address THEN b.address ELSE array_to_string((regexp_split_to_array(btrim(b.address), '\s+'))[1:3], ' ') END,
    'building_name', CASE WHEN l.show_full_address THEN b.name END,
    'room_number', CASE WHEN l.show_full_address THEN u.room_number END,
    'floor', u.floor, 'exclusive_area', u.exclusive_area, 'rooms', u.rooms, 'bathrooms', u.bathrooms, 'usage', u.usage,
    'floors_above', b.floors_above, 'has_elevator', b.has_elevator, 'parking_spaces', b.parking_spaces, 'approved_on', b.approved_on,
    'updated_at', l.updated_at,
    'photos', COALESCE((SELECT jsonb_agg(p.id ORDER BY p.created_at) FROM public.listing_photos p WHERE p.unit_id = l.unit_id), '[]'::jsonb))
  FROM public.unit_listings l JOIN public.units u ON u.id = l.unit_id JOIN public.buildings b ON b.id = u.building_id
  WHERE l.public_id = p_public_id AND l.status = 'open';
$$;

CREATE FUNCTION public.public_listing_photo(p_public_id text, p_photo uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('type', p.content_type, 'base64', encode(p.content, 'base64'))
  FROM public.listing_photos p JOIN public.unit_listings l ON l.unit_id = p.unit_id
  WHERE l.public_id = p_public_id AND l.status = 'open' AND p.id = p_photo;
$$;

-- Photos for the owner's editor (also for closed listings).
CREATE FUNCTION public.owner_listing_photo(p_photo uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row public.listing_photos;
  v_building uuid;
BEGIN
  SELECT * INTO v_row FROM public.listing_photos WHERE id = p_photo;
  SELECT building_id INTO v_building FROM public.units WHERE id = v_row.unit_id;
  IF v_row.id IS NULL OR NOT public.building_access(v_building, 'view') THEN RAISE EXCEPTION '사진을 찾을 수 없습니다.' USING ERRCODE = 'P0001'; END IF;
  RETURN jsonb_build_object('type', v_row.content_type, 'base64', encode(v_row.content, 'base64'));
END;
$$;

GRANT EXECUTE ON FUNCTION public.owner_listings(), public.owner_save_listing(uuid, text, bigint, bigint, bigint, date, text, text, boolean, text),
  public.owner_delete_listing(uuid), public.owner_add_listing_photo(uuid, text, text), public.owner_delete_listing_photo(uuid),
  public.owner_listing_photo(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.public_listing(text), public.public_listing_photo(text, uuid) TO anon, authenticated;

/* ───────── 3. Tenant 1:1 messages ───────── */
CREATE TABLE public.contract_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id uuid NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
  from_tenant boolean NOT NULL,
  author_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX contract_messages_contract_idx ON public.contract_messages (contract_id, created_at);
ALTER TABLE public.contract_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contract_messages FROM PUBLIC, anon, authenticated;

ALTER TABLE public.device_push_deliveries DROP CONSTRAINT device_push_deliveries_kind_check;
ALTER TABLE public.device_push_deliveries ADD CONSTRAINT device_push_deliveries_kind_check
  CHECK (kind = ANY (ARRAY['invoice', 'payment', 'repair_submitted', 'repair_updated', 'staff_assigned', 'test', 'arrears', 'notice', 'tenant_message', 'owner_message']));
ALTER TABLE public.device_push_inbox DROP CONSTRAINT device_push_inbox_kind_check;
ALTER TABLE public.device_push_inbox ADD CONSTRAINT device_push_inbox_kind_check
  CHECK (kind = ANY (ARRAY['invoice', 'payment', 'repair_submitted', 'repair_updated', 'staff_assigned', 'test', 'arrears', 'notice', 'tenant_message', 'owner_message']));

CREATE FUNCTION public.message_rows(p_contract uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', m.id, 'from_tenant', m.from_tenant, 'body', m.body, 'created_at', m.created_at, 'read_at', m.read_at)
    ORDER BY m.created_at, m.id), '[]'::jsonb)
  FROM (SELECT * FROM public.contract_messages WHERE contract_id = p_contract ORDER BY created_at DESC, id DESC LIMIT 200) m;
$$;
REVOKE ALL ON FUNCTION public.message_rows(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.tenant_message_thread(p_contract uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.tenant_portal_links WHERE contract_id = p_contract AND tenant_id = auth.uid()) THEN
    RAISE EXCEPTION '이 계약의 문의를 볼 수 없습니다.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.contract_messages SET read_at = now() WHERE contract_id = p_contract AND NOT from_tenant AND read_at IS NULL;
  RETURN public.message_rows(p_contract);
END;
$$;

CREATE FUNCTION public.tenant_send_message(p_contract uuid, p_body text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner uuid;
  v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.tenant_portal_links WHERE contract_id = p_contract AND tenant_id = auth.uid()) THEN
    RAISE EXCEPTION '이 계약으로 문의를 보낼 수 없습니다.' USING ERRCODE = '42501';
  END IF;
  IF char_length(btrim(COALESCE(p_body, ''))) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION '내용은 1~2000자로 입력해 주세요.' USING ERRCODE = 'P0001'; END IF;
  IF (SELECT count(*) FROM public.contract_messages WHERE contract_id = p_contract AND from_tenant AND created_at > now() - interval '1 day') >= 50 THEN
    RAISE EXCEPTION '하루에 보낼 수 있는 문의 수를 넘었습니다. 내일 다시 보내 주세요.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.contract_messages (contract_id, from_tenant, author_id, body) VALUES (p_contract, true, auth.uid(), btrim(p_body)) RETURNING id INTO v_id;
  SELECT b.owner_id INTO v_owner FROM public.contracts c JOIN public.units u ON u.id = c.unit_id JOIN public.buildings b ON b.id = u.building_id WHERE c.id = p_contract;
  PERFORM public.enqueue_device_push(v_owner, 'tenant_message');
  RETURN v_id;
END;
$$;

-- Conversations the caller can see, newest first, with the count of unread tenant messages.
CREATE FUNCTION public.owner_message_threads()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(thread ORDER BY thread ->> 'last_at' DESC), '[]'::jsonb) FROM (
    SELECT jsonb_build_object('contract_id', c.id, 'tenant_name', c.tenant_name, 'building_name', b.name, 'room_number', u.room_number,
      'last_body', last.body, 'last_at', last.created_at, 'last_from_tenant', last.from_tenant,
      'unread', (SELECT count(*) FROM public.contract_messages m WHERE m.contract_id = c.id AND m.from_tenant AND m.read_at IS NULL)) AS thread
    FROM public.contracts c JOIN public.units u ON u.id = c.unit_id JOIN public.buildings b ON b.id = u.building_id
    CROSS JOIN LATERAL (SELECT m.body, m.created_at, m.from_tenant FROM public.contract_messages m WHERE m.contract_id = c.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) last
    WHERE public.contract_access(c.id, 'view')
  ) threads;
$$;

CREATE FUNCTION public.owner_unread_messages()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT count(*)::integer FROM public.contract_messages m WHERE m.from_tenant AND m.read_at IS NULL AND public.contract_access(m.contract_id, 'view');
$$;

CREATE FUNCTION public.owner_message_thread(p_contract uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.contract_access(p_contract, 'view') THEN RAISE EXCEPTION '이 계약의 문의를 볼 수 없습니다.' USING ERRCODE = '42501'; END IF;
  UPDATE public.contract_messages SET read_at = now() WHERE contract_id = p_contract AND from_tenant AND read_at IS NULL;
  RETURN public.message_rows(p_contract);
END;
$$;

-- Replies: the owner, admins and cashiers (the roles that deal with tenants).
CREATE FUNCTION public.owner_send_message(p_contract uuid, p_body text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id uuid;
  v_tenant uuid;
BEGIN
  IF NOT (public.contract_access(p_contract, 'manage') OR public.contract_access(p_contract, 'payments')) THEN
    RAISE EXCEPTION '세입자 문의에 답할 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  IF char_length(btrim(COALESCE(p_body, ''))) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION '내용은 1~2000자로 입력해 주세요.' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO public.contract_messages (contract_id, from_tenant, author_id, body) VALUES (p_contract, false, auth.uid(), btrim(p_body)) RETURNING id INTO v_id;
  FOR v_tenant IN SELECT tenant_id FROM public.tenant_portal_links WHERE contract_id = p_contract LOOP
    PERFORM public.enqueue_device_push(v_tenant, 'owner_message');
  END LOOP;
  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.tenant_message_thread(uuid), public.tenant_send_message(uuid, text), public.owner_message_threads(),
  public.owner_unread_messages(), public.owner_message_thread(uuid), public.owner_send_message(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
