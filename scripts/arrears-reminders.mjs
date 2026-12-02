// 미납 자동 안내: 서비스 메일 주소(예: notice@houserent365.com)로 이메일을 보내고 웹 푸시를 남긴다.
// 메일 서버 정보는 운영자가 서버에 한 번만 설정한다(환경 변수, 개발용으로는 .housemanager-local/mail-server.json).
// 구독자(임대인)는 보내는 사람 이름과 답장 받을 주소만 정하며, 기본값은 '<건물명> 임대인'과 로그인 이메일이다.
import { existsSync, readFileSync } from 'node:fs';
import nodemailer from 'nodemailer';

const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const hostPattern = /^[a-z0-9.-]{1,253}$/i;
export const PREVIEW_LIMIT_PER_DAY = 5;
export const TEAM_NOTICE_LIMIT_PER_DAY = 30;

export class ReminderError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** 운영 서버의 메일 설정. 빠진 값이 있으면 null(이메일은 보내지 않고 웹 푸시만 보낸다). */
export function loadMailServerConfig(env = process.env, filePath) {
  let file = {};
  if (filePath && existsSync(filePath)) {
    try {
      const data = JSON.parse(readFileSync(filePath, 'utf8'));
      if (data && typeof data === 'object' && !Array.isArray(data)) file = data;
    } catch {
      file = {};
    }
  }
  const pick = (envName, fileName) => (env[envName] ?? file[fileName] ?? '').toString().trim();
  const host = pick('HOUSEMANAGER_SMTP_HOST', 'host');
  const port = Number(pick('HOUSEMANAGER_SMTP_PORT', 'port') || 465);
  const user = pick('HOUSEMANAGER_SMTP_USER', 'user');
  const pass = pick('HOUSEMANAGER_SMTP_PASS', 'pass');
  const from = pick('HOUSEMANAGER_MAIL_FROM', 'from').toLowerCase();
  if (!hostPattern.test(host) || ![465, 587].includes(port) || !user || !pass || !emailPattern.test(from)) return null;
  return { host, port, user, pass, from };
}

function transportFor(config) {
  return nodemailer.createTransport({
    host: config.host, port: config.port, secure: config.port === 465, requireTLS: config.port !== 465,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
  });
}

const won = (amount) => `${Number(amount).toLocaleString('ko-KR')}원`;
const day = (iso) => iso ? iso.replaceAll('-', '.') : '-';
const month = (ym) => `${ym.slice(0, 4)}년 ${Number(ym.slice(5, 7))}월`;
const room = (number) => `${number}${String(number).endsWith('호') ? '' : '호'}`;
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const cleanName = (name) => String(name ?? '').replace(/[\r\n"<>]/g, '').trim().slice(0, 40);

function stepWording(step, stepCount) {
  if (step === stepCount && stepCount > 1) {
    return {
      title: '최종 안내',
      lead: '미납이 길어지고 있어 마지막으로 안내드립니다. 아래 금액을 확인하시고 입금해 주시기 바랍니다.',
      tail: '계속 미납되는 경우 임대차 계약과 관련 법령에 따라 보증금 공제 등 필요한 절차가 진행될 수 있습니다. 사정이 있으시면 먼저 연락 주시기 바랍니다.',
    };
  }
  if (step > 1) {
    return {
      title: `${step}차 안내`,
      lead: '앞서 안내드린 월세·관리비가 아직 확인되지 않아 다시 안내드립니다.',
      tail: '확인 후 빠른 입금 부탁드립니다. 사정이 있으시면 연락 주시기 바랍니다.',
    };
  }
  return {
    title: '납부 안내',
    lead: '아래 월세·관리비의 입금이 아직 확인되지 않아 안내드립니다.',
    tail: '이미 입금하셨다면 이 메일은 무시해 주세요. 확인이 늦어질 수 있습니다.',
  };
}

/**
 * 미납 안내 메일의 제목과 본문(텍스트·HTML).
 * 세입자에게는 임대인(구독 회사)이 보낸 메일로 보이도록, 서비스 안내 문구 없이 본문 끝에 회사 이름으로 서명한다.
 */
export function buildReminderMail(candidate, { preview = false } = {}) {
  const place = `${candidate.building_name} ${room(candidate.room_number)}`;
  const wording = stepWording(candidate.step, candidate.step_count);
  const rows = candidate.items.map((item) => ({ month: month(item.period_ym), due: day(item.due_date), amount: won(item.amount) }));
  const signature = cleanName(candidate.sender_name) || '임대인';
  const previewNote = '※ 임대인 확인용 미리보기입니다. 세입자에게는 실제 미납 내역으로 발송됩니다.';
  const subject = `${preview ? '[미리보기] ' : ''}[${place}] 월세·관리비 미납 ${wording.title}`;
  const text = [
    preview ? previewNote : '',
    `${candidate.tenant_name}님, 안녕하세요.`,
    '',
    wording.lead,
    '',
    `대상 호실: ${place}`,
    ...rows.map((row) => `· ${row.month}분  ${row.amount} (납부기한 ${row.due})`),
    `합계 ${won(candidate.total)}`,
    candidate.payment_account ? `입금 계좌: ${candidate.payment_account}` : '',
    '',
    wording.tail,
    '',
    signature,
  ].filter((line, index, lines) => line !== '' || (index > 0 && lines[index - 1] !== '')).join('\n');
  const cell = 'border:1px solid #cbd5e1;padding:4px 8px';
  const html = `<div style="font-family:'Malgun Gothic',sans-serif;font-size:14px;line-height:1.6;color:#1e293b">
${preview ? `<p style="background:#fef3c7;padding:8px;border-radius:6px">${previewNote}</p>` : ''}
<p>${escapeHtml(candidate.tenant_name)}님, 안녕하세요.</p>
<p>${escapeHtml(wording.lead)}</p>
<p style="margin-bottom:4px">대상 호실: <strong>${escapeHtml(place)}</strong></p>
<table style="border-collapse:collapse;margin:0 0 8px">
<tr><th style="${cell};text-align:left">납부 대상 월</th><th style="${cell};text-align:left">납부기한</th><th style="${cell};text-align:right">미납액</th></tr>
${rows.map((row) => `<tr><td style="${cell}">${escapeHtml(row.month)}</td><td style="${cell}">${escapeHtml(row.due)}</td><td style="${cell};text-align:right">${escapeHtml(row.amount)}</td></tr>`).join('\n')}
<tr><th colspan="2" style="${cell};text-align:left">합계</th><th style="${cell};text-align:right">${escapeHtml(won(candidate.total))}</th></tr>
</table>
${candidate.payment_account ? `<p>입금 계좌: <strong>${escapeHtml(candidate.payment_account)}</strong></p>` : ''}
<p>${escapeHtml(wording.tail)}</p>
<p style="margin-top:20px;font-weight:bold">${escapeHtml(signature)}</p>
</div>`;
  return { subject, text, html };
}

/**
 * 납부일 전 안내 메일: 이번 달(또는 다음 달) 납부 금액·기한·입금 계좌를 미리 알린다.
 * 미납 안내와 같이 회사 이름으로 서명하고 서비스 안내 문구는 넣지 않는다.
 */
export function buildPreDueMail(candidate, { appUrl = '' } = {}) {
  const place = `${candidate.building_name} ${room(candidate.room_number)}`;
  const signature = cleanName(candidate.sender_name) || '임대인';
  const items = Array.isArray(candidate.items) && candidate.items.length
    ? candidate.items : [{ label: '월세·관리비', amount: candidate.amount }];
  const itemTotal = items.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const partlyPaid = itemTotal > Number(candidate.amount);
  const when = Number(candidate.days_left) === 0 ? '오늘' : `${candidate.days_left}일 뒤`;
  const portal = candidate.has_portal && appUrl ? `${appUrl}/tenant` : '';
  const subject = `[${place}] ${month(candidate.period_ym)}분 월세·관리비 납부 안내 (납부일 ${day(candidate.due_date)})`;
  const text = [
    `${candidate.tenant_name}님, 안녕하세요.`,
    '',
    `${month(candidate.period_ym)}분 월세·관리비 납부일이 ${when}(${day(candidate.due_date)})입니다. 납부 금액을 미리 안내드립니다.`,
    '',
    `대상 호실: ${place}`,
    ...items.map((item) => `· ${item.label}  ${won(item.amount)}`),
    partlyPaid ? `이미 입금하신 금액을 뺀 남은 금액: ${won(candidate.amount)}` : `합계 ${won(candidate.amount)}`,
    candidate.payment_account ? `입금 계좌: ${candidate.payment_account}` : '',
    portal ? `세입자 포털에서 납부 내역과 고지서를 볼 수 있습니다: ${portal}` : '',
    '',
    '이미 입금하셨다면 이 메일은 무시해 주세요.',
    '',
    signature,
  ].filter((line, index, lines) => line !== '' || (index > 0 && lines[index - 1] !== '')).join('\n');
  const cell = 'border:1px solid #cbd5e1;padding:4px 8px';
  const html = `<div style="font-family:'Malgun Gothic',sans-serif;font-size:14px;line-height:1.6;color:#1e293b">
<p>${escapeHtml(candidate.tenant_name)}님, 안녕하세요.</p>
<p>${escapeHtml(month(candidate.period_ym))}분 월세·관리비 납부일이 <strong>${escapeHtml(when)}(${escapeHtml(day(candidate.due_date))})</strong>입니다. 납부 금액을 미리 안내드립니다.</p>
<p style="margin-bottom:4px">대상 호실: <strong>${escapeHtml(place)}</strong></p>
<table style="border-collapse:collapse;margin:0 0 8px">
${items.map((item) => `<tr><td style="${cell}">${escapeHtml(item.label)}</td><td style="${cell};text-align:right">${escapeHtml(won(item.amount))}</td></tr>`).join('\n')}
<tr><th style="${cell};text-align:left">${partlyPaid ? '남은 금액' : '합계'}</th><th style="${cell};text-align:right">${escapeHtml(won(candidate.amount))}</th></tr>
</table>
${candidate.payment_account ? `<p>입금 계좌: <strong>${escapeHtml(candidate.payment_account)}</strong></p>` : ''}
${portal ? `<p><a href="${escapeHtml(portal)}">세입자 포털</a>에서 납부 내역과 고지서를 볼 수 있습니다.</p>` : ''}
<p>이미 입금하셨다면 이 메일은 무시해 주세요.</p>
<p style="margin-top:20px;font-weight:bold">${escapeHtml(signature)}</p>
</div>`;
  return { subject, text, html };
}

/** 계약 만료 안내: 만료일과 현재 조건을 알리고 갱신 또는 퇴거 의사를 회신해 달라고 요청한다. */
export function buildExpiryMail(candidate, { appUrl = '' } = {}) {
  const place = `${candidate.building_name} ${room(candidate.room_number)}`;
  const signature = cleanName(candidate.sender_name) || '임대인';
  const left = Number(candidate.days_left);
  const when = left <= 0 ? '오늘' : `${left}일 뒤`;
  const portal = candidate.has_portal && appUrl ? `${appUrl}/tenant` : '';
  const terms = [
    ['보증금', won(candidate.deposit ?? 0)],
    ...(Number(candidate.monthly_rent) > 0 ? [['월세', won(candidate.monthly_rent)]] : []),
    ...(Number(candidate.maintenance_fee) > 0 ? [['관리비', won(candidate.maintenance_fee)]] : []),
  ];
  const subject = `[${place}] 임대차 계약 만료 안내 (만료일 ${day(candidate.end_date)})`;
  const text = [
    `${candidate.tenant_name}님, 안녕하세요.`,
    '',
    `${place} 임대차 계약이 ${when}(${day(candidate.end_date)}) 만료됩니다.`,
    '',
    '현재 계약 조건',
    ...terms.map(([label, value]) => `· ${label}  ${value}`),
    '',
    '계약을 갱신(연장)하실지, 만료일에 퇴거하실지 이 메일에 답장으로 알려 주세요.',
    '갱신 조건은 답장을 받은 뒤 따로 안내드리겠습니다.',
    portal ? `세입자 포털에서 계약 내용을 볼 수 있습니다: ${portal}` : '',
    '',
    signature,
  ].filter((line, index, lines) => line !== '' || (index > 0 && lines[index - 1] !== '')).join('\n');
  const cell = 'border:1px solid #cbd5e1;padding:4px 8px';
  const html = `<div style="font-family:'Malgun Gothic',sans-serif;font-size:14px;line-height:1.6;color:#1e293b">
<p>${escapeHtml(candidate.tenant_name)}님, 안녕하세요.</p>
<p><strong>${escapeHtml(place)}</strong> 임대차 계약이 <strong>${escapeHtml(when)}(${escapeHtml(day(candidate.end_date))})</strong> 만료됩니다.</p>
<p style="margin-bottom:4px">현재 계약 조건</p>
<table style="border-collapse:collapse;margin:0 0 8px">
${terms.map(([label, value]) => `<tr><td style="${cell}">${escapeHtml(label)}</td><td style="${cell};text-align:right">${escapeHtml(value)}</td></tr>`).join('\n')}
</table>
<p>계약을 <strong>갱신(연장)</strong>하실지, 만료일에 <strong>퇴거</strong>하실지 이 메일에 답장으로 알려 주세요.<br>갱신 조건은 답장을 받은 뒤 따로 안내드리겠습니다.</p>
${portal ? `<p><a href="${escapeHtml(portal)}">세입자 포털</a>에서 계약 내용을 볼 수 있습니다.</p>` : ''}
<p style="margin-top:20px;font-weight:bold">${escapeHtml(signature)}</p>
</div>`;
  return { subject, text, html };
}

function describeMailError(error) {
  if (error?.code === 'EAUTH' || error?.responseCode === 535) return '서비스 메일 서버 인증에 실패했습니다. 운영자에게 문의해 주세요.';
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS'].includes(error?.code)) return '서비스 메일 서버에 연결하지 못했습니다. 다음 실행 때 확인해 주세요.';
  if (error?.responseCode >= 500 && error?.responseCode < 600) return `받는 쪽 메일 서버가 발송을 거절했습니다. (${error.responseCode}) 세입자 이메일 주소를 확인해 주세요.`;
  return '메일을 보내지 못했습니다.';
}

const previewSample = (identity) => ({
  building_name: '행복빌라', room_number: '101', tenant_name: '홍길동', step: 1, step_count: 3,
  items: [{ period_ym: '2026-10', due_date: '2026-10-05', amount: 550000 }], total: 550000,
  payment_account: '○○은행 123-456-789 (예금주 임대인)',
  sender_name: identity.effective_sender_name || identity.sender_name || '임대인',
});

export function createArrearsReminders({ restOrigin, serviceToken, mailConfig, appUrl = '', createTransport = transportFor, callDatabase, now = () => new Date() }) {
  let queue = Promise.resolve();
  const previews = new Map();
  const teamNotices = new Map();

  async function db(name, body) {
    if (callDatabase) return callDatabase(name, body);
    const response = await fetch(`${restOrigin}/rpc/${name}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${serviceToken()}` },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`Database call ${name} failed (${response.status})`);
    return data;
  }

  async function send(to, replyTo, senderName, mail) {
    const name = cleanName(senderName) || '임대인';
    await createTransport(mailConfig).sendMail({
      from: { name, address: mailConfig.from }, to,
      ...(emailPattern.test(replyTo ?? '') ? { replyTo } : {}),
      subject: mail.subject, text: mail.text, html: mail.html,
    });
  }

  async function runNow({ owner = null, respectStartHour = true } = {}) {
    const due = await db('due_arrears_reminders', { p_owner: owner, p_respect_start_hour: respectStartHour });
    const summary = { notices: 0, emailed: 0, failed: 0, pushed: 0, noEmail: 0, noChannel: 0 };
    for (const candidate of Array.isArray(due) ? due : []) {
      const email = mailConfig && emailPattern.test(candidate.tenant_email ?? '') ? candidate.tenant_email : '';
      // 보낼 수단이 하나도 없으면 기록하지 않는다. 세입자 이메일이나 포털 연결이 생기면 그때 보낸다.
      if (!email && !candidate.tenant_id) { summary.noChannel += 1; continue; }
      const id = await db('claim_arrears_reminder', {
        p_contract: candidate.contract_id, p_anchor: candidate.anchor_period, p_step: candidate.step,
        p_total: candidate.total, p_items: candidate.items, p_email: email,
      });
      if (!id) continue;
      summary.notices += 1;
      if (candidate.tenant_id) summary.pushed += 1;
      // 하루 발송 한도를 넘었으면 DB가 이메일을 꺼 둔다.
      if (!email || !(await db('arrears_reminder_email_pending', { p_id: id }))) { summary.noEmail += 1; continue; }
      try {
        await send(email, candidate.reply_to, candidate.sender_name, buildReminderMail(candidate));
        await db('finish_arrears_reminder', { p_id: id, p_email_status: 'sent', p_error: '' });
        summary.emailed += 1;
      } catch (error) {
        await db('finish_arrears_reminder', { p_id: id, p_email_status: 'failed', p_error: describeMailError(error) }).catch(() => undefined);
        summary.failed += 1;
      }
    }
    // 납부일 전 안내(이메일만). 메일 설정이 없으면 대상만 남기지 않고 건너뛴다.
    summary.preDue = 0;
    summary.preDueFailed = 0;
    if (mailConfig) {
      const upcoming = await db('due_pre_due_notices', { p_owner: owner, p_respect_start_hour: respectStartHour });
      for (const candidate of Array.isArray(upcoming) ? upcoming : []) {
        if (!emailPattern.test(candidate.tenant_email ?? '')) continue;
        const id = await db('claim_pre_due_notice', {
          p_contract: candidate.contract_id, p_period: candidate.period_ym, p_due: candidate.due_date,
          p_amount: candidate.amount, p_items: candidate.items ?? [], p_email: candidate.tenant_email,
        });
        if (!id || !(await db('pre_due_notice_email_pending', { p_id: id }))) continue;
        try {
          await send(candidate.tenant_email, candidate.reply_to, candidate.sender_name, buildPreDueMail(candidate, { appUrl }));
          await db('finish_pre_due_notice', { p_id: id, p_email_status: 'sent', p_error: '' });
          summary.preDue += 1;
        } catch (error) {
          await db('finish_pre_due_notice', { p_id: id, p_email_status: 'failed', p_error: describeMailError(error) }).catch(() => undefined);
          summary.preDueFailed += 1;
        }
      }
    }
    // 계약 만료 안내(이메일만, 프로): 만료일 N일 전에 갱신 의사를 묻는다. 같은 만료일에는 한 번만 보낸다.
    summary.expiry = 0;
    summary.expiryFailed = 0;
    if (mailConfig) {
      const ending = await db('due_lease_expiry_notices', { p_owner: owner, p_respect_start_hour: respectStartHour });
      for (const candidate of Array.isArray(ending) ? ending : []) {
        if (!emailPattern.test(candidate.tenant_email ?? '')) continue;
        const id = await db('claim_lease_expiry_notice', { p_contract: candidate.contract_id, p_end: candidate.end_date, p_email: candidate.tenant_email });
        if (!id || !(await db('lease_expiry_notice_email_pending', { p_id: id }))) continue;
        try {
          await send(candidate.tenant_email, candidate.reply_to, candidate.sender_name, buildExpiryMail(candidate, { appUrl }));
          await db('finish_lease_expiry_notice', { p_id: id, p_email_status: 'sent', p_error: '' });
          summary.expiry += 1;
        } catch (error) {
          await db('finish_lease_expiry_notice', { p_id: id, p_email_status: 'failed', p_error: describeMailError(error) }).catch(() => undefined);
          summary.expiryFailed += 1;
        }
      }
    }
    return summary;
  }

  return {
    status() {
      return mailConfig ? { mailReady: true, from: mailConfig.from } : { mailReady: false };
    },
    /** 한 번에 하나씩만 실행한다(예약 실행과 화면의 '지금 보내기'가 겹쳐도 중복 발송하지 않음). */
    run(options) {
      const job = queue.then(() => runNow(options));
      queue = job.catch(() => undefined);
      return job;
    },
    /** 임대인 본인(답장 받을 주소)에게 예시 안내 메일을 보낸다. 하루 몇 번으로 제한한다. */
    async sendPreview(owner, identity) {
      if (!mailConfig) throw new ReminderError(503, '서비스 메일 발송이 아직 준비되지 않았습니다. 운영자에게 문의해 주세요.');
      const to = identity?.effective_reply_to;
      if (!emailPattern.test(to ?? '')) throw new ReminderError(400, '미리보기를 받을 이메일 주소가 없습니다. 답장 받을 이메일을 먼저 저장해 주세요.');
      const today = now().toISOString().slice(0, 10);
      const used = previews.get(owner);
      const count = used?.day === today ? used.count : 0;
      if (count >= PREVIEW_LIMIT_PER_DAY) throw new ReminderError(429, `미리보기는 하루 ${PREVIEW_LIMIT_PER_DAY}번까지 받을 수 있습니다.`);
      const sample = previewSample(identity);
      try {
        await send(to, to, sample.sender_name, buildReminderMail(sample, { preview: true }));
      } catch (error) {
        throw new ReminderError(502, describeMailError(error));
      }
      previews.set(owner, { day: today, count: count + 1 });
      return { sentTo: to };
    },
    /** 대표가 팀원을 추가하면 그 이메일로 가입·로그인 안내를 보낸다. 메일 설정이 없으면 보내지 않는다(대표가 직접 알림). */
    async notifyTeamMember(owner, { to, companyName, roleLabel, appUrl }) {
      if (!mailConfig) return { sent: false, reason: 'mail-off' };
      if (!emailPattern.test(to ?? '')) throw new ReminderError(400, '팀원 이메일 주소를 확인해 주세요.');
      const today = now().toISOString().slice(0, 10);
      const used = teamNotices.get(owner);
      const count = used?.day === today ? used.count : 0;
      if (count >= TEAM_NOTICE_LIMIT_PER_DAY) throw new ReminderError(429, `팀원 안내 메일은 하루 ${TEAM_NOTICE_LIMIT_PER_DAY}통까지 보낼 수 있습니다.`);
      const company = cleanName(companyName) || '임대 회사';
      const role = cleanName(roleLabel);
      const link = `${appUrl}/signup`;
      const text = [
        `${company}에서 하우스매니저 팀원으로 등록했습니다${role ? ` (역할: ${role})` : ''}.`,
        '',
        `이 이메일 주소(${to})로 하우스매니저에 회원가입하고 이메일 인증을 마친 뒤 로그인하면 바로 팀원으로 일할 수 있습니다.`,
        '이미 이 이메일로 가입했다면 로그인만 하시면 됩니다.',
        '',
        `회원가입: ${link}`,
        '',
        `본인과 관계없는 메일이면 무시하셔도 됩니다. 문의는 ${company}에 해 주세요.`,
      ].join('\n');
      const html = `<div style="font-family:'Apple SD Gothic Neo','Malgun Gothic',sans-serif;line-height:1.6;color:#111827;max-width:520px">
<p style="font-size:13px;color:#2563eb;font-weight:bold;margin:0 0 4px">하우스매니저</p>
<h1 style="font-size:19px;margin:0 0 14px">${escapeHtml(company)}의 팀원으로 등록되었습니다</h1>
<p>${role ? `역할: <strong>${escapeHtml(role)}</strong><br>` : ''}이 이메일 주소(${escapeHtml(to)})로 회원가입하고 이메일 인증을 마친 뒤 로그인하면 바로 팀원으로 일할 수 있습니다. 이미 가입했다면 로그인만 하시면 됩니다.</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:11px 18px;background:#2563eb;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold">회원가입하기</a></p>
<p style="font-size:13px;color:#6b7280">본인과 관계없는 메일이면 무시하셔도 됩니다. 문의는 ${escapeHtml(company)}에 해 주세요.</p></div>`;
      try {
        await send(to, '', company, { subject: `[하우스매니저] ${company} 팀원으로 등록되었습니다`, text, html });
      } catch (error) {
        throw new ReminderError(502, describeMailError(error));
      }
      teamNotices.set(owner, { day: today, count: count + 1 });
      return { sent: true };
    },
  };
}
