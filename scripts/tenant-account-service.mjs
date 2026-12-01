import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { LocalRestoreError } from './local-backup.mjs';
import { ReminderError } from './arrears-reminders.mjs';

const pathPrefix = '/local/v1/tenant-accounts/';
const backupPath = '/local/v1/site-backup';
const restorePath = `${backupPath}/restore`;
const restoreStatusPath = `${restorePath}/status`;
const reminderStatusPath = '/local/v1/reminders/status';
const reminderPreviewPath = '/local/v1/reminders/preview';
const reminderRunPath = '/local/v1/reminders/run';
const teamNoticePath = '/local/v1/reminders/team-notice';
const teamRoleLabels = { admin: '관리자', cashier: '수납 담당', accountant: '경리', viewer: '조회 전용' };
const usernamePattern = /^[a-z0-9][a-z0-9._-]{3,31}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function generatePassword() {
  return randomBytes(18).toString('base64url');
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new RequestError(415, 'JSON 요청이 필요합니다.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 4096) throw new RequestError(413, '요청 크기가 너무 큽니다.');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid body');
    return data;
  } catch {
    throw new RequestError(400, '요청 내용을 확인해 주세요.');
  }
}

function send(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(data));
}

export function createTenantAccountService({ authOrigin, restOrigin, appOrigin, serviceToken, backup, listBackups, restore, reminders, maintenance = () => false }) {
  const browserOrigins = new Set([appOrigin, appOrigin.replace('127.0.0.1', 'localhost')]);
  const loginAttempts = new Map();
  let windowStart = 0;
  let loginCount = 0;
  let backingUp = false;
  let restoreJob;

  async function call(url, method, body, bearer) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (bearer) headers.Authorization = bearer;
    const response = await fetch(url, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    return { ok: response.ok, data: await response.json().catch(() => null), status: response.status };
  }

  function admin(path, method, body) {
    return call(`${authOrigin}/admin/users${path}`, method, body, `Bearer ${serviceToken()}`);
  }

  function db(name, body) {
    return call(`${restOrigin}/rpc/${name}`, 'POST', body, `Bearer ${serviceToken()}`);
  }

  function requireDatabaseSuccess(result) {
    if (result.ok) return result.data;
    if (result.data?.code === '42501') throw new RequestError(403, '이 계약에 접근할 권한이 없습니다.');
    if (result.data?.code === '23505') throw new RequestError(409, '이미 사용 중인 아이디이거나 계약에 연결된 계정이 있습니다.');
    if (result.data?.code === 'P0001') throw new RequestError(409, result.data.message);
    throw new RequestError(503, '계정 정보를 확인하지 못했습니다. 다시 시도해 주세요.');
  }

  async function getLandlord(bearer) {
    if (typeof bearer !== 'string' || !/^Bearer [\w.-]+$/i.test(bearer)) throw new RequestError(401, '임대인 계정으로 로그인해 주세요.');
    const { ok, data } = await call(`${authOrigin}/user`, 'GET', undefined, bearer);
    if (!ok || !uuidPattern.test(data?.id ?? '') || data.app_metadata?.managed_tenant === true) {
      throw new RequestError(401, '임대인 계정으로 로그인해 주세요.');
    }
    return data.id;
  }

  function requireOrigin(request) {
    if (request.headers.origin && !browserOrigins.has(request.headers.origin)) throw new RequestError(403, '이 주소에서 요청할 수 없습니다.');
  }

  async function requireSiteAdmin(request) {
    requireOrigin(request);
    const bearer = request.headers.authorization;
    if (typeof bearer !== 'string' || !/^Bearer [\w.-]+$/i.test(bearer)) throw new RequestError(401, '운영 관리자 계정으로 로그인해 주세요.');
    const authority = await call(`${restOrigin}/rpc/is_site_admin`, 'POST', {}, bearer);
    if (!authority.ok || authority.data !== true) throw new RequestError(403, '운영 관리자 권한이 필요합니다.');
    return bearer;
  }

  function requireBackupIdle() {
    if (backingUp || restoreJob?.state === 'running') {
      throw new RequestError(409, '다른 백업 또는 복원이 진행 중입니다.');
    }
  }

  async function login(username, password) {
    const now = Date.now();
    if (now - windowStart >= 60_000) {
      windowStart = now;
      loginCount = 0;
      loginAttempts.clear();
    }
    const attempts = loginAttempts.get(username) ?? 0;
    if (loginCount >= 180 || attempts >= 10) throw new RequestError(429, '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.');
    loginCount += 1;
    loginAttempts.set(username, attempts + 1);
    const email = requireDatabaseSuccess(await db('tenant_account_login_identity', { p_username: username }));
    const { ok, data, status } = await call(`${authOrigin}/token?grant_type=password`, 'POST', {
      email: email ?? 'unknown-account@tenant.housemanager.invalid', password,
    });
    if (status === 429) throw new RequestError(429, '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.');
    if (!email || !ok || typeof data?.access_token !== 'string' || typeof data.refresh_token !== 'string') {
      throw new RequestError(401, '아이디 또는 비밀번호가 올바르지 않습니다.');
    }
    loginAttempts.delete(username);
    return { access_token: data.access_token, refresh_token: data.refresh_token };
  }

  async function issue(target) {
    const username = `hm-${randomBytes(8).toString('hex')}`;
    const password = generatePassword();
    requireDatabaseSuccess(await db('tenant_account_owner_target', { ...target, p_username: username }));
    const email = `${randomUUID()}@tenant.housemanager.invalid`;
    const { ok, data } = await admin('', 'POST', {
      email, password, email_confirm: true,
      app_metadata: { managed_tenant: true, managed_contract: target.p_contract, managed_username: username },
      user_metadata: { portal_role: 'tenant' },
    });
    if (!ok || !uuidPattern.test(data?.id ?? '')) throw new RequestError(503, '세입자 계정을 만들지 못했습니다. 다시 시도해 주세요.');
    const linked = await db('tenant_account_bind', { ...target, p_username: username, p_tenant: data.id });
    if (!linked.ok && ['42501', '23505', 'P0001', '23503'].includes(linked.data?.code)) {
      // PostgreSQL rejected and rolled back the link, so only this new unused Auth user can be discarded.
      await admin(`/${data.id}`, 'DELETE').catch(() => null);
    }
    requireDatabaseSuccess(linked);
    return { username, password };
  }

  return createServer({ requestTimeout: 15_000 }, async (request, response) => {
    try {
      if (request.url === backupPath && request.method === 'GET' && listBackups) {
        await requireSiteAdmin(request);
        return send(response, 200, await listBackups());
      }
      if (request.url === restorePath && request.method === 'POST' && restore) {
        const bearer = await requireSiteAdmin(request);
        const { filename } = await readJson(request);
        const actor = await getLandlord(bearer);
        requireBackupIdle();
        const progressToken = randomBytes(32).toString('base64url');
        const job = { token: progressToken, progress: 5, state: 'running', message: '복원할 백업을 확인하고 있습니다.' };
        restoreJob = job;
        send(response, 202, { progressToken });
        void Promise.resolve().then(async () => {
          try {
            const result = await restore(filename, actor, (progress, message) => Object.assign(job, { progress, message }));
            Object.assign(job, { progress: 100, state: 'completed', message: '복원이 완료되었습니다.', ...result });
          } catch (error) {
            Object.assign(job, { state: 'failed', message: error instanceof LocalRestoreError
              ? error.message : '복원을 완료하지 못했습니다. 백업 파일과 로컬 서버 상태를 확인해 주세요.' });
            if (!(error instanceof LocalRestoreError)) console.error('Local restore failed:', error.code ?? error.name);
          }
        });
        return;
      }
      if (request.url === restoreStatusPath && request.method === 'GET' && restore) {
        requireOrigin(request);
        if (!restoreJob || request.headers.authorization !== `Bearer ${restoreJob.token}`) {
          throw new RequestError(404, '복원 진행 상태를 찾을 수 없습니다.');
        }
        const { progress, state, message, safetyBackup } = restoreJob;
        return send(response, 200, { progress, state, message, safetyBackup });
      }
      if (request.url === backupPath && request.method === 'POST' && backup) {
        await requireSiteAdmin(request);
        requireBackupIdle();
        backingUp = true;
        try {
          return send(response, 201, await backup());
        } catch {
          throw new RequestError(503, '백업을 저장하지 못했습니다. PostgreSQL 실행 상태와 저장 공간을 확인해 주세요.');
        } finally {
          backingUp = false;
        }
      }
      if (reminders && [reminderStatusPath, reminderPreviewPath, reminderRunPath, teamNoticePath].includes(request.url ?? '')) {
        requireOrigin(request);
        if (maintenance()) throw new RequestError(503, '데이터 복원 중입니다. 완료 후 다시 시도해 주세요.');
        const owner = await getLandlord(request.headers.authorization);
        try {
          if (request.url === reminderStatusPath && request.method === 'GET') return send(response, 200, reminders.status());
          // 팀원은 회사(대표) 자료로 동작한다. 회사 전체에 보내는 일은 대표 또는 모든 건물의 수납 권한이 있는 팀원만 한다.
          const team = await call(`${restOrigin}/rpc/my_team_context`, 'POST', {}, request.headers.authorization);
          if (!team.ok || !team.data?.owner_id) throw new RequestError(503, '계정 정보를 확인하지 못했습니다. 다시 시도해 주세요.');
          const member = team.data.is_member === true;
          if (request.url === reminderPreviewPath && request.method === 'POST' && member) {
            throw new RequestError(403, '미리보기 메일은 대표 계정에서 받을 수 있습니다.');
          }
          if (request.url === reminderRunPath && request.method === 'POST' && member
            && !(team.data.all_buildings === true && Array.isArray(team.data.permissions) && team.data.permissions.includes('payments'))) {
            throw new RequestError(403, '모든 건물의 수납 권한이 있는 계정만 지금 보내기를 할 수 있습니다.');
          }
          if (request.url === reminderPreviewPath && request.method === 'POST') {
            // 받는 주소는 로그인한 임대인 자신의 답장 주소(기본: 로그인 이메일)로만 보낸다.
            const identity = await call(`${restOrigin}/rpc/owner_reminder_identity`, 'POST', {}, request.headers.authorization);
            if (!identity.ok) throw new RequestError(503, '계정 정보를 확인하지 못했습니다. 다시 시도해 주세요.');
            return send(response, 200, await reminders.sendPreview(owner, identity.data));
          }
          if (request.url === reminderRunPath && request.method === 'POST') return send(response, 200, await reminders.run({ owner: team.data.owner_id, respectStartHour: false }));
          if (request.url === teamNoticePath && request.method === 'POST') {
            // 대표가 방금 추가한(대기 중인) 이메일에만 보낸다. 아무 주소로나 메일을 보내는 통로가 되지 않게 한다.
            if (member) throw new RequestError(403, '팀원 안내 메일은 대표 계정에서 보낼 수 있습니다.');
            const { email } = await readJson(request);
            const target = String(email ?? '').trim().toLowerCase();
            const overview = await call(`${restOrigin}/rpc/owner_team`, 'POST', {}, request.headers.authorization);
            const invite = overview.ok ? overview.data?.invites?.find((item) => item.email === target) : null;
            if (!invite) throw new RequestError(404, '대기 중인 팀원 등록을 찾을 수 없습니다.');
            return send(response, 200, await reminders.notifyTeamMember(owner, {
              to: target, companyName: team.data.company_name, roleLabel: teamRoleLabels[invite.role], appUrl: appOrigin,
            }));
          }
        } catch (error) {
          if (error instanceof ReminderError) throw new RequestError(error.status, error.message);
          if (error instanceof RequestError) throw error;
          throw new RequestError(503, '미납 안내를 처리하지 못했습니다. 로컬 서버 상태를 확인해 주세요.');
        }
        throw new RequestError(405, '지원하지 않는 요청입니다.');
      }
      const operation = request.url?.startsWith(pathPrefix) ? request.url.slice(pathPrefix.length) : '';
      if (request.method !== 'POST' || !['login', 'issue', 'reset'].includes(operation)) throw new RequestError(404, '요청 경로를 찾을 수 없습니다.');
      requireOrigin(request);
      if (maintenance()) throw new RequestError(503, '데이터 복원 중입니다. 완료 후 다시 시도해 주세요.');
      const data = await readJson(request);
      if (operation === 'login') {
        const username = typeof data.username === 'string' ? data.username.trim().toLowerCase() : '';
        if (!usernamePattern.test(username) || typeof data.password !== 'string' || !data.password || Buffer.byteLength(data.password) > 72) {
          throw new RequestError(400, '아이디 또는 비밀번호가 올바르지 않습니다.');
        }
        return send(response, 200, await login(username, data.password));
      }
      const actor = await getLandlord(request.headers.authorization);
      if (typeof data.contractId !== 'string' || !uuidPattern.test(data.contractId)) throw new RequestError(400, '계약을 확인해 주세요.');
      const target = { p_actor: actor, p_contract: data.contractId };
      if (operation === 'issue') return send(response, 201, await issue(target));
      const id = requireDatabaseSuccess(await db('tenant_account_owner_target', { ...target, p_username: null }));
      if (!uuidPattern.test(id ?? '')) throw new RequestError(409, '발급받은 세입자 계정을 찾을 수 없습니다.');
      const password = generatePassword();
      const reset = await admin(`/${id}`, 'PUT', { password });
      if (!reset.ok) throw new RequestError(503, '비밀번호를 변경하지 못했습니다. 다시 시도해 주세요.');
      send(response, 200, { password });
    } catch (error) {
      if (!response.destroyed) {
        if (error instanceof RequestError) send(response, error.status, { message: error.message });
        else send(response, 503, { message: '계정 서비스에 연결하지 못했습니다. 다시 시도해 주세요.' });
      }
    }
  });
}
