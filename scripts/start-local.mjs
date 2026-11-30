import { spawn, spawnSync } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createTenantAccountService } from './tenant-account-service.mjs';
import { createArrearsReminders, loadMailServerConfig } from './arrears-reminders.mjs';
import { loadPushKeys, startDevicePush } from './device-push.mjs';
import {
  createLocalBackup, discardRestoreDatabase, listLocalBackups, LocalRestoreError, replaceLocalDatabase, restoreSavedLocalBackup,
} from './local-backup.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const local = join(root, '.housemanager-local');
const runtime = join(local, 'runtime');
const data = join(local, 'data');
const configPath = join(local, 'secrets.json');
const pg = process.env.HOUSEMANAGER_PG_BIN ?? 'C:/Program Files/PostgreSQL/18/bin';
const host = '127.0.0.1';
const dbPort = 45432;
const webPort = 4173;
const authPort = 45433;
const apiPort = 45434;
const tenantAccountPort = 45435;
const appUrl = `http://${host}:${webPort}`;
const pgctl = join(pg, 'pg_ctl.exe');
const authBin = join(runtime, 'gotrue.exe');
const restBin = join(runtime, 'postgrest', 'postgrest.exe');
const authMigrations = join(runtime, 'supabase-auth', 'migrations');
const migrations = join(root, 'supabase', 'migrations');
const children = new Set();
const ignoredExits = new Set();
let invoiceTimer;
let tenantAccounts;
let stopDevicePush;
let startedDb = false;
let stopping = false;

function run(exe, args, options = {}) {
  const result = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr?.trim() || `Command failed: ${exe}`);
  return result.stdout?.trim();
}

function start(exe, args, env, optional = false) {
  const child = spawn(exe, args, { cwd: root, env: { ...process.env, ...env }, windowsHide: true, stdio: 'inherit' });
  children.add(child);
  if (optional) ignoredExits.add(child);
  child.once('error', (error) => {
    console.error(error.message);
    if (!ignoredExits.has(child)) stop(1);
  });
  child.once('close', (code) => {
    children.delete(child);
    if (!ignoredExits.delete(child)) stop(code ?? 1);
  });
  return child;
}

function stopDatabaseProcess(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  ignoredExits.add(child);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Local database service did not stop.')), 10000);
    child.once('close', () => { clearTimeout(timer); resolve(); });
    child.kill();
  });
}

function stop(code) {
  if (stopping) return;
  stopping = true;
  clearInterval(invoiceTimer);
  stopDevicePush?.();
  tenantAccounts?.closeAllConnections();
  tenantAccounts?.close();
  for (const child of children) child.kill();
  if (startedDb) spawnSync(pgctl, ['-D', data, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', windowsHide: true });
  process.exitCode = code;
}

async function checkPort(port) {
  const socket = createServer();
  await new Promise((resolve, reject) => {
    socket.once('error', () => reject(new Error(`Local port ${port} is already in use.`)));
    socket.listen(port, host, () => socket.close(resolve));
  });
}

async function waitFor(url, headers, child) {
  for (let attempt = 0; attempt < 60 && !stopping; attempt += 1) {
    if (child && (!child.pid || child.exitCode !== null || child.signalCode !== null)) break;
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
    } catch {
      // The process can be alive before it starts accepting connections.
    }
    await delay(500);
  }
  throw new Error(`Local service did not become ready: ${url}`);
}

function token(secret, role = 'anon', expiresAt) {
  const header = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url');
  const payload = Buffer.from(JSON.stringify({ role, iss: 'housemanager-local', exp: expiresAt })).toString('base64url');
  const input = `${header}.${payload}`;
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`;
}

async function main() {
  for (const file of [pgctl, authBin, restBin, authMigrations]) {
    if (!existsSync(file)) throw new Error(`Missing local runtime: ${file}. Run npm run setup:local first.`);
  }
  await Promise.all([webPort, authPort, apiPort, tenantAccountPort].map(checkPort));
  mkdirSync(local, { recursive: true });
  if (!existsSync(configPath)) {
    if (existsSync(join(data, 'PG_VERSION'))) throw new Error('Local database exists but secrets.json is missing.');
    const secret = () => randomBytes(32).toString('hex');
    writeFileSync(configPath, JSON.stringify({ admin: secret(), rest: secret(), jwt: secret() }), { flag: 'wx', mode: 0o600 });
  }
  const keys = JSON.parse(readFileSync(configPath, 'utf8'));
  if (!['admin', 'rest', 'jwt'].every((key) => /^[0-9a-f]{64}$/.test(keys[key] ?? ''))) {
    throw new Error('Local secrets.json is invalid.');
  }

  if (!existsSync(join(data, 'PG_VERSION'))) {
    const passwordFile = join(local, 'init-password');
    writeFileSync(passwordFile, keys.admin, { mode: 0o600 });
    try {
      run(join(pg, 'initdb.exe'), ['-D', data, '-U', 'postgres', '-A', 'scram-sha-256', '--no-locale', '-E', 'UTF8', `--pwfile=${passwordFile}`]);
    } finally {
      unlinkSync(passwordFile);
    }
  }
  const dbStatus = spawnSync(pgctl, ['-D', data, 'status'], { stdio: 'ignore', windowsHide: true }).status;
  if (dbStatus !== 0) {
    await checkPort(dbPort);
    run(pgctl, ['-D', data, '-l', join(local, 'postgres.log'), '-o', `-h ${host} -p ${dbPort}`, '-w', 'start'], { stdio: 'ignore' });
    startedDb = true;
  }
  const dbUrl = (user, password) => `postgres://${user}:${password}@${host}:${dbPort}/postgres?sslmode=disable`;
  const psql = (sql, timeout, database = 'postgres') => run(join(pg, 'psql.exe'),
    ['-XqAt', '-w', '-v', 'ON_ERROR_STOP=1', '-h', host, '-p', String(dbPort), '-U', 'postgres', '-d', database],
    { input: sql, timeout, env: { ...process.env, PGPASSWORD: keys.admin, PGCLIENTENCODING: 'UTF8', PGOPTIONS: '' } });

  psql(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator LOGIN NOINHERIT; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN NOINHERIT; END IF;
    END
    $$;
    ALTER ROLE authenticator PASSWORD '${keys.rest}';
    GRANT anon, authenticated, service_role TO authenticator;
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE SCHEMA IF NOT EXISTS housemanager_local;
    CREATE TABLE IF NOT EXISTS housemanager_local.migrations (filename text PRIMARY KEY);
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
    $$;
    GRANT USAGE ON SCHEMA auth TO authenticated;
  `);

  const authEnv = {
    DATABASE_URL: `${dbUrl('postgres', keys.admin)}&search_path=auth`, DB_NAMESPACE: 'auth', GOTRUE_DB_DRIVER: 'postgres',
    GOTRUE_DB_MIGRATIONS_PATH: authMigrations, API_EXTERNAL_URL: `${appUrl}/auth/v1`, GOTRUE_SITE_URL: appUrl,
    GOTRUE_API_HOST: host, PORT: String(authPort), GOTRUE_EXTERNAL_EMAIL_ENABLED: 'true', GOTRUE_MAILER_AUTOCONFIRM: 'true',
    GOTRUE_JWT_SECRET: keys.jwt, GOTRUE_JWT_AUD: 'authenticated', GOTRUE_JWT_DEFAULT_GROUP_NAME: 'authenticated',
    GOTRUE_LOG_LEVEL: 'warn',
  };
  const restEnv = {
    PGRST_DB_URI: dbUrl('authenticator', keys.rest), PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon',
    PGRST_SERVER_HOST: host, PGRST_SERVER_PORT: String(apiPort), PGRST_JWT_SECRET: keys.jwt,
    [Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'Path']: `${pg}${delimiter}${process.env.Path ?? process.env.PATH ?? ''}`,
  };
  const authOrigin = `http://${host}:${authPort}`;
  const restOrigin = `http://${host}:${apiPort}`;
  const serviceToken = () => token(keys.jwt, 'service_role', Math.floor(Date.now() / 1000) + 60);
  let databaseServices = [];
  let databaseMaintenance = false;

  function applyMigrations(database = 'postgres') {
    const applied = new Set(psql('SELECT filename FROM housemanager_local.migrations;', undefined, database)?.split(/\r?\n/) ?? []);
    for (const filename of readdirSync(migrations).filter((name) => /^\d+_[a-z0-9_]+\.sql$/.test(name)).sort()) {
      if (applied.has(filename)) continue;
      const source = readFileSync(join(migrations, filename), 'utf8').trim();
      const sql = /^BEGIN;[\s\S]*COMMIT;$/i.test(source)
        ? source.replace(/^BEGIN;|COMMIT;$/gi, '')
        : source;
      psql(`BEGIN;\n${sql}\nINSERT INTO housemanager_local.migrations VALUES ('${filename}');\nCOMMIT;`, undefined, database);
      console.log(`Applied local migration: ${filename}`);
    }
  }

  async function startDatabaseServices(beforeApi) {
    const auth = start(authBin, [], authEnv, true);
    databaseServices.push(auth);
    await waitFor(`${authOrigin}/health`, undefined, auth);
    beforeApi?.();
    const api = start(restBin, [], restEnv, true);
    databaseServices.push(api);
    await waitFor(`${restOrigin}/`, undefined, api);
    for (const child of databaseServices) ignoredExits.delete(child);
  }

  async function stopDatabaseServices() {
    await Promise.all(databaseServices.map(stopDatabaseProcess));
    databaseServices = [];
  }

  const backupOptions = { pg, password: keys.admin };
  let pushKeys;
  function startNotifications() {
    if (!pushKeys || stopping) return;
    stopDevicePush = startDevicePush({
      restOrigin, serviceToken,
      vapidDetails: { subject: process.env.HOUSEMANAGER_PUSH_SUBJECT || 'mailto:admin@housemanager.invalid', ...pushKeys },
    });
  }

  async function restoreDatabase(filename, actor, update) {
    const restoreId = randomUUID().replace(/-/g, '');
    const staged = `housemanager_restore_${restoreId}`;
    const previous = `housemanager_previous_${restoreId}`;
    let prepared = false;
    let switched = false;
    let ready = false;
    try {
      update(15, '선택한 백업을 임시 데이터베이스에 복원하고 있습니다.');
      await restoreSavedLocalBackup({ ...backupOptions, filename, database: staged });
      prepared = true;
      update(55, '복원본의 계정과 데이터 구조를 확인하고 있습니다.');
      applyMigrations(staged);
      const allowed = psql(`
        SELECT EXISTS (
          SELECT 1 FROM public.site_admins a JOIN auth.users u ON u.id = a.user_id
          WHERE a.user_id = '${actor}'::uuid AND u.deleted_at IS NULL
            AND COALESCE(u.raw_app_meta_data ->> 'managed_tenant', 'false') <> 'true'
        );`, undefined, staged);
      if (allowed !== 't') {
        throw new LocalRestoreError('선택한 백업에 현재 운영 관리자 계정이 없습니다. 이 계정으로 만든 시기의 백업을 선택해 주세요.');
      }
      psql('DELETE FROM public.device_push_deliveries;', undefined, staged);

      databaseMaintenance = true;
      stopDevicePush?.();
      update(68, '복원 전 현재 데이터를 백업하고 있습니다.');
      await stopDatabaseServices();
      const safetyBackup = await createLocalBackup(backupOptions);
      update(83, '검증한 복원본으로 전환하고 있습니다.');
      await replaceLocalDatabase({ ...backupOptions, replacement: staged, previous });
      switched = true;
      update(94, '로그인과 데이터 조회 서비스를 다시 연결하고 있습니다.');
      await startDatabaseServices();
      ready = true;
      return { safetyBackup: safetyBackup.filename };
    } catch (error) {
      if (databaseMaintenance) {
        try {
          await stopDatabaseServices();
          if (switched) {
            await replaceLocalDatabase({ ...backupOptions, replacement: previous, previous: staged });
            switched = false;
          }
          await startDatabaseServices();
          ready = true;
        } catch (recoveryError) {
          console.error('Local services could not be restarted after restore:', recoveryError.code ?? recoveryError.name);
          throw new LocalRestoreError('복원 중 서비스를 다시 시작하지 못했습니다. 복원 전 백업 파일을 보관하고 로컬 서버를 확인해 주세요.');
        }
      }
      throw error;
    } finally {
      if (prepared && !switched) {
        await discardRestoreDatabase({ ...backupOptions, database: staged }).catch(() => {
          console.error('The temporary restore database could not be removed.');
        });
      }
      if (databaseMaintenance) {
        if (ready) startNotifications();
        databaseMaintenance = !ready;
      }
    }
  }

  await startDatabaseServices(applyMigrations);

  // 서비스 발송 메일 서버: 운영은 환경 변수, 개발은 .housemanager-local/mail-server.json
  const mailConfig = loadMailServerConfig(process.env, join(local, 'mail-server.json'));
  if (!mailConfig) console.log('Service e-mail is not configured. Arrears notices go out by web push only.');
  const reminders = createArrearsReminders({ restOrigin, serviceToken, mailConfig });
  tenantAccounts = createTenantAccountService({
    authOrigin, restOrigin, appOrigin: appUrl, serviceToken, reminders,
    backup: () => createLocalBackup(backupOptions), listBackups: listLocalBackups,
    restore: restoreDatabase, maintenance: () => databaseMaintenance,
  });
  await new Promise((resolve, reject) => {
    tenantAccounts.once('error', reject);
    tenantAccounts.listen(tenantAccountPort, host, resolve);
  });

  function issueInvoices() {
    if (databaseMaintenance) return;
    try {
      const count = Number(psql("SET statement_timeout = '8s'; SELECT public.issue_current_rent_invoices(NULL);", 10000));
      if (count > 0) console.log(`Issued rent invoices: ${count}`);
      const filled = Number(psql("SET statement_timeout = '8s'; SELECT public.fill_missing_rent_months(NULL);", 10000));
      if (filled > 0) console.log(`Filled missed rent months: ${filled}`);
    } catch {
      console.error('Automatic rent billing did not complete. It will retry on the next scheduled run.');
    }
  }

  issueInvoices();
  invoiceTimer = setInterval(issueInvoices, 60_000);

  // 미납 자동 안내: 5분마다 확인한다. 건물별 발송 시각 이후, 밤 9시 전에만 보낸다.
  async function sendArrearsReminders() {
    if (databaseMaintenance) return;
    try {
      const result = await reminders.run({ respectStartHour: true });
      if (result.notices > 0) {
        console.log(`Arrears notices: ${result.notices} (e-mailed ${result.emailed}, failed ${result.failed}, web push ${result.pushed})`);
      }
    } catch {
      console.error('Automatic arrears notices did not complete. They will retry on the next scheduled run.');
    }
  }
  void sendArrearsReminders();
  const reminderTimer = setInterval(() => void sendArrearsReminders(), 5 * 60_000);
  reminderTimer.unref();
  invoiceTimer.unref();

  let pushPublicKey = '';
  try {
    pushKeys = loadPushKeys(join(local, 'push-vapid.json'));
    startNotifications();
    pushPublicKey = pushKeys.publicKey;
  } catch {
    console.error('PC notifications could not be started. The local app is still available.');
  }

  start(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', host, '--port', String(webPort), '--strictPort'], {
    HOUSEMANAGER_LOCAL_PROXY: '1', VITE_SUPABASE_URL: appUrl, VITE_SUPABASE_ANON_KEY: token(keys.jwt), VITE_DEVICE_PUSH_KEY: pushPublicKey, VITE_LOCAL_BACKUP_ENABLED: '1', VITE_REMINDER_SERVICE: '1',
    HOUSEMANAGER_VITE_CACHE: join(tmpdir(), `housemanager-vite-${createHash('sha256').update(root).digest('hex').slice(0, 12)}`),
  });
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

main().catch((error) => { console.error(error.message); stop(1); });
