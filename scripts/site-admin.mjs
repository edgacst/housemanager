import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function changeAccess() {
  const [action, address, ...extra] = process.argv.slice(2);
  const email = address?.trim();
  if (!['grant', 'revoke'].includes(action) || !email || !/^[^\s@]+@[^\s@]+$/.test(email) || extra.length) {
    throw new Error('사용법: npm run admin:access -- grant 또는 revoke 뒤에 가입한 이메일을 입력하세요.');
  }
  // 운영 서버는 환경 변수(HOUSEMANAGER_DB_ADMIN_PASSWORD 등), 로컬 개발은 .housemanager-local/secrets.json을 쓴다.
  const admin = process.env.HOUSEMANAGER_DB_ADMIN_PASSWORD
    || JSON.parse(readFileSync(new URL('../.housemanager-local/secrets.json', import.meta.url), 'utf8')).admin;
  if (!/^[0-9a-f]{64}$/.test(admin ?? '')) throw new Error('데이터베이스 연결 설정을 확인해 주세요.');

  const encodedEmail = Buffer.from(email, 'utf8').toString('base64');
  const eligible = action === 'grant' ? `AND email_confirmed_at IS NOT NULL AND deleted_at IS NULL
    AND COALESCE(raw_app_meta_data ->> 'managed_tenant', 'false') <> 'true'` : '';
  const change = action === 'grant'
    ? 'INSERT INTO public.site_admins (user_id) SELECT id FROM target ON CONFLICT (user_id) DO NOTHING RETURNING user_id'
    : 'DELETE FROM public.site_admins WHERE user_id IN (SELECT id FROM target) RETURNING user_id';
  const sql = `WITH matches AS (
    SELECT id FROM auth.users
    WHERE lower(email) = lower(convert_from(decode('${encodedEmail}', 'base64'), 'UTF8'))
  ), target AS (
    SELECT id FROM auth.users WHERE id IN (SELECT id FROM matches) AND (SELECT count(*) FROM matches) = 1 ${eligible}
  ), changed AS (${change})
  SELECT count(*) FROM target;`;

  const pgBin = process.env.HOUSEMANAGER_PG_BIN ?? 'C:/Program Files/PostgreSQL/18/bin';
  const host = process.env.HOUSEMANAGER_DB_HOST || '127.0.0.1';
  const port = process.env.HOUSEMANAGER_DB_PORT || '45432';
  const result = spawnSync(join(pgBin, process.platform === 'win32' ? 'psql.exe' : 'psql'), ['-XqAtw', '-v', 'ON_ERROR_STOP=1', '-h', host, '-p', port, '-U', 'postgres', '-d', 'postgres'], {
    input: sql, encoding: 'utf8', timeout: 10000, windowsHide: true,
    env: { ...process.env, PGPASSWORD: admin, PGCLIENTENCODING: 'UTF8', PGOPTIONS: '' },
  });
  if (result.status !== 0) throw new Error('서버(DB)가 실행 중이고 마이그레이션이 적용되었는지 확인해 주세요.');
  if (result.stdout.trim() !== '1') throw new Error('이메일과 일치하는 변경 가능 계정 한 개를 찾지 못했습니다.');
  console.log(action === 'grant' ? '운영 관리자 권한이 설정되었습니다.' : '운영 관리자 권한이 해제되었습니다.');
}

try {
  changeAccess();
} catch (error) {
  console.error(error instanceof Error ? error.message : '운영 관리자 권한을 변경하지 못했습니다.');
  process.exitCode = 1;
}
