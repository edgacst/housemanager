BEGIN;

-- Mobile meter reading (Enterprise, 2026-12-01).
-- Staff walk the building with a phone, enter each unit's meter value for the
-- building's metered fee items (electricity, water, gas ...) and optionally a
-- photo of the meter. Each value is saved right away and the bulk fee notice
-- screen fills its readings from here.
-- Enterprise and site operators only. Photos count toward the plan storage.

CREATE FUNCTION public.plan_has_enterprise_features(p_owner uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.account_plan(p_owner) ->> 'plan' = 'enterprise';
$$;
REVOKE ALL ON FUNCTION public.plan_has_enterprise_features(uuid) FROM PUBLIC, anon, authenticated;

CREATE TABLE public.meter_readings (
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  item_id text NOT NULL CHECK (char_length(item_id) BETWEEN 1 AND 64),
  month text NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  reading numeric(14, 2) NOT NULL CHECK (reading >= 0 AND reading < 1000000000000),
  photo bytea,
  photo_type text CHECK (photo_type IN ('image/jpeg', 'image/png')),
  byte_size integer NOT NULL DEFAULT 0 CHECK (byte_size BETWEEN 0 AND 5242880 AND byte_size = COALESCE(octet_length(photo), 0)),
  read_at timestamptz NOT NULL DEFAULT now(),
  read_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  PRIMARY KEY (unit_id, item_id, month),
  CHECK ((photo IS NULL) = (photo_type IS NULL))
);
ALTER TABLE public.meter_readings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meter_readings FROM anon, authenticated;

-- Storage now includes meter photos.
CREATE OR REPLACE FUNCTION public.storage_used_bytes(p_owner uuid)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT sum(f.byte_size) FROM public.contract_files f JOIN public.contracts c ON c.id = f.contract_id WHERE c.owner_id = p_owner), 0)
    + COALESCE((SELECT sum(p.byte_size) FROM public.repair_photos p JOIN public.tenant_repairs r ON r.id = p.repair_id JOIN public.contracts c ON c.id = r.contract_id WHERE c.owner_id = p_owner), 0)
    + COALESCE((SELECT sum(e.byte_size) FROM public.expense_files e JOIN public.expenses x ON x.id = e.expense_id WHERE x.owner_id = p_owner), 0)
    + COALESCE((SELECT sum(m.byte_size) FROM public.meter_readings m JOIN public.units u ON u.id = m.unit_id JOIN public.buildings b ON b.id = u.building_id WHERE b.owner_id = p_owner), 0);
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
  ELSIF TG_TABLE_NAME = 'meter_readings' THEN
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

CREATE TRIGGER meter_readings_storage_quota BEFORE INSERT OR UPDATE OF byte_size ON public.meter_readings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_storage_quota();

-- Shared checks: the caller may use this building, and the company is on Enterprise.
CREATE FUNCTION public.meter_building_owner(p_building uuid, p_permission text)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner uuid;
BEGIN
  IF NOT public.building_access(p_building, p_permission) THEN
    RAISE EXCEPTION '이 건물의 검침 권한이 없습니다.' USING ERRCODE = '42501';
  END IF;
  SELECT owner_id INTO v_owner FROM public.buildings WHERE id = p_building;
  IF NOT public.plan_has_enterprise_features(v_owner) THEN
    RAISE EXCEPTION '휴대폰 검침은 엔터프라이즈 요금제 기능입니다.' USING ERRCODE = 'P0001';
  END IF;
  RETURN v_owner;
END;
$$;
REVOKE ALL ON FUNCTION public.meter_building_owner(uuid, text) FROM PUBLIC, anon, authenticated;

-- One building and month: metered items, units (with the current tenant) and readings.
-- previous = the latest reading before this month (it may be older than last month).
CREATE FUNCTION public.meter_sheet(p_building uuid, p_month text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_items jsonb;
BEGIN
  PERFORM public.meter_building_owner(p_building, 'view');
  IF p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION '검침 월을 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', i ->> 'id', 'label', i ->> 'label', 'unit', COALESCE(i ->> 'unit', ''))), '[]'::jsonb)
  INTO v_items
  FROM public.buildings b, jsonb_array_elements(b.fee_items) i
  WHERE b.id = p_building AND i ->> 'kind' = 'metered';

  RETURN jsonb_build_object('items', v_items, 'units', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', u.id, 'room_number', u.room_number, 'floor', u.floor,
      'tenant_name', (SELECT c.tenant_name FROM public.contracts c WHERE c.unit_id = u.id AND c.status = 'active' ORDER BY c.start_date DESC LIMIT 1),
      'readings', COALESCE((
        SELECT jsonb_object_agg(item ->> 'id', jsonb_build_object(
          'current', cur.reading, 'read_at', cur.read_at, 'has_photo', cur.photo IS NOT NULL,
          'previous', prev.reading, 'previous_month', prev.month))
        FROM jsonb_array_elements(v_items) item
        LEFT JOIN public.meter_readings cur ON cur.unit_id = u.id AND cur.item_id = item ->> 'id' AND cur.month = p_month
        LEFT JOIN LATERAL (
          SELECT p.reading, p.month FROM public.meter_readings p
          WHERE p.unit_id = u.id AND p.item_id = item ->> 'id' AND p.month < p_month
          ORDER BY p.month DESC LIMIT 1
        ) prev ON true
      ), '{}'::jsonb)
    ) ORDER BY u.floor NULLS LAST, u.room_number)
    FROM public.units u WHERE u.building_id = p_building
  ), '[]'::jsonb));
END;
$$;
GRANT EXECUTE ON FUNCTION public.meter_sheet(uuid, text) TO authenticated;

-- Save one value (and optionally a photo). Saving again replaces the value;
-- without a new photo the earlier photo stays unless p_remove_photo is true.
CREATE FUNCTION public.save_meter_reading(p_unit uuid, p_item text, p_month text, p_reading numeric,
  p_photo_base64 text DEFAULT NULL, p_photo_type text DEFAULT NULL, p_remove_photo boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_building uuid;
  v_photo bytea;
  v_row public.meter_readings;
BEGIN
  SELECT building_id INTO v_building FROM public.units WHERE id = p_unit;
  IF v_building IS NULL THEN RAISE EXCEPTION '호실을 찾을 수 없습니다.' USING ERRCODE = 'P0001'; END IF;
  PERFORM public.meter_building_owner(v_building, 'payments');
  IF p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    OR to_date(p_month || '-01', 'YYYY-MM-DD') > date_trunc('month', (now() AT TIME ZONE 'Asia/Seoul') + interval '1 month')::date THEN
    RAISE EXCEPTION '검침 월을 확인해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.buildings b, jsonb_array_elements(b.fee_items) i
    WHERE b.id = v_building AND i ->> 'kind' = 'metered' AND i ->> 'id' = p_item) THEN
    RAISE EXCEPTION '건물 관리비 항목표에 없는 검침 항목입니다.' USING ERRCODE = 'P0001';
  END IF;
  IF p_reading IS NULL OR p_reading < 0 OR p_reading >= 1000000000000 OR p_reading <> round(p_reading, 2) THEN
    RAISE EXCEPTION '검침값은 0 이상, 소수점 둘째 자리까지 입력해 주세요.' USING ERRCODE = 'P0001';
  END IF;
  IF p_photo_base64 IS NOT NULL THEN
    v_photo := public.attachment_bytes('meter.' || CASE WHEN p_photo_type = 'image/png' THEN 'png' ELSE 'jpg' END,
      p_photo_type, p_photo_base64, 5242880, ARRAY['image/jpeg', 'image/png']);
  END IF;

  INSERT INTO public.meter_readings AS m (unit_id, item_id, month, reading, photo, photo_type, byte_size, read_at, read_by)
  VALUES (p_unit, p_item, p_month, p_reading, v_photo, CASE WHEN v_photo IS NULL THEN NULL ELSE p_photo_type END,
    COALESCE(octet_length(v_photo), 0), now(), auth.uid())
  ON CONFLICT (unit_id, item_id, month) DO UPDATE SET
    reading = EXCLUDED.reading, read_at = EXCLUDED.read_at, read_by = EXCLUDED.read_by,
    photo = CASE WHEN EXCLUDED.photo IS NOT NULL THEN EXCLUDED.photo WHEN p_remove_photo THEN NULL ELSE m.photo END,
    photo_type = CASE WHEN EXCLUDED.photo IS NOT NULL THEN EXCLUDED.photo_type WHEN p_remove_photo THEN NULL ELSE m.photo_type END,
    byte_size = CASE WHEN EXCLUDED.photo IS NOT NULL THEN EXCLUDED.byte_size WHEN p_remove_photo THEN 0 ELSE m.byte_size END
  RETURNING * INTO v_row;
  RETURN jsonb_build_object('current', v_row.reading, 'read_at', v_row.read_at, 'has_photo', v_row.photo IS NOT NULL);
END;
$$;
GRANT EXECUTE ON FUNCTION public.save_meter_reading(uuid, text, text, numeric, text, text, boolean) TO authenticated;

CREATE FUNCTION public.delete_meter_reading(p_unit uuid, p_item text, p_month text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.meter_building_owner((SELECT building_id FROM public.units WHERE id = p_unit), 'payments');
  DELETE FROM public.meter_readings WHERE unit_id = p_unit AND item_id = p_item AND month = p_month;
END;
$$;
GRANT EXECUTE ON FUNCTION public.delete_meter_reading(uuid, text, text) TO authenticated;

CREATE FUNCTION public.meter_reading_photo(p_unit uuid, p_item text, p_month text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row public.meter_readings;
BEGIN
  PERFORM public.meter_building_owner((SELECT building_id FROM public.units WHERE id = p_unit), 'view');
  SELECT * INTO v_row FROM public.meter_readings WHERE unit_id = p_unit AND item_id = p_item AND month = p_month;
  IF v_row.photo IS NULL THEN RAISE EXCEPTION '저장된 검침 사진이 없습니다.' USING ERRCODE = 'P0001'; END IF;
  RETURN jsonb_build_object('type', v_row.photo_type, 'base64', encode(v_row.photo, 'base64'));
END;
$$;
GRANT EXECUTE ON FUNCTION public.meter_reading_photo(uuid, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
