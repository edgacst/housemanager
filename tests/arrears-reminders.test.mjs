import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { buildExpiryMail, buildPreDueMail, buildReminderMail, createArrearsReminders, loadMailServerConfig } from '../scripts/arrears-reminders.mjs';

const folder = mkdtempSync(join(tmpdir(), 'hm-reminders-'));
after(() => rmSync(folder, { recursive: true, force: true }));

const mailConfig = { host: 'smtp.example.com', port: 465, user: 'apikey', pass: 'secret', from: 'notice@houserent365.com' };
const candidate = {
  contract_id: 'c1', owner_id: 'owner-1', building_name: '행복빌라', room_number: '101', tenant_name: '홍길동',
  tenant_email: 'hong@example.com', tenant_id: 'tenant-1', payment_account: '○○은행 123-456 (A회사)',
  anchor_period: '2026-10', anchor_due: '2026-10-05', days_overdue: 56, step: 3, step_count: 3,
  items: [{ period_ym: '2026-10', due_date: '2026-10-05', amount: 550000 }, { period_ym: '2026-11', due_date: '2026-11-05', amount: 550000 }],
  total: 1100000, sender_name: '(주)A회사', reply_to: 'manager@a-company.co.kr',
};

test('the service mail server is configured once from environment variables, or from a development file', () => {
  assert.deepEqual(loadMailServerConfig({
    HOUSEMANAGER_SMTP_HOST: 'smtp.example.com', HOUSEMANAGER_SMTP_PORT: '587', HOUSEMANAGER_SMTP_USER: 'apikey',
    HOUSEMANAGER_SMTP_PASS: 'secret', HOUSEMANAGER_MAIL_FROM: 'Notice@HouseRent365.com',
  }), { host: 'smtp.example.com', port: 587, user: 'apikey', pass: 'secret', from: 'notice@houserent365.com' });
  assert.equal(loadMailServerConfig({}), null);
  assert.equal(loadMailServerConfig({ HOUSEMANAGER_SMTP_HOST: 'smtp.example.com', HOUSEMANAGER_SMTP_PORT: '25', HOUSEMANAGER_SMTP_USER: 'a', HOUSEMANAGER_SMTP_PASS: 'b', HOUSEMANAGER_MAIL_FROM: 'n@x.com' }), null);
  const file = join(folder, 'mail-server.json');
  writeFileSync(file, JSON.stringify({ host: 'smtp.example.com', user: 'apikey', pass: 'secret', from: 'notice@houserent365.com' }));
  assert.equal(loadMailServerConfig({}, file).port, 465);
  assert.equal(loadMailServerConfig({ HOUSEMANAGER_MAIL_FROM: 'other@houserent365.com' }, file).from, 'other@houserent365.com');
});

test('the notice reads as the landlord company\'s own mail: no service footer, signed with the company name', () => {
  const mail = buildReminderMail(candidate);
  assert.equal(mail.subject, '[행복빌라 101호] 월세·관리비 미납 최종 안내');
  assert.match(mail.text, /^홍길동님, 안녕하세요\./);
  assert.match(mail.text, /대상 호실: 행복빌라 101호/);
  assert.match(mail.text, /2026년 10월분 {2}550,000원 \(납부기한 2026\.10\.05\)/);
  assert.match(mail.text, /합계 1,100,000원/);
  assert.match(mail.text, /입금 계좌: ○○은행 123-456/);
  assert.match(mail.text, /\n\(주\)A회사$/);
  assert.doesNotMatch(mail.text + mail.html, /하우스매니저|houserent365|대신해/);
  assert.match(mail.html, /<p style="margin-top:20px;font-weight:bold">\(주\)A회사<\/p>/);
  assert.match(buildReminderMail({ ...candidate, step: 1 }).text, /이미 입금하셨다면/);
  assert.doesNotMatch(buildReminderMail({ ...candidate, tenant_name: '<script>' }).html, /<script>/);
  assert.match(buildReminderMail(candidate, { preview: true }).subject, /^\[미리보기\]/);
});

function fakeDatabase(due, { overCap = new Set() } = {}) {
  const calls = [];
  const claimed = new Set();
  return {
    calls,
    async call(name, body) {
      calls.push([name, body]);
      if (name === 'due_arrears_reminders') return due;
      if (name === 'claim_arrears_reminder') {
        if (claimed.has(body.p_contract)) return null;
        claimed.add(body.p_contract);
        return `log-${body.p_contract}`;
      }
      if (name === 'arrears_reminder_email_pending') return !overCap.has(body.p_id);
      return null;
    },
  };
}

test('a run sends from the service address in the company\'s name with replies to the company, once per notice', async () => {
  const sent = [];
  const database = fakeDatabase([
    candidate,
    { ...candidate, contract_id: 'c2', tenant_email: '', tenant_id: 'tenant-2' },
    { ...candidate, contract_id: 'c3', tenant_email: '', tenant_id: null },
    { ...candidate, contract_id: 'c4', tenant_email: 'fail@example.com', tenant_id: null },
    { ...candidate, contract_id: 'c5', tenant_email: 'capped@example.com', tenant_id: null },
  ], { overCap: new Set(['log-c5']) });
  const service = createArrearsReminders({
    mailConfig, callDatabase: database.call,
    createTransport: () => ({
      sendMail: async (message) => {
        if (message.to === 'fail@example.com') throw Object.assign(new Error('rejected'), { responseCode: 550 });
        sent.push(message);
      },
    }),
  });

  const first = await service.run({ respectStartHour: true });
  assert.deepEqual(first, { notices: 4, emailed: 1, failed: 1, pushed: 2, noEmail: 2, noChannel: 1, preDue: 0, preDueFailed: 0, expiry: 0, expiryFailed: 0 });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].from, { name: '(주)A회사', address: 'notice@houserent365.com' });
  assert.equal(sent[0].replyTo, 'manager@a-company.co.kr');
  assert.equal(sent[0].to, 'hong@example.com');
  assert.deepEqual(database.calls.filter(([name]) => name === 'finish_arrears_reminder').map(([, body]) => [body.p_id, body.p_email_status]),
    [['log-c1', 'sent'], ['log-c4', 'failed']]);
  assert.match(database.calls.find(([name, body]) => name === 'finish_arrears_reminder' && body.p_email_status === 'failed')[1].p_error, /세입자 이메일 주소/);
  assert.equal(database.calls.some(([name, body]) => name === 'claim_arrears_reminder' && body.p_contract === 'c3'), false);

  const second = await service.run({ respectStartHour: true });
  assert.equal(second.notices, 0);
  assert.equal(sent.length, 1);
});

test('without a service mail server, notices still go out by web push and tenant e-mail is not attempted', async () => {
  const database = fakeDatabase([candidate]);
  const service = createArrearsReminders({ mailConfig: null, callDatabase: database.call, createTransport: () => { throw new Error('no mail'); } });
  assert.deepEqual(service.status(), { mailReady: false });
  assert.deepEqual(await service.run(), { notices: 1, emailed: 0, failed: 0, pushed: 1, noEmail: 1, noChannel: 0, preDue: 0, preDueFailed: 0, expiry: 0, expiryFailed: 0 });
  assert.equal(database.calls.find(([name]) => name === 'claim_arrears_reminder')[1].p_email, '');
  await assert.rejects(service.sendPreview('owner-1', { effective_reply_to: 'a@b.com' }), /준비되지 않았습니다/);
});

test('a preview goes only to the owner\'s own reply address, in the company\'s name, a few times a day', async () => {
  const sent = [];
  let clock = new Date('2026-11-30T03:00:00Z');
  const service = createArrearsReminders({
    mailConfig, callDatabase: async () => [], now: () => clock,
    createTransport: () => ({ sendMail: async (message) => { sent.push(message); } }),
  });
  const identity = { effective_reply_to: 'manager@a-company.co.kr', effective_sender_name: '(주)A회사' };
  assert.deepEqual(await service.sendPreview('owner-1', identity), { sentTo: 'manager@a-company.co.kr' });
  assert.equal(sent[0].to, 'manager@a-company.co.kr');
  assert.equal(sent[0].from.name, '(주)A회사');
  assert.match(sent[0].subject, /^\[미리보기\]/);
  for (let index = 1; index < 5; index += 1) await service.sendPreview('owner-1', identity);
  await assert.rejects(service.sendPreview('owner-1', identity), /하루 5번/);
  await assert.rejects(service.sendPreview('owner-2', { effective_reply_to: '' }), /이메일 주소가 없습니다/);
  clock = new Date('2026-12-01T03:00:00Z');
  await service.sendPreview('owner-1', identity);
  assert.equal(sent.length, 6);
});

test('team member notice mail names the company and role, links to sign-up, and is limited per day', async () => {
  const sent = [];
  const reminders = createArrearsReminders({
    restOrigin: 'http://unused', serviceToken: () => 'x',
    mailConfig: { host: 'smtp.example.com', port: 465, user: 'u', pass: 'p', from: 'notice@houserent365.com' },
    createTransport: () => ({ sendMail: async (mail) => { sent.push(mail); } }),
  });
  const result = await reminders.notifyTeamMember('owner-1', { to: 'staff@example.com', companyName: '(주)테스트', roleLabel: '수납 담당', appUrl: 'https://houserent365.com' });
  assert.deepEqual(result, { sent: true });
  assert.equal(sent[0].to, 'staff@example.com');
  assert.equal(sent[0].from.name, '(주)테스트');
  assert.match(sent[0].subject, /\(주\)테스트 팀원으로 등록되었습니다/);
  assert.match(sent[0].text, /역할: 수납 담당/);
  assert.match(sent[0].text, /https:\/\/houserent365\.com\/signup/);
  for (let i = 1; i < 30; i += 1) await reminders.notifyTeamMember('owner-1', { to: 'staff@example.com', companyName: 'A', roleLabel: '', appUrl: 'https://x' });
  await assert.rejects(reminders.notifyTeamMember('owner-1', { to: 'staff@example.com', companyName: 'A', roleLabel: '', appUrl: 'https://x' }), /하루 30통/);
  const off = createArrearsReminders({ restOrigin: 'http://unused', serviceToken: () => 'x', mailConfig: null });
  assert.deepEqual(await off.notifyTeamMember('owner-1', { to: 'staff@example.com', companyName: 'A', roleLabel: '', appUrl: 'https://x' }), { sent: false, reason: 'mail-off' });
});

test('pre-due mail shows items, the remaining amount, due date, account and portal link, signed by the company', () => {
  const mail = buildPreDueMail({
    building_name: '행복빌라', room_number: '101', tenant_name: '홍길동', period_ym: '2026-12', due_date: '2026-12-05', days_left: 3,
    amount: 350000, items: [{ label: '월세', amount: 500000 }, { label: '관리비', amount: 50000 }], payment_account: '국민 123-45',
    sender_name: '(주)행복임대', has_portal: true,
  }, { appUrl: 'https://houserent365.com' });
  assert.equal(mail.subject, '[행복빌라 101호] 2026년 12월분 월세·관리비 납부 안내 (납부일 2026.12.05)');
  assert.ok(mail.text.includes('납부일이 3일 뒤(2026.12.05)'));
  assert.ok(mail.text.includes('· 월세  500,000원'));
  assert.ok(mail.text.includes('남은 금액: 350,000원'));
  assert.ok(mail.text.includes('입금 계좌: 국민 123-45'));
  assert.ok(mail.text.includes('https://houserent365.com/tenant'));
  assert.ok(mail.text.trimEnd().endsWith('(주)행복임대'));
  assert.doesNotMatch(mail.text, /하우스매니저/);
});

test('reminder run sends pre-due mails once per contract and month, only when mail is configured', async () => {
  const calls = [];
  const sent = [];
  const candidate = { contract_id: 'c1', building_name: 'A', room_number: '1', tenant_name: '김', tenant_email: 't@example.com', period_ym: '2026-12',
    due_date: '2026-12-03', days_left: 2, amount: 550000, items: [], payment_account: '', sender_name: '회사', reply_to: 'o@example.com', has_portal: false };
  const callDatabase = async (name, body) => {
    calls.push(name);
    if (name === 'due_arrears_reminders') return [];
    if (name === 'due_pre_due_notices') return [candidate];
    if (name === 'claim_pre_due_notice') return calls.filter((n) => n === 'claim_pre_due_notice').length === 1 ? 'id-1' : null;
    if (name === 'pre_due_notice_email_pending') return true;
    return null;
  };
  const reminders = createArrearsReminders({ restOrigin: 'http://unused', serviceToken: () => 'x', mailConfig, callDatabase,
    createTransport: () => ({ sendMail: async (mail) => { sent.push(mail); } }) });
  const first = await reminders.run({});
  const second = await reminders.run({});
  assert.equal(first.preDue, 1);
  assert.equal(second.preDue, 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].replyTo, 'o@example.com');
  assert.ok(calls.includes('finish_pre_due_notice'));
  const off = createArrearsReminders({ restOrigin: 'http://unused', serviceToken: () => 'x', mailConfig: null, callDatabase: async (name) => (name === 'due_arrears_reminders' ? [] : [candidate]) });
  assert.equal((await off.run({})).preDue, 0);
});

test('lease expiry notice asks the tenant about renewal once per end date, in the company name', async () => {
  const mail = buildExpiryMail({ building_name: '가온빌딩', room_number: '301', tenant_name: '정하늘', end_date: '2027-02-28', days_left: 60,
    deposit: 10000000, monthly_rent: 550000, maintenance_fee: 0, sender_name: '(주)행복임대', has_portal: true }, { appUrl: 'https://example.com' });
  assert.equal(mail.subject, '[가온빌딩 301호] 임대차 계약 만료 안내 (만료일 2027.02.28)');
  assert.match(mail.text, /60일 뒤\(2027\.02\.28\) 만료됩니다/);
  assert.match(mail.text, /보증금  10,000,000원/);
  assert.match(mail.text, /월세  550,000원/);
  assert.doesNotMatch(mail.text, /관리비/);
  assert.match(mail.text, /https:\/\/example\.com\/tenant/);
  assert.match(mail.text, /\(주\)행복임대$/);

  const calls = [];
  const sent = [];
  const ending = { contract_id: 'c9', building_name: 'A', room_number: '2', tenant_name: '김', tenant_email: 't@example.com', end_date: '2027-01-31',
    days_left: 45, deposit: 5000000, monthly_rent: 400000, maintenance_fee: 30000, sender_name: '회사', reply_to: 'o@example.com', has_portal: false };
  const service = createArrearsReminders({ restOrigin: 'http://unused', serviceToken: () => 'x', mailConfig,
    createTransport: () => ({ sendMail: async (message) => { sent.push(message); } }),
    callDatabase: async (name) => {
      calls.push(name);
      if (name === 'due_lease_expiry_notices') return [ending];
      if (name === 'claim_lease_expiry_notice') return calls.filter((n) => n === name).length === 1 ? 'e-1' : null;
      if (name === 'lease_expiry_notice_email_pending') return true;
      return name.startsWith('due_') ? [] : null;
    } });
  assert.equal((await service.run({})).expiry, 1);
  assert.equal((await service.run({})).expiry, 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].replyTo, 'o@example.com');
  assert.ok(calls.includes('finish_lease_expiry_notice'));
});
