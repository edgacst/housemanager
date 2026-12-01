// 로컬 개발 서버에 시험용 샘플 계정과 자료를 넣는다. (운영 서버에서는 실행하지 않는다)
//   npm run seed:sample            샘플 넣기 (이미 있으면 멈춤)
//   npm run seed:sample -- --reset 샘플 계정(@housemanager.test)과 그 자료를 지우고 다시 넣기
//   npm run seed:sample -- --remove 샘플 계정과 자료만 지우기
// 모든 샘플 계정의 비밀번호는 Sample-1234 이다. 날짜는 실행한 날 기준으로 최근 몇 달을 만든다.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPsql, token } from './server-common.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
if (process.env.HOUSEMANAGER_DB_ADMIN_PASSWORD && !args.includes('--force')) {
  console.error('운영 서버 설정이 감지되어 멈춥니다. 샘플 자료는 로컬 개발 서버용입니다.');
  process.exit(1);
}
const secretsPath = join(root, '.housemanager-local', 'secrets.json');
if (!existsSync(secretsPath)) { console.error('로컬 개발 서버를 한 번 실행한 뒤 다시 시도해 주세요.'); process.exit(1); }
const secrets = JSON.parse(readFileSync(secretsPath, 'utf8'));
const psql = createPsql({ pgBin: process.env.HOUSEMANAGER_PG_BIN ?? 'C:/Program Files/PostgreSQL/18/bin', host: '127.0.0.1', port: 45432, password: secrets.admin });
const authOrigin = 'http://127.0.0.1:45433';
const DOMAIN = 'housemanager.test';
const PASSWORD = 'Sample-1234';

const existing = Number(psql(`SELECT count(*) FROM auth.users WHERE email LIKE '%@${DOMAIN}';`));
function removeSamples() {
  psql(`BEGIN;
    DELETE FROM public.team_invites WHERE email LIKE '%@${DOMAIN}' OR owner_id IN (SELECT id FROM auth.users WHERE email LIKE '%@${DOMAIN}');
    DELETE FROM public.team_members WHERE owner_id IN (SELECT id FROM auth.users WHERE email LIKE '%@${DOMAIN}');
    DELETE FROM public.expenses WHERE owner_id IN (SELECT id FROM auth.users WHERE email LIKE '%@${DOMAIN}');
    DELETE FROM public.buildings WHERE owner_id IN (SELECT id FROM auth.users WHERE email LIKE '%@${DOMAIN}');
    DELETE FROM auth.users WHERE email LIKE '%@${DOMAIN}';
    COMMIT;`);
}
if (args.includes('--remove')) { removeSamples(); console.log(`샘플 계정 ${existing}개와 자료를 지웠습니다.`); process.exit(0); }
if (existing && !args.includes('--reset')) { console.error(`샘플 계정이 이미 ${existing}개 있습니다. 다시 넣으려면 --reset 을 붙여 실행하세요.`); process.exit(1); }
if (existing) removeSamples();

// ── 계정 만들기 (이메일 인증된 상태)
const service = () => token(secrets.jwt, 'service_role', Math.floor(Date.now() / 1000) + 120, 'housemanager-seed');
async function account(local, metadata) {
  const response = await fetch(`${authOrigin}/admin/users`, {
    method: 'POST', headers: { Authorization: `Bearer ${service()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${local}@${DOMAIN}`, password: PASSWORD, email_confirm: true, user_metadata: metadata }),
  });
  const body = await response.json();
  if (!response.ok || !body.id) throw new Error(`${local}@${DOMAIN} 계정을 만들지 못했습니다: ${body.msg ?? response.status}`);
  return body.id;
}
const ids = {
  owner: await account('owner', { full_name: '김대표', account_type: 'business', company_name: '(주)행복임대', business_registration_number: '1234567890', contact_phone: '010-1234-5678' }),
  personal: await account('personal', { full_name: '이개인', account_type: 'personal', contact_phone: '010-2222-3333' }),
  cashier: await account('cashier', { full_name: '박수납' }),
  accountant: await account('accountant', { full_name: '최경리' }),
  viewer: await account('viewer', { full_name: '정조회' }),
  tenant1: await account('tenant1', { full_name: '최민수', portal_role: 'tenant' }),
  tenant2: await account('tenant2', { full_name: '한상점', portal_role: 'tenant' }),
};

// ── 날짜: 이번 달과 지난 석 달
const now = new Date(Date.now() + 9 * 3600_000);
const ym = (offset) => { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)); return d.toISOString().slice(0, 7); };
const months = [ym(-3), ym(-2), ym(-1)];
const thisMonth = ym(0);
const today = now.toISOString().slice(0, 10);
const day = (month, d) => `${month}-${String(Math.min(d, 28)).padStart(2, '0')}`;
const addMonths = (offset, d = 1) => day(ym(offset), d);

const q = (value) => (value === null || value === undefined ? 'NULL' : typeof value === 'number' ? String(value) : `'${String(value).replace(/'/g, "''")}'`);
const sql = ['BEGIN;'];
const insert = (table, row) => sql.push(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map((v) => (v && typeof v === 'object' && v.raw ? v.raw : q(v))).join(', ')});`);
const json = (value) => ({ raw: `${q(JSON.stringify(value))}::jsonb` });

// ── 건물·호실
const account1 = '국민은행 123-456-789012 (주)행복임대';
const buildings = {
  villa: { id: randomUUID(), owner_id: ids.owner, name: '행복빌라', address: '서울 마포구 행복로 12', building_type: 'rowhouse', fee_notice_account: account1, floors_above: 3, parking_spaces: 4 },
  officetel: { id: randomUUID(), owner_id: ids.owner, name: '행복오피스텔', address: '서울 마포구 행복로 30', building_type: 'officetel', fee_notice_account: account1, floors_above: 5, has_elevator: true },
  shop: { id: randomUUID(), owner_id: ids.owner, name: '행복상가', address: '서울 마포구 행복로 50', building_type: 'commercial', fee_notice_account: account1, floors_above: 2, business_number: '123-45-67890' },
  oneroom: { id: randomUUID(), owner_id: ids.personal, name: '청춘원룸', address: '경기 부천시 청춘로 7', building_type: 'oneroom', fee_notice_account: '신한은행 110-222-333444 이개인' },
};
for (const building of Object.values(buildings)) insert('public.buildings', building);
const units = {};
function unit(key, building, room, floor, usage, area) {
  units[key] = { id: randomUUID(), owner_id: building.owner_id, building_id: building.id, room_number: room, floor, usage, exclusive_area: area };
  insert('public.units', units[key]);
}
['101', '102', '201', '202', '301', '302'].forEach((room) => unit(`v${room}`, buildings.villa, room, Number(room[0]), 'residential', 33.5));
['101', '102', '103', '104', '201', '202', '203', '204'].forEach((room) => unit(`o${room}`, buildings.officetel, room, Number(room[0]), 'residential', 24.8));
unit('s101', buildings.shop, '101', 1, 'commercial', 66.1);
unit('s102', buildings.shop, '102', 1, 'commercial', 49.6);
unit('s201', buildings.shop, '201', 2, 'office', 82.6);
unit('s202', buildings.shop, '202', 2, 'office', 82.6);
['101', '102', '103'].forEach((room) => unit(`r${room}`, buildings.oneroom, room, 1, 'residential', 19.8));

// ── 계약 (created_at을 석 달 전으로 맞춰 앱의 '지난달 자동 채우기'가 이 기간만 다루게 한다)
const contracts = {};
function contract(key, unitKey, row) {
  const u = units[unitKey];
  contracts[key] = { id: randomUUID(), unit_id: u.id, owner_id: u.owner_id, status: 'active', maintenance_fee: 0, deposit: 0, tenant_phone: '', tenant_email: '', memo: '',
    created_at: `${months[0]}-01T09:00:00+09:00`, ...row };
  insert('public.contracts', contracts[key]);
}
contract('v101', 'v101', { tenant_name: '최민수', tenant_phone: '010-1111-0101', tenant_email: `tenant1@${DOMAIN}`, deposit: 10000000, monthly_rent: 500000, maintenance_fee: 50000,
  start_date: '2025-03-01', end_date: '2027-02-28', payment_day: 5, fixed_date: '2025-03-02', move_in_reported_on: '2025-03-01',
  special_terms: '반려동물 금지\n퇴거 시 도배·장판 원상복구', emergency_contact_name: '최부모 (부모)', emergency_contact_phone: '010-9999-0101', tenant_occupation: '회사원' });
contract('v102', 'v102', { tenant_name: '박지영', tenant_phone: '010-1111-0102', tenant_email: 'jiyoung@example.com', deposit: 10000000, monthly_rent: 550000, maintenance_fee: 50000,
  start_date: '2024-12-01', end_date: addMonths(1, 0).replace(/-\d\d$/, '') + '-20', payment_day: 10, memo: '만료 예정: 갱신 여부 확인 필요' });
contract('v201', 'v201', { tenant_name: '이준호', tenant_phone: '010-1111-0201', deposit: 180000000, monthly_rent: 0, maintenance_fee: 70000, start_date: '2025-09-01', end_date: '2027-08-31', payment_day: 25, memo: '전세' });
contract('v301', 'v301', { tenant_name: '정하늘', tenant_phone: '010-1111-0301', tenant_email: 'haneul@example.com', deposit: 5000000, monthly_rent: 450000, maintenance_fee: 50000,
  start_date: `${months[1]}-01`, end_date: '2028-09-30', payment_day: 1 });
contract('v302', 'v302', { tenant_name: '오지훈', tenant_phone: '010-1111-0302', deposit: 10000000, monthly_rent: 480000, maintenance_fee: 50000,
  start_date: '2024-05-01', end_date: '2026-04-30', payment_day: 5, status: 'terminated', terminated_on: '2026-04-30', created_at: '2024-05-01T09:00:00+09:00' });
const officetelTenants = [['o101', '강서연', 650000, 25], ['o102', '윤도현', 600000, 25], ['o103', '서지우', 620000, 20], ['o201', '임태윤', 700000, 25], ['o202', '홍예린', 680000, 15], ['o203', '문가람', 650000, 25]];
for (const [key, name, rent, payday] of officetelTenants) {
  contract(key, key, { tenant_name: name, tenant_phone: `010-2222-${key.slice(1)}`, tenant_email: `${key}@example.com`, deposit: 10000000, monthly_rent: rent, maintenance_fee: 100000,
    start_date: '2025-07-01', end_date: '2027-06-30', payment_day: payday });
}
contract('s101', 's101', { tenant_name: '한상점', tenant_phone: '010-3333-0101', tenant_email: `tenant2@${DOMAIN}`, deposit: 50000000, monthly_rent: 2200000, maintenance_fee: 220000,
  start_date: '2025-01-01', end_date: '2027-12-31', payment_day: 5, vat_type: 'taxable', memo: '부가세 별도 계약 (금액은 부가세 포함으로 입력)' });
contract('s102', 's102', { tenant_name: '(주)맛있는카페', tenant_phone: '02-333-0102', tenant_email: 'cafe@example.com', deposit: 30000000, monthly_rent: 1650000, maintenance_fee: 165000,
  start_date: '2025-04-01', end_date: '2028-03-31', payment_day: 10, vat_type: 'taxable' });
contract('s201', 's201', { tenant_name: '바른세무사무소', tenant_phone: '02-333-0201', tenant_email: 'tax@example.com', deposit: 40000000, monthly_rent: 1980000, maintenance_fee: 220000,
  start_date: '2026-01-01', end_date: '2027-12-31', payment_day: 25, vat_type: 'taxable' });
contract('r101', 'r101', { tenant_name: '송민지', tenant_phone: '010-4444-0101', deposit: 3000000, monthly_rent: 350000, maintenance_fee: 30000, start_date: '2025-11-01', end_date: '2026-10-31', payment_day: 1, status: 'terminated', terminated_on: '2026-10-31', created_at: '2025-11-01T09:00:00+09:00' });
contract('r102', 'r102', { tenant_name: '김지훈', tenant_phone: '010-4444-0102', tenant_email: 'jihoon@example.com', deposit: 3000000, monthly_rent: 370000, maintenance_fee: 30000, start_date: '2026-03-01', end_date: '2027-02-28', payment_day: 15 });
sql.push(`UPDATE public.units SET status = 'occupied' WHERE id IN (SELECT unit_id FROM public.contracts WHERE status = 'active' AND owner_id IN (${q(ids.owner)}, ${q(ids.personal)}));`);

// ── 납부 기록: 지난 석 달 (대부분 완납, 일부 미납·일부납). 이번 달은 앱이 만든다.
const unpaid = new Set(['v102|' + months[2], 'o103|' + months[1], 'o103|' + months[2], 'r102|' + months[2]]);
const partial = new Map([['v301|' + months[2], 300000], ['s102|' + months[2], 1000000]]);
for (const [key, c] of Object.entries(contracts)) {
  if (c.status !== 'active') continue;
  for (const month of months) {
    if (`${month}-01` < c.start_date.slice(0, 7) + '-01') continue;
    const due = day(month, c.payment_day);
    const total = c.monthly_rent + c.maintenance_fee;
    const id = randomUUID();
    const tag = `${key}|${month}`;
    if (unpaid.has(tag)) {
      insert('public.payments', { id, contract_id: c.id, owner_id: c.owner_id, period_ym: month, status: 'unpaid', amount_paid: 0, paid_at: null });
    } else {
      const amount = partial.get(tag) ?? total;
      const paidAt = due > today ? today : due;
      insert('public.payments', { id, contract_id: c.id, owner_id: c.owner_id, period_ym: month, status: partial.has(tag) ? 'partial' : 'paid', amount_paid: amount, paid_at: paidAt });
      insert('public.payment_receipts', { payment_id: id, amount_paid: amount, paid_at: paidAt, memo: partial.has(tag) ? '일부 입금' : '계좌이체' });
    }
    // 행복빌라는 지난달 관리비 고지서를 항목별로 발행해 둔다.
    if (month === months[2] && ['v101', 'v102', 'v301'].includes(key)) {
      const items = [{ label: '일반관리비', amount: 30000 }, { label: '수도', amount: 12000 }, { label: '공용 전기', amount: 8000 }];
      sql.push(`UPDATE public.payments SET invoice_rent = ${c.monthly_rent}, invoice_fee = 50000, invoice_due_date = ${q(due)}, invoice_issued_at = ${q(`${month}-01T09:00:00+09:00`)} WHERE id = ${q(id)};`);
      insert('public.fee_notices', { payment_id: id, owner_id: c.owner_id, items: json(items), payment_account: account1, memo: '문의: 관리사무실 02-123-4567', issued_at: `${month}-01T09:00:00+09:00` });
    }
  }
}

// ── 지출
const expense = (building, unitKey, date, category, amount, memo) => insert('public.expenses', { owner_id: building.owner_id, building_id: building.id, unit_id: unitKey ? units[unitKey].id : null, expense_date: date, category, amount, memo });
expense(buildings.villa, 'v102', day(months[0], 12), 'repair', 350000, '102호 보일러 수리 · 거래처: 경동보일러');
expense(buildings.villa, null, day(months[1], 20), 'tax', 1200000, '재산세(건물분)');
for (const month of months) expense(buildings.officetel, null, day(month, 28), 'maintenance', 150000, '공용부 청소 용역');
expense(buildings.shop, 's102', day(months[2], 8), 'repair', 480000, '1층 화장실 배관 수리');
expense(buildings.shop, null, day(months[1], 3), 'other', 300000, '보험료 · 화재보험');
expense(buildings.oneroom, null, day(months[2], 18), 'maintenance', 90000, '원룸 공용 전등 교체');

// ── 팀원 (수납 담당은 행복빌라만), 가입 대기 1명
insert('public.team_members', { member_id: ids.cashier, owner_id: ids.owner, role: 'cashier', all_buildings: false, building_ids: { raw: `ARRAY[${q(buildings.villa.id)}]::uuid[]` } });
insert('public.team_members', { member_id: ids.accountant, owner_id: ids.owner, role: 'accountant', all_buildings: true, building_ids: { raw: `'{}'::uuid[]` } });
insert('public.team_members', { member_id: ids.viewer, owner_id: ids.owner, role: 'viewer', all_buildings: true, building_ids: { raw: `'{}'::uuid[]` } });
insert('public.team_invites', { owner_id: ids.owner, email: `newstaff@${DOMAIN}`, role: 'cashier', all_buildings: true, building_ids: { raw: `'{}'::uuid[]` }, token_hash: null, expires_at: 'infinity' });

// ── 세입자 포털 연결, 수리 요청, 공지
insert('public.tenant_portal_links', { contract_id: contracts.v101.id, tenant_id: ids.tenant1 });
insert('public.tenant_portal_links', { contract_id: contracts.s101.id, tenant_id: ids.tenant2 });
insert('public.tenant_repairs', { contract_id: contracts.v101.id, tenant_id: ids.tenant1, title: '욕실 수전 누수', description: '세면대 수전에서 물이 계속 샙니다.', status: 'submitted', created_at: `${today}T10:00:00+09:00` });
insert('public.tenant_repairs', { contract_id: contracts.o103.id, title: '에어컨 작동 안 됨', description: '전원은 들어오는데 찬바람이 나오지 않습니다.', status: 'in_progress', created_at: `${day(months[2], 15)}T14:00:00+09:00` });
insert('public.tenant_repairs', { contract_id: contracts.s101.id, tenant_id: ids.tenant2, title: '출입문 도어락 고장', description: '비밀번호를 눌러도 문이 열리지 않습니다.', status: 'completed', created_at: `${day(months[1], 7)}T09:30:00+09:00` });
insert('public.tenant_notices', { owner_id: ids.owner, building_id: null, title: '연말 정기 소독 안내', body: '이번 달 20일 오전 10시~12시에 전 세대 정기 소독이 있습니다. 부재 시 관리실에 열쇠를 맡겨 주세요.', created_by: ids.owner });
insert('public.tenant_notices', { owner_id: ids.owner, building_id: buildings.villa.id, title: '물탱크 청소로 인한 단수 안내', body: '이번 달 10일 오전 9시~12시 단수됩니다. 미리 물을 받아 두세요.', created_by: ids.owner });

// ── 미납 안내·납부일 전 안내·연체 이자 설정
insert('public.owner_reminder_settings', { owner_id: ids.owner, enabled: true, steps: { raw: `ARRAY[1,7,30]::smallint[]` }, min_amount: 10000, send_hour: 10, pre_due_enabled: true, pre_due_days: 3, late_interest_rate: 12 });

sql.push('COMMIT;');
psql(sql.join('\n'));

console.log(`샘플 자료를 넣었습니다 (${months[0]} ~ ${months[2]} 납부 기록, 이번 달 ${thisMonth}은 앱이 자동으로 만듭니다).`);
console.log(`모든 비밀번호: ${PASSWORD}`);
console.log(`  대표 (주)행복임대   owner@${DOMAIN}       건물 3동(빌라·오피스텔·상가)`);
console.log(`  개인 임대인 이개인  personal@${DOMAIN}    건물 1동(원룸)`);
console.log(`  팀원 수납 담당      cashier@${DOMAIN}     행복빌라만`);
console.log(`  팀원 경리           accountant@${DOMAIN}  모든 건물`);
console.log(`  팀원 조회 전용      viewer@${DOMAIN}      모든 건물`);
console.log(`  세입자 최민수       tenant1@${DOMAIN}     행복빌라 101호  (주소: /tenant)`);
console.log(`  세입자 한상점       tenant2@${DOMAIN}     행복상가 101호  (주소: /tenant)`);
console.log(`  가입 대기 팀원      newstaff@${DOMAIN}    아직 가입 안 함 (이 이메일로 가입하면 자동 합류)`);
