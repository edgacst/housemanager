import { spawn, spawnSync } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createTenantAccountService } from './tenant-account-service.mjs';
import { loadPushKeys, startDevicePush } from './device-push.mjs';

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
const children = [];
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

function start(exe, args, env) {
  const child = spawn(exe, args, { cwd: root, env: { ...process.env, ...env }, windowsHide: true, stdio: 'inherit' });
  children.push(child);
  child.once('error', (error) => { console.error(error.message); stop(1); });
  child.once('exit', (code) => stop(code ?? 1));
  return child;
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

async function waitFor(url, headers) {
  for (let attempt = 0; attempt < 60 && !stopping; attempt += 1) {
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
  const psql = (sql, timeout) => run(join(pg, 'psql.exe'),
    ['-XqAt', '-w', '-v', 'ON_ERROR_STOP=1', '-h', host, '-p', String(dbPort), '-U', 'postgres', '-d', 'postgres'],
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

  start(authBin, [], {
    DATABASE_URL: `${dbUrl('postgres', keys.admin)}&search_path=auth`, DB_NAMESPACE: 'auth', GOTRUE_DB_DRIVER: 'postgres',
    GOTRUE_DB_MIGRATIONS_PATH: authMigrations, API_EXTERNAL_URL: `${appUrl}/auth/v1`, GOTRUE_SITE_URL: appUrl,
    GOTRUE_API_HOST: host, PORT: String(authPort), GOTRUE_EXTERNAL_EMAIL_ENABLED: 'true', GOTRUE_MAILER_AUTOCONFIRM: 'true',
    GOTRUE_JWT_SECRET: keys.jwt, GOTRUE_JWT_AUD: 'authenticated', GOTRUE_JWT_DEFAULT_GROUP_NAME: 'authenticated',
    GOTRUE_LOG_LEVEL: 'warn',
  });
  await waitFor(`http://${host}:${authPort}/health`);

  const applied = new Set(psql('SELECT filename FROM housemanager_local.migrations;')?.split(/\r?\n/) ?? []);
  for (const filename of readdirSync(migrations).filter((name) => /^\d+_[a-z0-9_]+\.sql$/.test(name)).sort()) {
    if (applied.has(filename)) continue;
    const source = readFileSync(join(migrations, filename), 'utf8').trim();
    const sql = /^BEGIN;[\s\S]*COMMIT;$/i.test(source)
      ? source.replace(/^BEGIN;|COMMIT;$/gi, '')
      : source;
    psql(`BEGIN;\n${sql}\nINSERT INTO housemanager_local.migrations VALUES ('${filename}');\nCOMMIT;`);
    console.log(`Applied local migration: ${filename}`);
  }

  start(restBin, [], {
    PGRST_DB_URI: dbUrl('authenticator', keys.rest), PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon',
    PGRST_SERVER_HOST: host, PGRST_SERVER_PORT: String(apiPort), PGRST_JWT_SECRET: keys.jwt,
    [Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'Path']: `${pg}${delimiter}${process.env.Path ?? process.env.PATH ?? ''}`,
  });
  await waitFor(`http://${host}:${apiPort}/`);
  const restOrigin = `http://${host}:${apiPort}`;
  const serviceToken = () => token(keys.jwt, 'service_role', Math.floor(Date.now() / 1000) + 60);

  tenantAccounts = createTenantAccountService({
    authOrigin: `http://${host}:${authPort}`, restOrigin, appOrigin: appUrl, serviceToken,
  });
  await new Promise((resolve, reject) => {
    tenantAccounts.once('error', reject);
    tenantAccounts.listen(tenantAccountPort, host, resolve);
  });

  function issueInvoices() {
    try {
      const count = Number(psql("SET statement_timeout = '8s'; SELECT public.issue_current_rent_invoices(NULL);", 10000));
      if (count > 0) console.log(`Issued rent invoices: ${count}`);
    } catch {
      console.error('Automatic rent billing did not complete. It will retry on the next scheduled run.');
    }
  }

  issueInvoices();
  invoiceTimer = setInterval(issueInvoices, 60_000);
  invoiceTimer.unref();

  let pushPublicKey = '';
  try {
    const pushKeys = loadPushKeys(join(local, 'push-vapid.json'));
    stopDevicePush = startDevicePush({
      restOrigin, serviceToken,
      vapidDetails: { subject: process.env.HOUSEMANAGER_PUSH_SUBJECT || 'mailto:admin@housemanager.invalid', ...pushKeys },
    });
    pushPublicKey = pushKeys.publicKey;
  } catch {
    console.error('PC notifications could not be started. The local app is still available.');
  }

  start(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', host, '--port', String(webPort), '--strictPort'], {
    HOUSEMANAGER_LOCAL_PROXY: '1', VITE_SUPABASE_URL: appUrl, VITE_SUPABASE_ANON_KEY: token(keys.jwt), VITE_DEVICE_PUSH_KEY: pushPublicKey,
    HOUSEMANAGER_VITE_CACHE: join(tmpdir(), `housemanager-vite-${createHash('sha256').update(root).digest('hex').slice(0, 12)}`),
  });
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

main().catch((error) => { console.error(error.message); stop(1); });
