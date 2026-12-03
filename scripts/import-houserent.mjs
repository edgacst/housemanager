// 예전 "하우스렌트1.3"(Cloudflare D1) 자료를 하우스매니저로 옮긴다.
//
//   1) 원본 받기(사용자 PC):  cd houseRentapp && npx wrangler d1 export houserent-db --remote --output=houserent.sql
//   2) 미리 보기:            node scripts/import-houserent.mjs --source houserent.sql --dry-run
//   3) 옮기기:              node scripts/import-houserent.mjs --source houserent.sql
//
// - 원본은 .sql(D1 내보내기) 또는 .sqlite 파일. 원본은 읽기만 한다.
// - 운영 서버에서는 서버 설정(HOUSEMANAGER_* 환경 변수)을, 로컬에서는 .housemanager-local/secrets.json을 쓴다. 로그인 서버(Auth)가 실행 중이어야 한다.
// - 한 번의 DB 트랜잭션으로 넣는다. 도중에 오류가 나면 아무것도 바뀌지 않는다.
// - 옮긴 항목은 housemanager_local.import_map에 기록해, 다시 실행해도 같은 자료를 두 번 넣지 않는다.
// - 예전 비밀번호(PBKDF2)는 옮길 수 없다. 회원은 로그인 화면의 [비밀번호를 잊으셨나요?]로 새 비밀번호를 정한다.
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPsql, token } from './server-common.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const option = (name) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const source = option('--source');
const dryRun = args.includes('--dry-run');
const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
if (!source || !existsSync(source)) {
  console.error('사용법: node scripts/import-houserent.mjs --source <houserent.sql 또는 .sqlite> [--dry-run]');
  process.exit(1);
}

// ── 연결 설정: 운영 서버 환경 변수 → 없으면 로컬 개발 설정
const localSecrets = existsSync(join(root, '.housemanager-local', 'secrets.json'))
  ? JSON.parse(readFileSync(join(root, '.housemanager-local', 'secrets.json'), 'utf8')) : {};
const env = process.env;
const settings = {
  dbHost: env.HOUSEMANAGER_DB_HOST || '127.0.0.1',
  dbPort: Number(env.HOUSEMANAGER_DB_PORT || 45432),
  adminPassword: env.HOUSEMANAGER_DB_ADMIN_PASSWORD || localSecrets.admin,
  jwtSecret: env.HOUSEMANAGER_JWT_SECRET || localSecrets.jwt,
  pgBin: env.HOUSEMANAGER_PG_BIN || (process.platform === 'win32' ? 'C:/Program Files/PostgreSQL/18/bin' : '/usr/lib/postgresql/18/bin'),
  authOrigin: `http://127.0.0.1:${env.HOUSEMANAGER_AUTH_PORT || (env.HOUSEMANAGER_DB_ADMIN_PASSWORD ? 9999 : 45433)}`,
};
if (!/^[0-9a-f]{64}$/.test(settings.adminPassword ?? '') || !/^[0-9a-f]{64}$/.test(settings.jwtSecret ?? '')) {
  console.error('DB 연결 설정을 찾지 못했습니다. 서버 환경 변수 파일을 불러오거나 로컬 개발 서버를 한 번 실행해 주세요.');
  process.exit(1);
}
const psql = createPsql({ pgBin: settings.pgBin, host: settings.dbHost, port: settings.dbPort, password: settings.adminPassword });

// ── 원본 읽기 (읽기 전용)
let db;
if (/\.sqlite$/i.test(source)) {
  db = new DatabaseSync(source, { readOnly: true });
} else {
  db = new DatabaseSync(':memory:');
  db.exec(readFileSync(source, 'utf8'));
}
const tableExists = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
const rows = (name) => (tableExists(name) ? db.prepare(`SELECT * FROM "${name}"`).all() : []);
const users = rows('users');
const properties = rows('properties');
const rooms = rows('rooms');
const tenants = new Map(rows('tenants').map((tenant) => [tenant.id, tenant]));
const contracts = rows('contracts');
const rentPayments = rows('rent_payments');
const expenses = rows('expenses');
const defects = rows('defect_reports');
const leftovers = {
  maintenance_charges: rows('maintenance_charges').length,
  board_posts: rows('board_posts').length,
  property_images: properties.reduce((sum, p) => sum + parseList(p.imageDataList).length + (p.imageData ? 1 : 0), 0),
  property_documents: properties.reduce((sum, p) => sum + parseList(p.documentDataList).length, 0),
};

function parseList(value) { try { const list = JSON.parse(value || '[]'); return Array.isArray(list) ? list : []; } catch { return []; } }
const text = (value, max) => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const int = (value) => (Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0);
const day = (value) => (/^\d{4}-\d{2}-\d{2}/.test(String(value ?? '')) ? String(value).slice(0, 10) : null);
const lines = (...parts) => parts.filter((part) => part && String(part).trim()).join('\n');

/** data:...;base64,... 형식의 첨부를 확인해 { name, type, base64 } 로 만든다. 형식·크기가 맞지 않으면 null. */
function attachment(dataUrl, name, allowed, maxBytes) {
  const match = /^data:([\w/+.-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl ?? '').trim());
  if (!match) return null;
  const type = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  if (!allowed.includes(type)) return null;
  const base64 = match[2].replace(/\s/g, '');
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length || bytes.length > maxBytes) return null;
  const extension = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }[type];
  let fileName = text(name, 150).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') || `첨부.${extension}`;
  if (!new RegExp(`\\.${extension === 'jpg' ? 'jpe?g' : extension}$`, 'i').test(fileName)) fileName = `${fileName}.${extension}`;
  return { name: fileName, type, base64 };
}

// ── 값 바꾸기
const buildingType = (type) => ({ 오피스텔: 'officetel', 빌라: 'rowhouse', 원룸: 'oneroom', 상가: 'commercial', 아파트: 'apartment', 다가구: 'multiplex', 다세대: 'rowhouse' })[text(type, 20)] ?? 'other';
const unitUsage = (type) => ({ 상가: 'commercial', 사무실: 'office' })[text(type, 20)] ?? 'residential';
const expenseCategory = (category) => ({ repair: 'repair', management: 'maintenance', utility: 'maintenance', tax: 'tax' })[category] ?? 'other';
const expenseLabels = { repair: '수리비', tax: '세금', loan_interest: '대출이자', insurance: '보험료', utility: '공과금', management: '관리비 대납' };
const repairStatus = (status) => ({ received: 'submitted', checking: 'in_progress', scheduled: 'in_progress', hold: 'in_progress', done: 'completed' })[status] ?? 'submitted';
const won = (amount) => `${Number(amount).toLocaleString('ko-KR')}원`;

// 하우스렌트는 대표 계정의 accountOwnerId에 자기 id를 넣는다(비어 있는 예전 자료도 대표로 본다).
const isOwnerAccount = (user) => !user.accountOwnerId || user.accountOwnerId === user.id;
const owners = users.filter(isOwnerAccount);
const members = users.filter((user) => !isOwnerAccount(user) && owners.some((owner) => owner.id === user.accountOwnerId));
function memberRole(user) {
  if (user.accountRole === 'manager') return 'admin';
  const features = parseList(user.accountFeatures);
  return features.includes('rents') ? 'cashier' : 'viewer';
}

const staged = [];
const stage = (kind, record) => staged.push({ kind, ...record });

for (const p of properties) {
  stage('building', {
    src: p.id, owner: p.userId, name: text(p.name, 100) || '이름 없는 건물', address: text(p.address, 200), building_type: buildingType(p.type),
    floors_above: p.totalFloors >= 1 && p.totalFloors <= 200 ? Math.round(p.totalFloors) : null, has_elevator: Boolean(p.hasElevator),
    created_at: p.createdAt,
    memo: text(lines(
      p.memo, p.builtYear ? `준공 ${p.builtYear}년` : '', p.parkingAvailable ? '주차 가능' : '',
      p.managementType ? `관리 방식: ${p.managementType}` : '', p.managerName || p.managerPhone ? `관리인: ${[p.managerName, p.managerPhone].filter(Boolean).join(' ')}` : '',
      p.purchasePrice ? `매입가 ${won(p.purchasePrice)}` : '', p.loanAmount ? `대출 ${won(p.loanAmount)}` : '',
      '(하우스렌트에서 옮긴 자료)',
    ), 2000),
  });
}
for (const r of rooms) {
  stage('unit', {
    src: r.id, building: r.propertyId, room_number: text(r.name, 30) || '호실', floor: Number.isInteger(r.floor) ? r.floor : null,
    usage: unitUsage(r.type), exclusive_area: r.area > 0 && r.area <= 100000 ? Number(r.area) : null,
    status: r.status === 'occupied' ? 'occupied' : 'vacant', memo: text(lines(r.memo, r.type ? `유형: ${r.type}` : ''), 1000), created_at: r.createdAt,
  });
}
for (const c of contracts) {
  const tenant = tenants.get(c.tenantId) ?? {};
  const start = day(c.startDate);
  let end = day(c.endDate);
  if (start && (!end || end <= start)) end = null;
  const active = (c.status ?? 'active') === 'active';
  const email = text(tenant.email, 254).toLowerCase();
  stage('contract', {
    src: c.id, unit: c.roomId, tenant_name: text(tenant.name, 100) || '이름 미상', tenant_phone: text(tenant.phone, 30),
    tenant_email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : '',
    deposit: int(c.deposit), monthly_rent: int(c.monthlyRent), maintenance_fee: int(c.maintenanceFee), start_date: start, end_date: end,
    payment_day: Math.min(28, Math.max(1, int(c.paymentDay) || 25)), status: active ? 'active' : 'terminated',
    terminated_on: active ? null : (end && end < today ? end : today), created_at: c.createdAt,
    memo: text(lines(c.memo, tenant.memo ? `세입자 메모: ${tenant.memo}` : '', c.paymentDay > 28 ? `원래 납부일: 매월 ${c.paymentDay}일(28일로 맞춤)` : ''), 2000),
    file: attachment(c.attachmentData, c.attachmentName, ['application/pdf', 'image/jpeg', 'image/png'], 10 * 1024 * 1024),
  });
}
// 같은 계약·같은 달의 기록은 하나로 합친다.
const paymentGroups = new Map();
for (const p of rentPayments) {
  const due = day(p.dueDate);
  if (!due) continue;
  const key = `${p.contractId}|${due.slice(0, 7)}`;
  const group = paymentGroups.get(key) ?? { src: key, contract: p.contractId, period_ym: due.slice(0, 7), paid: 0, paid_at: null, memo: [] };
  if (p.status === 'paid') {
    group.paid += int(p.rentAmount) + int(p.maintenanceFee);
    const paidAt = day(p.paidDate) ?? due;
    if (!group.paid_at || paidAt > group.paid_at) group.paid_at = paidAt > today ? today : paidAt;
  }
  if (p.memo) group.memo.push(text(p.memo, 200));
  paymentGroups.set(key, group);
}
for (const group of paymentGroups.values()) {
  stage('payment', { ...group, status: group.paid > 0 ? 'paid' : 'unpaid', amount_paid: group.paid, memo: text(group.memo.join(' / '), 500) });
}
for (const e of expenses) {
  if (int(e.amount) < 1) continue;
  const date = day(e.expenseDate);
  stage('expense', {
    src: e.id, building: e.propertyId, unit: e.roomId || null, expense_date: date && date <= today ? date : today, category: expenseCategory(e.category),
    amount: int(e.amount),
    memo: text(lines(expenseCategory(e.category) === 'other' || e.category === 'utility' || e.category === 'management' ? expenseLabels[e.category] ?? e.category : '', e.title, e.vendor ? `거래처: ${e.vendor}` : '', e.memo).replace(/\n/g, ' · '), 500),
    file: attachment(e.receiptData, e.receiptName, ['application/pdf', 'image/jpeg', 'image/png'], 10 * 1024 * 1024),
  });
}
for (const d of defects) {
  const names = parseList(d.imageNames);
  const photos = parseList(d.imageDataList).map((data, index) => attachment(data, names[index] || `사진${index + 1}.jpg`, ['image/jpeg', 'image/png'], 5 * 1024 * 1024)).filter(Boolean).slice(0, 3);
  stage('repair', {
    src: d.id, contract: d.contractId, title: text(d.title, 100) || '수리 요청', status: repairStatus(d.status), created_at: d.createdAt,
    description: text(lines(d.content, d.isUrgent ? '[긴급]' : '', d.isPreExisting ? '[입주 전부터 있던 하자]' : '', d.vendorName ? `업체: ${d.vendorName} ${d.vendorPhone ?? ''}` : ''), 2000) || '내용 없음',
    photos,
  });
}

// ── 미리 보기
const count = (kind) => staged.filter((record) => record.kind === kind).length;
console.log('하우스렌트 → 하우스매니저 자료 이전');
console.log(`  회원: 대표 ${owners.length}명, 팀원 ${members.length}명 (관리자 ${users.filter((u) => u.role === 'admin').length}명은 운영 관리자로 자동 지정하지 않음)`);
console.log(`  건물 ${count('building')} · 호실 ${count('unit')} · 계약 ${count('contract')} (계약서 첨부 ${staged.filter((r) => r.kind === 'contract' && r.file).length})`);
console.log(`  납부 기록 ${count('payment')} · 지출 ${count('expense')} (영수증 ${staged.filter((r) => r.kind === 'expense' && r.file).length}) · 수리 요청 ${count('repair')}`);
console.log(`  옮기지 않음: 별도 관리비 청구 ${leftovers.maintenance_charges}건, 게시판 ${leftovers.board_posts}건, 건물 사진 ${leftovers.property_images}장, 건물 문서 ${leftovers.property_documents}개`);
if (dryRun) {
  console.log('\n--dry-run: 아무것도 바꾸지 않았습니다.');
  process.exit(0);
}

psql(`CREATE TABLE IF NOT EXISTS housemanager_local.import_map (
  src_kind text NOT NULL, src_id text NOT NULL, target_id uuid NOT NULL, imported_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (src_kind, src_id));`);

// ── 로그인 계정 만들기(또는 같은 이메일의 기존 계정 사용)
const serviceToken = () => token(settings.jwtSecret, 'service_role', Math.floor(Date.now() / 1000) + 120, 'housemanager-import');
const sqlText = (value) => `'${String(value).replace(/'/g, "''")}'`;
const accountMap = [];
const accountProblems = [];
for (const user of [...owners, ...members]) {
  const email = text(user.email, 254).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { accountProblems.push(`${user.id}: 이메일 형식 오류`); continue; }
  const mapped = psql(`SELECT target_id FROM housemanager_local.import_map WHERE src_kind = 'user' AND src_id = ${sqlText(user.id)};`);
  if (mapped) { accountMap.push({ src: user.id, id: mapped, existing: true }); continue; }
  const existing = psql(`SELECT id FROM auth.users WHERE lower(email) = ${sqlText(email)} LIMIT 1;`);
  if (existing) { accountMap.push({ src: user.id, id: existing, existing: true }); continue; }
  const isOwner = isOwnerAccount(user);
  const response = await fetch(`${settings.authOrigin}/admin/users`, {
    method: 'POST', headers: { Authorization: `Bearer ${serviceToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email, password: randomBytes(24).toString('base64url'), email_confirm: true,
      user_metadata: {
        full_name: text(user.name, 50), migrated_from: 'houserent',
        ...(isOwner ? { account_type: user.teamName ? 'business' : 'personal', ...(user.teamName ? { company_name: text(user.teamName, 50) } : {}) } : {}),
      },
    }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.id) { accountProblems.push(`${email}: 계정을 만들지 못함 (${body.msg ?? response.status})`); continue; }
  accountMap.push({ src: user.id, id: body.id });
}
if (accountProblems.length) console.log(`  계정 문제 ${accountProblems.length}건:\n    ${accountProblems.join('\n    ')}`);

// ── 준비 자료를 DB로 옮겨 한 번에 넣는다.
for (const user of members) {
  stage('member', {
    src: user.id, owner: user.accountOwnerId, role: memberRole(user),
    all_buildings: user.accountScope !== 'selected', buildings: parseList(user.allowedPropertyIds),
  });
}
const folder = mkdtempSync(join(tmpdir(), 'hm-import-'));
try {
  const copyValue = (value) => String(value).replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\r/g, '\\r').replace(/\n/g, '\\n');
  writeFileSync(join(folder, 'accounts.tsv'), accountMap.map((a) => `${copyValue(a.src)}\t${a.id}`).join('\n') + (accountMap.length ? '\n' : ''));
  writeFileSync(join(folder, 'staged.tsv'), staged.map((record, index) => `${index}\t${record.kind}\t${copyValue(JSON.stringify(record))}`).join('\n') + (staged.length ? '\n' : ''));
  const sql = readFileSync(new URL('./import-houserent.sql', import.meta.url), 'utf8')
    .replaceAll(':accounts_file', `'${join(folder, 'accounts.tsv').replace(/\\/g, '/')}'`)
    .replaceAll(':staged_file', `'${join(folder, 'staged.tsv').replace(/\\/g, '/')}'`);
  writeFileSync(join(folder, 'import.sql'), sql);
  const output = psql(`\\i '${join(folder, 'import.sql').replace(/\\/g, '/')}'`, 600_000);
  console.log('\n결과');
  console.log(output.split('\n').filter(Boolean).map((line) => `  ${line.replace(/\|/g, ' ')}`).join('\n'));
  const migratedOwners = accountMap.filter((a) => owners.some((o) => o.id === a.src) && !a.existing).length;
  console.log(`\n새로 만든 대표 계정 ${migratedOwners}개는 예전 비밀번호로 로그인할 수 없습니다. 로그인 화면의 [비밀번호를 잊으셨나요?]로 새 비밀번호를 정하도록 안내해 주세요(서버에 메일 설정 필요).`);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
