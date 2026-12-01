import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { buildReminderMail, createArrearsReminders, loadMailServerConfig } from '../scripts/arrears-reminders.mjs';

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
  assert.deepEqual(first, { notices: 4, emailed: 1, failed: 1, pushed: 2, noEmail: 2, noChannel: 1 });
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
  assert.deepEqual(await service.run(), { notices: 1, emailed: 0, failed: 0, pushed: 1, noEmail: 1, noChannel: 0 });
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
