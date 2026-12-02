BEGIN;

-- Import formats shared by everyone (2026-12-02), step 3 of the Excel import.
-- A format is only column titles → HouseManager fields (no row data). The operator publishes formats; any member
-- can send the mapping they made as a request ("this is how 홈버튼 exports look"), and once published every user
-- uploading a file with those titles gets it recognized and mapped automatically.
-- Column titles are stored the way the browser compares them: lower case, without spaces and punctuation.

CREATE TABLE public.import_presets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  source text NOT NULL DEFAULT '' CHECK (char_length(source) <= 40),
  kind text NOT NULL CHECK (kind IN ('portfolio', 'payments')),
  columns jsonb NOT NULL CHECK (jsonb_typeof(columns) = 'object'),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('published', 'requested', 'rejected')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX import_presets_status_idx ON public.import_presets (status, kind);
ALTER TABLE public.import_presets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.import_presets FROM PUBLIC, anon, authenticated;

-- Allowed fields per kind, and a clean copy of a mapping (keys trimmed, unknown fields dropped).
CREATE FUNCTION public.clean_import_columns(p_kind text, p_columns jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT COALESCE(jsonb_object_agg(left(key, 60), value), '{}'::jsonb)
  FROM jsonb_each(CASE WHEN jsonb_typeof(p_columns) = 'object' THEN p_columns ELSE '{}'::jsonb END)
  WHERE key <> '' AND jsonb_typeof(value) = 'string' AND value #>> '{}' = ANY (
    CASE WHEN p_kind = 'payments' THEN ARRAY['building', 'room', 'tenant_name', 'month', 'paid_at', 'amount', 'memo']
    ELSE ARRAY['building', 'address', 'building_type', 'room', 'floor', 'exclusive_area', 'rooms', 'bathrooms', 'usage',
      'tenant_name', 'tenant_phone', 'tenant_email', 'deposit', 'monthly_rent', 'maintenance_fee', 'start_date', 'end_date',
      'payment_day', 'vat_type', 'memo'] END);
$$;

CREATE FUNCTION public.import_presets_published(p_kind text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'source', source, 'columns', columns) ORDER BY name), '[]'::jsonb)
  FROM public.import_presets WHERE status = 'published' AND kind = p_kind;
$$;

CREATE FUNCTION public.request_import_preset(p_name text, p_source text, p_kind text, p_columns jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_columns jsonb := public.clean_import_columns(p_kind, p_columns);
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION '로그인이 필요합니다.' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('portfolio', 'payments') THEN RAISE EXCEPTION '양식 종류를 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  IF char_length(btrim(COALESCE(p_name, ''))) NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION '양식 이름을 60자 이내로 적어 주세요.' USING ERRCODE = 'P0001'; END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(v_columns)) < 2 THEN RAISE EXCEPTION '짝지은 열이 2개 이상이어야 합니다.' USING ERRCODE = 'P0001'; END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(v_columns)) > 60 THEN RAISE EXCEPTION '열이 너무 많습니다.' USING ERRCODE = 'P0001'; END IF;
  IF (SELECT count(*) FROM public.import_presets WHERE requested_by = auth.uid() AND created_at > now() - interval '1 day') >= 10 THEN
    RAISE EXCEPTION '하루에 보낼 수 있는 양식 요청 수를 넘었습니다.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.import_presets (name, source, kind, columns, status, requested_by)
  VALUES (btrim(p_name), left(btrim(COALESCE(p_source, '')), 40), p_kind, v_columns, 'requested', auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE FUNCTION public.site_admin_import_presets()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin() THEN RAISE EXCEPTION '운영 관리자 권한이 필요합니다.' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'source', p.source, 'kind', p.kind, 'columns', p.columns,
    'status', p.status, 'note', p.note, 'created_at', p.created_at, 'requested_by', u.email) ORDER BY p.status <> 'requested', p.created_at DESC)
    FROM public.import_presets p LEFT JOIN auth.users u ON u.id = p.requested_by), '[]'::jsonb);
END;
$$;

CREATE FUNCTION public.site_admin_set_import_preset(p_id uuid, p_name text, p_source text, p_status text, p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin() THEN RAISE EXCEPTION '운영 관리자 권한이 필요합니다.' USING ERRCODE = '42501'; END IF;
  IF p_status NOT IN ('published', 'requested', 'rejected') THEN RAISE EXCEPTION '상태를 확인해 주세요.' USING ERRCODE = 'P0001'; END IF;
  IF char_length(btrim(COALESCE(p_name, ''))) NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION '양식 이름을 60자 이내로 적어 주세요.' USING ERRCODE = 'P0001'; END IF;
  UPDATE public.import_presets SET name = btrim(p_name), source = left(btrim(COALESCE(p_source, '')), 40), status = p_status,
    note = left(COALESCE(p_note, ''), 200), updated_at = now() WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION '양식을 찾을 수 없습니다.' USING ERRCODE = 'P0001'; END IF;
END;
$$;

CREATE FUNCTION public.site_admin_delete_import_preset(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_site_admin() THEN RAISE EXCEPTION '운영 관리자 권한이 필요합니다.' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.import_presets WHERE id = p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.clean_import_columns(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_presets_published(text), public.request_import_preset(text, text, text, jsonb),
  public.site_admin_import_presets(), public.site_admin_set_import_preset(uuid, text, text, text, text),
  public.site_admin_delete_import_preset(uuid) TO authenticated;

-- Built-in formats: HouseManager's own templates (downloadable from the import screen).
INSERT INTO public.import_presets (name, source, kind, columns, status, note) VALUES
  ('하우스매니저 표준 양식', '하우스매니저', 'portfolio', '{"건물이름":"building","주소":"address","건물유형":"building_type","호실":"room","층":"floor","전용면적":"exclusive_area","방수":"rooms","화장실수":"bathrooms","용도":"usage","세입자이름":"tenant_name","연락처":"tenant_phone","이메일":"tenant_email","보증금":"deposit","월세":"monthly_rent","관리비":"maintenance_fee","계약시작일":"start_date","계약종료일":"end_date","납부일":"payment_day","부가세":"vat_type","메모":"memo"}', 'published', '가져오기 화면의 "우리 양식 내려받기" 파일'),
  ('하우스매니저 수납 양식', '하우스매니저', 'payments', '{"건물명":"building","호수":"room","임차인":"tenant_name","납부월":"month","입금일":"paid_at","입금액":"amount","메모":"memo"}', 'published', '수납 탭의 "수납 양식 내려받기" 파일');

NOTIFY pgrst, 'reload schema';

COMMIT;
