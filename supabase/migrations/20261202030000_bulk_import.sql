BEGIN;

-- Bulk import from another service's Excel (2026-12-02).
-- The browser reads the file, maps its columns, cleans the values and shows a preview; only checked rows reach
-- this function. Everything goes in one transaction (all or nothing) and is recorded as a batch so the company can
-- undo it within 24 hours. Plan limits still apply (the building/unit limit triggers run as usual).

CREATE TABLE public.import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  label text NOT NULL DEFAULT '' CHECK (char_length(label) <= 120),
  building_ids uuid[] NOT NULL DEFAULT '{}',
  unit_ids uuid[] NOT NULL DEFAULT '{}',
  contract_ids uuid[] NOT NULL DEFAULT '{}',
  summary jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz
);
CREATE INDEX import_batches_owner_idx ON public.import_batches (owner_id, created_at DESC);
ALTER TABLE public.import_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.import_batches FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.import_text(p_value jsonb, p_max integer)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT left(btrim(COALESCE(p_value #>> '{}', '')), p_max);
$$;

-- p_rows: [{building, address, building_type, room, floor, exclusive_area, rooms, bathrooms, usage,
--           tenant_name, tenant_phone, tenant_email, deposit, monthly_rent, maintenance_fee,
--           start_date, end_date, payment_day, vat_type, memo}]
-- A row without tenant_name only registers the building and unit (a vacant unit).
CREATE FUNCTION public.owner_import_portfolio(p_rows jsonb, p_label text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_owner uuid := public.acting_owner();
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  v_batch uuid;
  v_row jsonb;
  v_index integer := 0;
  v_name text;
  v_room text;
  v_tenant text;
  v_building uuid;
  v_unit uuid;
  v_contract uuid;
  v_start date;
  v_end date;
  v_type text;
  v_usage text;
  v_vat text;
  v_day integer;
  v_buildings uuid[] := '{}';
  v_units uuid[] := '{}';
  v_contracts uuid[] := '{}';
  v_reused_buildings integer := 0;
  v_reused_units integer := 0;
  v_seen_buildings uuid[] := '{}';
  v_seen_units uuid[] := '{}';
BEGIN
  IF v_owner IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  IF NOT public.company_wide_access('manage') THEN
    RAISE EXCEPTION '엑셀 가져오기는 대표나 모든 건물을 맡은 관리자만 할 수 있습니다.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN RAISE EXCEPTION '가져올 줄이 없습니다.' USING ERRCODE = 'P0001'; END IF;
  IF jsonb_array_length(p_rows) > 3000 THEN RAISE EXCEPTION '한 번에 3,000줄까지 가져올 수 있습니다. 파일을 나눠서 올려 주세요.' USING ERRCODE = 'P0001'; END IF;

  INSERT INTO public.import_batches (owner_id, created_by, label) VALUES (v_owner, auth.uid(), left(btrim(COALESCE(p_label, '')), 120)) RETURNING id INTO v_batch;

  FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    v_index := v_index + 1;
    v_name := public.import_text(v_row -> 'building', 100);
    v_room := regexp_replace(public.import_text(v_row -> 'room', 30), '호$', '');
    v_tenant := public.import_text(v_row -> 'tenant_name', 100);
    IF v_name = '' THEN RAISE EXCEPTION '%번째 줄: 건물 이름이 없습니다.', v_index USING ERRCODE = 'P0001'; END IF;
    IF v_room = '' THEN RAISE EXCEPTION '%번째 줄: 호실이 없습니다.', v_index USING ERRCODE = 'P0001'; END IF;

    -- 건물: 같은 회사에 같은 이름이 있으면 그 건물을 쓰고, 없으면 만든다.
    SELECT id INTO v_building FROM public.buildings WHERE owner_id = v_owner AND lower(btrim(name)) = lower(v_name) ORDER BY created_at LIMIT 1;
    IF v_building IS NULL THEN
      v_type := public.import_text(v_row -> 'building_type', 20);
      IF v_type NOT IN ('oneroom', 'officetel', 'multiplex', 'rowhouse', 'commercial', 'apartment', 'other') THEN v_type := 'other'; END IF;
      INSERT INTO public.buildings (owner_id, name, address, building_type)
      VALUES (v_owner, v_name, public.import_text(v_row -> 'address', 200), v_type) RETURNING id INTO v_building;
      v_buildings := v_buildings || v_building;
    ELSIF NOT v_building = ANY (v_buildings) AND NOT v_building = ANY (v_seen_buildings) THEN
      v_reused_buildings := v_reused_buildings + 1;
      v_seen_buildings := v_seen_buildings || v_building;
    END IF;

    -- 호실: 같은 건물에 같은 호수가 있으면 그 호실을 쓴다.
    SELECT id INTO v_unit FROM public.units WHERE building_id = v_building AND room_number = v_room;
    IF v_unit IS NULL THEN
      v_usage := public.import_text(v_row -> 'usage', 20);
      IF v_usage NOT IN ('', 'residential', 'commercial', 'office', 'other') THEN v_usage := ''; END IF;
      INSERT INTO public.units (owner_id, building_id, room_number, floor, exclusive_area, rooms, bathrooms, usage, status)
      VALUES (v_owner, v_building, v_room,
        CASE WHEN jsonb_typeof(v_row -> 'floor') = 'number' AND (v_row ->> 'floor')::numeric BETWEEN -10 AND 200 THEN (v_row ->> 'floor')::numeric::integer END,
        CASE WHEN jsonb_typeof(v_row -> 'exclusive_area') = 'number' AND (v_row ->> 'exclusive_area')::numeric BETWEEN 0 AND 100000 THEN round((v_row ->> 'exclusive_area')::numeric, 2) END,
        CASE WHEN jsonb_typeof(v_row -> 'rooms') = 'number' AND (v_row ->> 'rooms')::numeric BETWEEN 0 AND 50 THEN (v_row ->> 'rooms')::numeric::integer END,
        CASE WHEN jsonb_typeof(v_row -> 'bathrooms') = 'number' AND (v_row ->> 'bathrooms')::numeric BETWEEN 0 AND 20 THEN (v_row ->> 'bathrooms')::numeric::integer END,
        v_usage, 'vacant')
      RETURNING id INTO v_unit;
      v_units := v_units || v_unit;
    ELSIF NOT v_unit = ANY (v_units) AND NOT v_unit = ANY (v_seen_units) THEN
      v_reused_units := v_reused_units + 1;
      v_seen_units := v_seen_units || v_unit;
    END IF;

    CONTINUE WHEN v_tenant = '';

    BEGIN
      v_start := (v_row ->> 'start_date')::date;
      v_end := (v_row ->> 'end_date')::date;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION '%번째 줄: 계약 날짜를 읽을 수 없습니다.', v_index USING ERRCODE = 'P0001';
    END;
    IF v_start IS NULL OR v_end IS NULL THEN RAISE EXCEPTION '%번째 줄: 계약 시작일과 종료일이 필요합니다.', v_index USING ERRCODE = 'P0001'; END IF;
    IF v_end <= v_start THEN RAISE EXCEPTION '%번째 줄: 계약 종료일이 시작일보다 빠르거나 같습니다.', v_index USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM public.contracts c WHERE c.unit_id = v_unit AND c.status = 'active' AND c.start_date <= v_end AND c.end_date >= v_start) THEN
      RAISE EXCEPTION '%번째 줄: % %호에 기간이 겹치는 계약이 이미 있습니다.', v_index, v_name, v_room USING ERRCODE = 'P0001';
    END IF;
    v_vat := CASE WHEN public.import_text(v_row -> 'vat_type', 10) = 'taxable' THEN 'taxable' ELSE 'exempt' END;
    v_day := CASE WHEN jsonb_typeof(v_row -> 'payment_day') = 'number' THEN least(greatest((v_row ->> 'payment_day')::numeric::integer, 1), 28) ELSE 25 END;

    INSERT INTO public.contracts (owner_id, unit_id, tenant_name, tenant_phone, tenant_email, deposit, monthly_rent, maintenance_fee,
      start_date, end_date, payment_day, status, memo, vat_type)
    VALUES (v_owner, v_unit, v_tenant, public.import_text(v_row -> 'tenant_phone', 30),
      CASE WHEN public.import_text(v_row -> 'tenant_email', 254) ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN lower(public.import_text(v_row -> 'tenant_email', 254)) ELSE '' END,
      CASE WHEN jsonb_typeof(v_row -> 'deposit') = 'number' THEN least(greatest((v_row ->> 'deposit')::numeric, 0), 2147483647)::integer ELSE 0 END,
      CASE WHEN jsonb_typeof(v_row -> 'monthly_rent') = 'number' THEN least(greatest((v_row ->> 'monthly_rent')::numeric, 0), 2147483647)::integer ELSE 0 END,
      CASE WHEN jsonb_typeof(v_row -> 'maintenance_fee') = 'number' THEN least(greatest((v_row ->> 'maintenance_fee')::numeric, 0), 2147483647)::integer ELSE 0 END,
      v_start, v_end, v_day, 'active', public.import_text(v_row -> 'memo', 1000), v_vat)
    RETURNING id INTO v_contract;
    v_contracts := v_contracts || v_contract;
    IF v_start <= v_today AND v_end >= v_today THEN UPDATE public.units SET status = 'occupied' WHERE id = v_unit; END IF;
  END LOOP;

  UPDATE public.import_batches SET building_ids = v_buildings, unit_ids = v_units, contract_ids = v_contracts,
    summary = jsonb_build_object('rows', v_index, 'buildings', cardinality(v_buildings), 'units', cardinality(v_units), 'contracts', cardinality(v_contracts),
      'reused_buildings', v_reused_buildings, 'reused_units', v_reused_units)
  WHERE id = v_batch;
  RETURN jsonb_build_object('batch_id', v_batch, 'rows', v_index, 'buildings', cardinality(v_buildings), 'units', cardinality(v_units),
    'contracts', cardinality(v_contracts), 'reused_buildings', v_reused_buildings, 'reused_units', v_reused_units);
END;
$$;

CREATE FUNCTION public.owner_import_batches()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', b.id, 'label', b.label, 'summary', b.summary, 'created_at', b.created_at, 'undone_at', b.undone_at,
    'can_undo', b.undone_at IS NULL AND b.created_at > now() - interval '24 hours') ORDER BY b.created_at DESC), '[]'::jsonb)
  FROM (SELECT * FROM public.import_batches WHERE owner_id = public.acting_owner() ORDER BY created_at DESC LIMIT 10) b;
$$;

-- Undo within 24 hours: remove the batch's contracts, then units and buildings it created that nothing else uses now.
CREATE FUNCTION public.owner_undo_import(p_batch uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_batch public.import_batches;
  v_contracts integer;
  v_units integer;
  v_buildings integer;
BEGIN
  IF NOT public.company_wide_access('manage') THEN RAISE EXCEPTION '가져오기를 되돌릴 권한이 없습니다.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_batch FROM public.import_batches WHERE id = p_batch AND owner_id = public.acting_owner() FOR UPDATE;
  IF v_batch.id IS NULL THEN RAISE EXCEPTION '가져오기 기록을 찾을 수 없습니다.' USING ERRCODE = 'P0001'; END IF;
  IF v_batch.undone_at IS NOT NULL THEN RAISE EXCEPTION '이미 되돌린 가져오기입니다.' USING ERRCODE = 'P0001'; END IF;
  IF v_batch.created_at <= now() - interval '24 hours' THEN RAISE EXCEPTION '가져온 지 24시간이 지나 되돌릴 수 없습니다.' USING ERRCODE = 'P0001'; END IF;
  DELETE FROM public.contracts WHERE id = ANY (v_batch.contract_ids) AND owner_id = v_batch.owner_id;
  GET DIAGNOSTICS v_contracts = ROW_COUNT;
  DELETE FROM public.units u WHERE u.id = ANY (v_batch.unit_ids) AND u.owner_id = v_batch.owner_id
    AND NOT EXISTS (SELECT 1 FROM public.contracts c WHERE c.unit_id = u.id);
  GET DIAGNOSTICS v_units = ROW_COUNT;
  DELETE FROM public.buildings b WHERE b.id = ANY (v_batch.building_ids) AND b.owner_id = v_batch.owner_id
    AND NOT EXISTS (SELECT 1 FROM public.units u WHERE u.building_id = b.id);
  GET DIAGNOSTICS v_buildings = ROW_COUNT;
  UPDATE public.import_batches SET undone_at = now() WHERE id = p_batch;
  RETURN jsonb_build_object('contracts', v_contracts, 'units', v_units, 'buildings', v_buildings);
END;
$$;

REVOKE ALL ON FUNCTION public.import_text(jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owner_import_portfolio(jsonb, text), public.owner_import_batches(), public.owner_undo_import(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
