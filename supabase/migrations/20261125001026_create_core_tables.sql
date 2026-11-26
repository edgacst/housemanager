/*
# 집지기 MVP 핵심 테이블 생성

1. 설명
- 임대관리 SaaS의 핵심 4개 테이블(건물, 호실, 계약, 납부)을 생성합니다.
- 각 사용자는 자신의 데이터만 볼 수 있도록 모든 테이블이 소유자(임대인 계정)로 격리됩니다.

2. 새 테이블
- `buildings` (건물): 건물명, 주소, 유형(원룸/오피스텔/다가구/다세대/상가/기타), 메모
- `units` (호실): 건물 소속, 호수, 층수, 상태(공실/임대중), 메모
- `contracts` (계약): 호실 소속, 세입자 이름/연락처, 보증금/월세/관리비, 시작일/종료일, 매월 납부일, 상태(활성/종료)
- `payments` (납부): 계약 소속, 납부 대상 월(YYYY-MM), 상태(미납/완납/일부납), 납부 금액, 납부일, 비고

3. 관계
- units.building_id -> buildings (CASCADE)
- contracts.unit_id -> units (CASCADE)
- payments.contract_id -> contracts (CASCADE)

4. 보안 (RLS)
- 모든 테이블 RLS 활성화.
- 소유자 컬럼 `owner_id`는 `auth.uid()` 기본값을 가지며, 모든 정책은 `TO authenticated` + 소유자 검사.
- 자식 테이블(units/contracts/payments)은 부모의 소유자를 통해 소유권 검사(EXISTS).
- authenticated에만 CRUD 권한 GRANT.

5. 참고
- 계약 종료 시 상태만 'terminated'로 변경하고 실제 데이터는 보존합니다.
*/

CREATE TABLE IF NOT EXISTS buildings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  address text NOT NULL DEFAULT '',
  building_type text NOT NULL DEFAULT 'other'
    CHECK (building_type IN ('oneroom', 'officetel', 'multiplex', 'rowhouse', 'commercial', 'other')),
  memo text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  building_id uuid NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  room_number text NOT NULL,
  floor int,
  status text NOT NULL DEFAULT 'vacant' CHECK (status IN ('vacant', 'occupied')),
  memo text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (building_id, room_number)
);

CREATE TABLE IF NOT EXISTS contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_name text NOT NULL,
  tenant_phone text NOT NULL DEFAULT '',
  deposit int NOT NULL DEFAULT 0,
  monthly_rent int NOT NULL DEFAULT 0,
  maintenance_fee int NOT NULL DEFAULT 0,
  start_date date NOT NULL,
  end_date date NOT NULL,
  payment_day int NOT NULL DEFAULT 25 CHECK (payment_day BETWEEN 1 AND 28),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'terminated')),
  memo text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date > start_date)
);

CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id uuid NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  period_ym text NOT NULL,
  status text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'partial', 'paid')),
  amount_paid int NOT NULL DEFAULT 0,
  paid_at date,
  memo text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (contract_id, period_ym)
);

CREATE INDEX IF NOT EXISTS idx_units_building ON units(building_id);
CREATE INDEX IF NOT EXISTS idx_contracts_unit ON contracts(unit_id);
CREATE INDEX IF NOT EXISTS idx_contracts_owner_status ON contracts(owner_id, status);
CREATE INDEX IF NOT EXISTS idx_payments_contract ON payments(contract_id);
CREATE INDEX IF NOT EXISTS idx_payments_owner_period ON payments(owner_id, period_ym);

ALTER TABLE buildings ENABLE ROW LEVEL SECURITY;
ALTER TABLE units ENABLE ROW LEVEL SECURITY;
ALTER TABLE contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON buildings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON units TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON contracts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON payments TO authenticated;

-- buildings: 직접 소유
DROP POLICY IF EXISTS "select_own_buildings" ON buildings;
CREATE POLICY "select_own_buildings" ON buildings FOR SELECT
TO authenticated USING (auth.uid() = owner_id);

DROP POLICY IF EXISTS "insert_own_buildings" ON buildings;
CREATE POLICY "insert_own_buildings" ON buildings FOR INSERT
TO authenticated WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "update_own_buildings" ON buildings;
CREATE POLICY "update_own_buildings" ON buildings FOR UPDATE
TO authenticated USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS "delete_own_buildings" ON buildings;
CREATE POLICY "delete_own_buildings" ON buildings FOR DELETE
TO authenticated USING (auth.uid() = owner_id);

-- units: 부모(buildings) 소유자 검사
DROP POLICY IF EXISTS "select_own_units" ON units;
CREATE POLICY "select_own_units" ON units FOR SELECT
TO authenticated USING (
  EXISTS (SELECT 1 FROM buildings WHERE buildings.id = units.building_id AND buildings.owner_id = auth.uid())
);

DROP POLICY IF EXISTS "insert_own_units" ON units;
CREATE POLICY "insert_own_units" ON units FOR INSERT
TO authenticated WITH CHECK (
  EXISTS (SELECT 1 FROM buildings WHERE buildings.id = units.building_id AND buildings.owner_id = auth.uid())
);

DROP POLICY IF EXISTS "update_own_units" ON units;
CREATE POLICY "update_own_units" ON units FOR UPDATE
TO authenticated USING (
  EXISTS (SELECT 1 FROM buildings WHERE buildings.id = units.building_id AND buildings.owner_id = auth.uid())
) WITH CHECK (
  EXISTS (SELECT 1 FROM buildings WHERE buildings.id = units.building_id AND buildings.owner_id = auth.uid())
);

DROP POLICY IF EXISTS "delete_own_units" ON units;
CREATE POLICY "delete_own_units" ON units FOR DELETE
TO authenticated USING (
  EXISTS (SELECT 1 FROM buildings WHERE buildings.id = units.building_id AND buildings.owner_id = auth.uid())
);

-- contracts: 부모(units -> buildings) 소유자 검사
DROP POLICY IF EXISTS "select_own_contracts" ON contracts;
CREATE POLICY "select_own_contracts" ON contracts FOR SELECT
TO authenticated USING (
  EXISTS (
    SELECT 1 FROM units
    JOIN buildings ON buildings.id = units.building_id
    WHERE units.id = contracts.unit_id AND buildings.owner_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "insert_own_contracts" ON contracts;
CREATE POLICY "insert_own_contracts" ON contracts FOR INSERT
TO authenticated WITH CHECK (
  EXISTS (
    SELECT 1 FROM units
    JOIN buildings ON buildings.id = units.building_id
    WHERE units.id = contracts.unit_id AND buildings.owner_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "update_own_contracts" ON contracts;
CREATE POLICY "update_own_contracts" ON contracts FOR UPDATE
TO authenticated USING (
  EXISTS (
    SELECT 1 FROM units
    JOIN buildings ON buildings.id = units.building_id
    WHERE units.id = contracts.unit_id AND buildings.owner_id = auth.uid()
  )
) WITH CHECK (
  EXISTS (
    SELECT 1 FROM units
    JOIN buildings ON buildings.id = units.building_id
    WHERE units.id = contracts.unit_id AND buildings.owner_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "delete_own_contracts" ON contracts;
CREATE POLICY "delete_own_contracts" ON contracts FOR DELETE
TO authenticated USING (
  EXISTS (
    SELECT 1 FROM units
    JOIN buildings ON buildings.id = units.building_id
    WHERE units.id = contracts.unit_id AND buildings.owner_id = auth.uid()
  )
);

-- payments: 부모(contracts -> units -> buildings) 소유자 검사
DROP POLICY IF EXISTS "select_own_payments" ON payments;
CREATE POLICY "select_own_payments" ON payments FOR SELECT
TO authenticated USING (
  EXISTS (
    SELECT 1 FROM contracts
    JOIN units ON units.id = contracts.unit_id
    JOIN buildings ON buildings.id = units.building_id
    WHERE contracts.id = payments.contract_id AND buildings.owner_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "insert_own_payments" ON payments;
CREATE POLICY "insert_own_payments" ON payments FOR INSERT
TO authenticated WITH CHECK (
  EXISTS (
    SELECT 1 FROM contracts
    JOIN units ON units.id = contracts.unit_id
    JOIN buildings ON buildings.id = units.building_id
    WHERE contracts.id = payments.contract_id AND buildings.owner_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "update_own_payments" ON payments;
CREATE POLICY "update_own_payments" ON payments FOR UPDATE
TO authenticated USING (
  EXISTS (
    SELECT 1 FROM contracts
    JOIN units ON units.id = contracts.unit_id
    JOIN buildings ON buildings.id = units.building_id
    WHERE contracts.id = payments.contract_id AND buildings.owner_id = auth.uid()
  )
) WITH CHECK (
  EXISTS (
    SELECT 1 FROM contracts
    JOIN units ON units.id = contracts.unit_id
    JOIN buildings ON buildings.id = units.building_id
    WHERE contracts.id = payments.contract_id AND buildings.owner_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "delete_own_payments" ON payments;
CREATE POLICY "delete_own_payments" ON payments FOR DELETE
TO authenticated USING (
  EXISTS (
    SELECT 1 FROM contracts
    JOIN units ON units.id = contracts.unit_id
    JOIN buildings ON buildings.id = units.building_id
    WHERE contracts.id = payments.contract_id AND buildings.owner_id = auth.uid()
  )
);
