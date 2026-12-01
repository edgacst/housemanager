-- import-houserent.mjs가 만든 준비 자료(accounts.tsv, staged.tsv)를 한 트랜잭션으로 넣는다.
-- 항목마다 따로 시도해, 넣지 못한 항목은 이유와 함께 결과에 남기고 나머지는 계속 넣는다.
\set ON_ERROR_STOP 1
BEGIN;

CREATE TABLE IF NOT EXISTS housemanager_local.import_map (
  src_kind text NOT NULL,
  src_id text NOT NULL,
  target_id uuid NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (src_kind, src_id)
);

CREATE TEMP TABLE import_accounts (src text PRIMARY KEY, id uuid NOT NULL) ON COMMIT DROP;
\copy import_accounts FROM :accounts_file
CREATE TEMP TABLE import_staged (seq integer PRIMARY KEY, kind text NOT NULL, data jsonb NOT NULL) ON COMMIT DROP;
\copy import_staged FROM :staged_file
CREATE TEMP TABLE import_report (kind text, outcome text, detail text) ON COMMIT DROP;

-- 옮기는 동안: 요금제 한도 검사(관리자가 나중에 요금제를 정함)와 세입자 알림 발송은 끈다. 트랜잭션이 끝나면 다시 켠다.
ALTER TABLE public.buildings DISABLE TRIGGER enforce_plan_building_limit;
ALTER TABLE public.units DISABLE TRIGGER enforce_plan_unit_limit;
ALTER TABLE public.payments DISABLE TRIGGER notify_device_payment;
ALTER TABLE public.tenant_repairs DISABLE TRIGGER notify_device_repair;

INSERT INTO housemanager_local.import_map (src_kind, src_id, target_id)
SELECT 'user', a.src, a.id FROM import_accounts a ON CONFLICT DO NOTHING;

DO $import$
DECLARE
  item record;
  d jsonb;
  v_new uuid;
  v_owner uuid;
  v_parent uuid;
  v_parent2 uuid;
  photo jsonb;
  scope uuid[];
  outcome text;
BEGIN
  FOR item IN SELECT * FROM import_staged ORDER BY CASE kind WHEN 'building' THEN 1 WHEN 'member' THEN 2 WHEN 'unit' THEN 3 WHEN 'contract' THEN 4
      WHEN 'payment' THEN 5 WHEN 'expense' THEN 6 WHEN 'repair' THEN 7 END, seq LOOP
    d := item.data;
    IF EXISTS (SELECT 1 FROM housemanager_local.import_map WHERE src_kind = item.kind AND src_id = d ->> 'src') THEN
      INSERT INTO import_report VALUES (item.kind, 'already', d ->> 'src');
      CONTINUE;
    END IF;
    BEGIN
      v_new := NULL;
      CASE item.kind
      WHEN 'building' THEN
        SELECT target_id INTO v_owner FROM housemanager_local.import_map WHERE src_kind = 'user' AND src_id = d ->> 'owner';
        IF v_owner IS NULL THEN RAISE EXCEPTION 'owner account missing'; END IF;
        IF EXISTS (SELECT 1 FROM public.team_members m WHERE m.member_id = v_owner) THEN RAISE EXCEPTION 'owner account is a team member elsewhere'; END IF;
        INSERT INTO public.buildings (owner_id, name, address, building_type, floors_above, has_elevator, memo, created_at)
        VALUES (v_owner, d ->> 'name', COALESCE(d ->> 'address', ''), d ->> 'building_type', (d ->> 'floors_above')::smallint,
          COALESCE((d ->> 'has_elevator')::boolean, false), COALESCE(d ->> 'memo', ''), COALESCE((d ->> 'created_at')::timestamptz, now()))
        RETURNING id INTO v_new;
      WHEN 'member' THEN
        SELECT target_id INTO v_new FROM housemanager_local.import_map WHERE src_kind = 'user' AND src_id = d ->> 'src';
        SELECT target_id INTO v_owner FROM housemanager_local.import_map WHERE src_kind = 'user' AND src_id = d ->> 'owner';
        IF v_new IS NULL OR v_owner IS NULL THEN RAISE EXCEPTION 'account missing'; END IF;
        IF EXISTS (SELECT 1 FROM public.team_members m WHERE m.member_id = v_new) OR EXISTS (SELECT 1 FROM public.buildings b WHERE b.owner_id = v_new) THEN
          RAISE EXCEPTION 'account already belongs to a team or owns buildings';
        END IF;
        SELECT COALESCE(array_agg(m.target_id), '{}') INTO scope FROM jsonb_array_elements_text(COALESCE(d -> 'buildings', '[]')) b(src)
          JOIN housemanager_local.import_map m ON m.src_kind = 'building' AND m.src_id = b.src;
        INSERT INTO public.team_members (member_id, owner_id, role, all_buildings, building_ids)
        VALUES (v_new, v_owner, d ->> 'role', COALESCE((d ->> 'all_buildings')::boolean, true) OR cardinality(scope) = 0, scope);
      WHEN 'unit' THEN
        SELECT target_id INTO v_parent FROM housemanager_local.import_map WHERE src_kind = 'building' AND src_id = d ->> 'building';
        IF v_parent IS NULL THEN RAISE EXCEPTION 'building not imported'; END IF;
        INSERT INTO public.units (building_id, owner_id, room_number, floor, usage, exclusive_area, status, memo, created_at)
        SELECT v_parent, b.owner_id, d ->> 'room_number', (d ->> 'floor')::integer, d ->> 'usage', (d ->> 'exclusive_area')::numeric,
          d ->> 'status', COALESCE(d ->> 'memo', ''), COALESCE((d ->> 'created_at')::timestamptz, now())
        FROM public.buildings b WHERE b.id = v_parent
        RETURNING id INTO v_new;
      WHEN 'contract' THEN
        SELECT target_id INTO v_parent FROM housemanager_local.import_map WHERE src_kind = 'unit' AND src_id = d ->> 'unit';
        IF v_parent IS NULL THEN RAISE EXCEPTION 'unit not imported'; END IF;
        IF d ->> 'start_date' IS NULL OR d ->> 'end_date' IS NULL THEN RAISE EXCEPTION 'contract dates missing or invalid'; END IF;
        INSERT INTO public.contracts (unit_id, owner_id, tenant_name, tenant_phone, tenant_email, deposit, monthly_rent, maintenance_fee,
          start_date, end_date, payment_day, status, terminated_on, memo, created_at)
        SELECT v_parent, u.owner_id, d ->> 'tenant_name', COALESCE(d ->> 'tenant_phone', ''), COALESCE(d ->> 'tenant_email', ''),
          (d ->> 'deposit')::integer, (d ->> 'monthly_rent')::integer, (d ->> 'maintenance_fee')::integer,
          (d ->> 'start_date')::date, (d ->> 'end_date')::date, (d ->> 'payment_day')::integer, d ->> 'status', (d ->> 'terminated_on')::date,
          COALESCE(d ->> 'memo', ''), COALESCE((d ->> 'created_at')::timestamptz, now())
        FROM public.units u WHERE u.id = v_parent
        RETURNING id INTO v_new;
        IF jsonb_typeof(d -> 'file') = 'object' THEN
          INSERT INTO public.contract_files (contract_id, version, file_name, content_type, content, byte_size)
          VALUES (v_new, 1, d -> 'file' ->> 'name', d -> 'file' ->> 'type', decode(d -> 'file' ->> 'base64', 'base64'),
            octet_length(decode(d -> 'file' ->> 'base64', 'base64')));
        END IF;
      WHEN 'payment' THEN
        SELECT target_id INTO v_parent FROM housemanager_local.import_map WHERE src_kind = 'contract' AND src_id = d ->> 'contract';
        IF v_parent IS NULL THEN RAISE EXCEPTION 'contract not imported'; END IF;
        INSERT INTO public.payments (contract_id, owner_id, period_ym, status, amount_paid, paid_at, memo)
        SELECT v_parent, c.owner_id, d ->> 'period_ym', d ->> 'status', (d ->> 'amount_paid')::integer,
          CASE WHEN d ->> 'status' = 'unpaid' THEN NULL ELSE (d ->> 'paid_at')::date END, COALESCE(d ->> 'memo', '')
        FROM public.contracts c WHERE c.id = v_parent
        ON CONFLICT (contract_id, period_ym) DO NOTHING
        RETURNING id INTO v_new;
        IF v_new IS NULL THEN RAISE EXCEPTION 'payment for this month already exists'; END IF;
        IF d ->> 'status' <> 'unpaid' THEN
          INSERT INTO public.payment_receipts (payment_id, amount_paid, paid_at, memo)
          VALUES (v_new, (d ->> 'amount_paid')::integer, (d ->> 'paid_at')::date, '하우스렌트에서 옮긴 입금 기록');
        END IF;
      WHEN 'expense' THEN
        SELECT target_id INTO v_parent FROM housemanager_local.import_map WHERE src_kind = 'building' AND src_id = d ->> 'building';
        IF v_parent IS NULL THEN RAISE EXCEPTION 'building not imported'; END IF;
        SELECT target_id INTO v_parent2 FROM housemanager_local.import_map WHERE src_kind = 'unit' AND src_id = d ->> 'unit';
        INSERT INTO public.expenses (owner_id, building_id, unit_id, expense_date, category, amount, memo)
        SELECT b.owner_id, v_parent, v_parent2, (d ->> 'expense_date')::date, d ->> 'category', (d ->> 'amount')::bigint, COALESCE(d ->> 'memo', '')
        FROM public.buildings b WHERE b.id = v_parent
        RETURNING id INTO v_new;
        IF jsonb_typeof(d -> 'file') = 'object' THEN
          INSERT INTO public.expense_files (expense_id, file_name, content_type, content, byte_size)
          VALUES (v_new, d -> 'file' ->> 'name', d -> 'file' ->> 'type', decode(d -> 'file' ->> 'base64', 'base64'),
            octet_length(decode(d -> 'file' ->> 'base64', 'base64')));
        END IF;
      WHEN 'repair' THEN
        SELECT target_id INTO v_parent FROM housemanager_local.import_map WHERE src_kind = 'contract' AND src_id = d ->> 'contract';
        IF v_parent IS NULL THEN RAISE EXCEPTION 'contract not imported'; END IF;
        INSERT INTO public.tenant_repairs (contract_id, title, description, status, created_at)
        VALUES (v_parent, d ->> 'title', d ->> 'description', d ->> 'status', COALESCE((d ->> 'created_at')::timestamptz, now()))
        RETURNING id INTO v_new;
        FOR photo IN SELECT value FROM jsonb_array_elements(COALESCE(d -> 'photos', '[]')) LOOP
          INSERT INTO public.repair_photos (repair_id, file_name, content_type, content, byte_size)
          VALUES (v_new, photo ->> 'name', photo ->> 'type', decode(photo ->> 'base64', 'base64'), octet_length(decode(photo ->> 'base64', 'base64')));
        END LOOP;
      END CASE;
      IF item.kind <> 'member' THEN
        INSERT INTO housemanager_local.import_map (src_kind, src_id, target_id) VALUES (item.kind, d ->> 'src', v_new);
      ELSE
        INSERT INTO housemanager_local.import_map (src_kind, src_id, target_id) VALUES ('member', d ->> 'src', v_new);
      END IF;
      INSERT INTO import_report VALUES (item.kind, 'imported', NULL);
    EXCEPTION WHEN OTHERS THEN
      outcome := CASE
        WHEN SQLSTATE = '23P01' THEN '같은 호실에 기간이 겹치는 진행 중 계약이 있음'
        WHEN SQLSTATE = '23505' THEN '같은 건물에 같은 호실 번호가 있음'
        ELSE SQLERRM END;
      INSERT INTO import_report VALUES (item.kind, 'skipped', format('%s: %s', d ->> 'src', outcome));
    END;
  END LOOP;
END
$import$;

ALTER TABLE public.buildings ENABLE TRIGGER enforce_plan_building_limit;
ALTER TABLE public.units ENABLE TRIGGER enforce_plan_unit_limit;
ALTER TABLE public.payments ENABLE TRIGGER notify_device_payment;
ALTER TABLE public.tenant_repairs ENABLE TRIGGER notify_device_repair;

SELECT CASE kind WHEN 'building' THEN '건물' WHEN 'member' THEN '팀원' WHEN 'unit' THEN '호실' WHEN 'contract' THEN '계약'
    WHEN 'payment' THEN '납부 기록' WHEN 'expense' THEN '지출' WHEN 'repair' THEN '수리 요청' ELSE kind END AS 항목,
  count(*) FILTER (WHERE outcome = 'imported') AS 옮김,
  count(*) FILTER (WHERE outcome = 'already') AS 이미_옮김,
  count(*) FILTER (WHERE outcome = 'skipped') AS 건너뜀
FROM import_report GROUP BY kind ORDER BY min(CASE kind WHEN 'building' THEN 1 WHEN 'member' THEN 2 WHEN 'unit' THEN 3 WHEN 'contract' THEN 4
  WHEN 'payment' THEN 5 WHEN 'expense' THEN 6 ELSE 7 END);
SELECT '건너뜀 ' || kind || ' ' || detail FROM import_report WHERE outcome = 'skipped' ORDER BY kind LIMIT 100;

COMMIT;
