// 운영 서버(콘타보 Ubuntu): 환경 변수로 설정을 받아 로그인(Auth)·API(PostgREST)·업무 서비스를 띄우고,
// 빌드된 화면(dist)을 내보내며 /auth/v1, /rest/v1, /local/v1 요청을 각 서비스로 넘긴다.
// HTTPS는 앞단의 Caddy가 맡고, 이 서버는 127.0.0.1에서만 듣는다.
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { delimiter, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTenantAccountService } from './tenant-account-service.mjs';
import { htmlForPage } from './page-meta.mjs';
import { createArrearsReminders, loadMailServerConfig } from './arrears-reminders.mjs';
import { loadPushKeys, startDevicePush } from './device-push.mjs';
import { createLocalBackup, listLocalBackups, localBackupDirectory } from './local-backup.mjs';
import { applyMigrations, createPsql, prepareDatabase, token, waitFor } from './server-common.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const env = process.env;

function required(name, pattern) {
  const value = (env[name] ?? '').trim();
  if (!value || (pattern && !pattern.test(value))) throw new Error(`Missing or invalid setting: ${name}`);
  return value;
}
const hex64 = /^[0-9a-f]{64}$/;
const config = {
  appUrl: required('HOUSEMANAGER_APP_URL', /^https?:\/\/[^/\s]+$/),
  httpHost: env.HOUSEMANAGER_HTTP_HOST || '127.0.0.1',
  httpPort: Number(env.HOUSEMANAGER_HTTP_PORT || 8080),
  dbHost: env.HOUSEMANAGER_DB_HOST || '127.0.0.1',
  dbPort: Number(env.HOUSEMANAGER_DB_PORT || 5432),
  adminPassword: required('HOUSEMANAGER_DB_ADMIN_PASSWORD', hex64),
  restPassword: required('HOUSEMANAGER_DB_REST_PASSWORD', hex64),
  jwtSecret: required('HOUSEMANAGER_JWT_SECRET', hex64),
  pgBin: env.HOUSEMANAGER_PG_BIN || '/usr/lib/postgresql/18/bin',
  authBin: required('HOUSEMANAGER_AUTH_BIN'),
  authMigrations: required('HOUSEMANAGER_AUTH_MIGRATIONS'),
  restBin: required('HOUSEMANAGER_POSTGREST_BIN'),
  authPort: Number(env.HOUSEMANAGER_AUTH_PORT || 9999),
  restPort: Number(env.HOUSEMANAGER_REST_PORT || 3000),
  servicePort: Number(env.HOUSEMANAGER_SERVICE_PORT || 45435),
  dist: env.HOUSEMANAGER_DIST || join(root, 'dist'),
  pushKeys: env.HOUSEMANAGER_PUSH_KEYS || join(root, '.housemanager-local', 'push-vapid.json'),
  backupKeepDays: Math.max(1, Number(env.HOUSEMANAGER_BACKUP_KEEP_DAYS || 14)),
};
for (const key of ['httpPort', 'dbPort', 'authPort', 'restPort', 'servicePort']) {
  if (!Number.isInteger(config[key]) || config[key] < 1 || config[key] > 65535) throw new Error(`Invalid port: ${key}`);
}
if (!existsSync(join(config.dist, 'index.html'))) throw new Error(`Built app not found: ${config.dist}. Run the production build first.`);

const local = '127.0.0.1';
const authOrigin = `http://${local}:${config.authPort}`;
const restOrigin = `http://${local}:${config.restPort}`;
const serviceOrigin = `http://${local}:${config.servicePort}`;
const children = new Set();
const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
const timers = [];
let stopping = false;
let services;
let web;
let stopPush;

function start(exe, args, childEnv) {
  const child = spawn(exe, args, { cwd: root, env: { ...env, ...childEnv }, stdio: 'inherit' });
  children.add(child);
  child.once('error', (error) => { console.error(`${exe}: ${error.message}`); stop(1); });
  child.once('close', (code) => { children.delete(child); if (!stopping) { console.error(`${exe} exited (${code}).`); stop(1); } });
  return child;
}

function stop(code) {
  if (stopping) return;
  stopping = true;
  timers.forEach((timer) => clearInterval(timer));
  stopPush?.();
  web?.close();
  services?.closeAllConnections();
  services?.close();
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
  setTimeout(() => process.exit(code), 5000).unref();
}

// ── 화면 파일과 프록시
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
};
const securityHeaders = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};
const distRoot = resolve(config.dist);
const proxies = [
  { prefix: '/auth/v1', target: authOrigin, strip: true },
  // 가입 인증·비밀번호 재설정 메일의 링크는 로그인 서버의 /verify로 바로 온다(앞의 /auth/v1 없이).
  { prefix: '/verify', target: authOrigin },
  { prefix: '/rest/v1', target: restOrigin, strip: true },
  { prefix: '/local/v1/site-backup', target: serviceOrigin },
  { prefix: '/local/v1/reminders', target: serviceOrigin },
  { prefix: '/local/v1/tenant-accounts', target: serviceOrigin },
];

function proxy(req, res, route) {
  const path = route.strip ? (req.url.slice(route.prefix.length) || '/') : req.url;
  const target = new URL(route.target);
  const headers = { ...req.headers, host: target.host, 'x-forwarded-host': req.headers.host ?? '', 'x-forwarded-proto': req.headers['x-forwarded-proto'] ?? 'https' };
  const upstream = httpRequest({ hostname: target.hostname, port: target.port, method: req.method, path, headers }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(res);
  });
  upstream.setTimeout(120_000, () => upstream.destroy(new Error('timeout')));
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end('{"message":"서비스에 잠시 연결할 수 없습니다. 잠시 후 다시 시도해 주세요."}');
  });
  req.pipe(upstream);
}

function serveFile(req, res) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  const candidate = resolve(distRoot, `.${normalize(pathname)}`);
  const inside = candidate === distRoot || candidate.startsWith(distRoot + sep);
  let file = inside && existsSync(candidate) && statSync(candidate).isFile() ? candidate : null;
  // 화면 주소(/app, /tenant, /team-invite 등)는 index.html로 연다. 파일처럼 보이는 없는 주소는 404.
  if (!file) {
    if (extname(pathname) && !pathname.endsWith('.html')) { res.writeHead(404, securityHeaders).end('Not found'); return; }
    file = join(distRoot, 'index.html');
  }
  const ext = extname(file).toLowerCase();
  // 공개 페이지(소개·요금·사용설명서 등)는 주소에 맞는 제목·설명을 넣어 보낸다.
  if (file === join(distRoot, 'index.html')) {
    const page = htmlForPage(readFileSync(file, 'utf8'), pathname);
    if (page) {
      const body = Buffer.from(page);
      res.writeHead(200, { ...securityHeaders, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'content-length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
  }
  const immutable = file.startsWith(join(distRoot, 'assets') + sep);
  const cache = immutable ? 'public, max-age=31536000, immutable'
    : ['.html', '.webmanifest'].includes(ext) || file.endsWith('app-worker.js') ? 'no-cache' : 'public, max-age=3600';
  const headers = { ...securityHeaders, 'content-type': types[ext] ?? 'application/octet-stream', 'cache-control': cache, 'accept-ranges': 'bytes' };
  // 사용설명서 영상(mp4): Safari는 Range 요청에 206으로 답해야 재생한다.
  const size = statSync(file).size;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : Math.max(size - Number(range[2]), 0);
    let end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) { res.writeHead(416, { ...securityHeaders, 'content-range': `bytes */${size}` }).end(); return; }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, 'content-length': size });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(file).pipe(res);
}

function handle(req, res) {
  const route = proxies.find((item) => req.url === item.prefix || req.url.startsWith(`${item.prefix}/`) || req.url.startsWith(`${item.prefix}?`));
  if (route) return proxy(req, res, route);
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, securityHeaders).end(); return; }
  if (req.url === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }).end('ok'); return; }
  serveFile(req, res);
}

// ── 서버 DB 자동 백업: 하루 한 번, 보관 기간이 지난 파일은 지운다.
async function dailyBackup() {
  try {
    const result = await createLocalBackup({ pg: config.pgBin, password: config.adminPassword });
    console.log(`Server backup saved: ${result.filename} (${Math.round(result.bytes / 1024)}KB)`);
    const cutoff = Date.now() - config.backupKeepDays * 86_400_000;
    for (const backup of await listLocalBackups()) {
      if (Date.parse(backup.savedAt) < cutoff) await rm(join(localBackupDirectory, backup.filename), { force: true });
    }
  } catch (error) {
    console.error('Server backup failed:', error.message?.split('\n')[0] ?? error);
  }
}

async function main() {
  const psql = createPsql({ pgBin: config.pgBin, host: config.dbHost, port: config.dbPort, password: config.adminPassword });
  prepareDatabase(psql, config.restPassword);
  const dbUrl = (user, password) => `postgres://${user}:${password}@${config.dbHost}:${config.dbPort}/postgres?sslmode=disable`;
  const smtp = loadMailServerConfig(env);
  // 메일 서버가 없으면 가입 즉시 로그인되게 둔다. 메일을 설정하면 가입 이메일 인증이 켜진다(HOUSEMANAGER_AUTH_AUTOCONFIRM=true로 끌 수 있음).
  const autoconfirm = smtp ? env.HOUSEMANAGER_AUTH_AUTOCONFIRM === 'true' : true;

  const auth = start(config.authBin, [], {
    DATABASE_URL: `${dbUrl('postgres', config.adminPassword)}&search_path=auth`, DB_NAMESPACE: 'auth', GOTRUE_DB_DRIVER: 'postgres',
    GOTRUE_DB_MIGRATIONS_PATH: config.authMigrations, API_EXTERNAL_URL: `${config.appUrl}/auth/v1`, GOTRUE_SITE_URL: config.appUrl,
    GOTRUE_URI_ALLOW_LIST: `${config.appUrl}/**`,
    GOTRUE_API_HOST: local, PORT: String(config.authPort), GOTRUE_EXTERNAL_EMAIL_ENABLED: 'true',
    GOTRUE_MAILER_AUTOCONFIRM: autoconfirm ? 'true' : 'false',
    GOTRUE_JWT_SECRET: config.jwtSecret, GOTRUE_JWT_AUD: 'authenticated', GOTRUE_JWT_DEFAULT_GROUP_NAME: 'authenticated',
    GOTRUE_LOG_LEVEL: 'warn',
    // 가입 인증·비밀번호 재설정 메일 (메일 서버를 설정한 경우). 메일 본문은 화면 서버가 내보내는 한국어 양식을 쓴다.
    ...(smtp ? {
      GOTRUE_SMTP_HOST: smtp.host, GOTRUE_SMTP_PORT: String(smtp.port), GOTRUE_SMTP_USER: smtp.user, GOTRUE_SMTP_PASS: smtp.pass,
      GOTRUE_SMTP_ADMIN_EMAIL: smtp.from, GOTRUE_SMTP_SENDER_NAME: env.HOUSEMANAGER_MAIL_SENDER_NAME || '하우스매니저',
      GOTRUE_MAILER_SUBJECTS_CONFIRMATION: '[하우스매니저] 이메일 주소를 인증해 주세요',
      GOTRUE_MAILER_SUBJECTS_RECOVERY: '[하우스매니저] 비밀번호 재설정 안내',
      GOTRUE_MAILER_TEMPLATES_CONFIRMATION: `http://${local}:${config.httpPort}/email-templates/confirmation.html`,
      GOTRUE_MAILER_TEMPLATES_RECOVERY: `http://${local}:${config.httpPort}/email-templates/recovery.html`,
    } : {}),
  });

  // 메일 양식을 Auth가 읽을 수 있게 화면 서버를 먼저 연다.
  web = createServer(handle);
  web.headersTimeout = 30_000;
  web.requestTimeout = 300_000;
  await new Promise((resolveListen, reject) => { web.once('error', reject); web.listen(config.httpPort, config.httpHost, resolveListen); });

  await waitFor(`${authOrigin}/health`, { child: auth, isStopping: () => stopping });
  applyMigrations(psql, join(root, 'supabase', 'migrations'));
  const rest = start(config.restBin, [], {
    PGRST_DB_URI: dbUrl('authenticator', config.restPassword), PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon',
    PGRST_SERVER_HOST: local, PGRST_SERVER_PORT: String(config.restPort), PGRST_JWT_SECRET: config.jwtSecret,
    // Windows에서 시험할 때 PostgREST가 PostgreSQL 라이브러리(libpq)를 찾도록 경로를 더한다. 리눅스 정적 빌드에는 영향이 없다.
    [pathKey]: `${config.pgBin}${delimiter}${env[pathKey] ?? ''}`,
  });
  await waitFor(`${restOrigin}/`, { child: rest, isStopping: () => stopping });

  const serviceToken = () => token(config.jwtSecret, 'service_role', Math.floor(Date.now() / 1000) + 60, 'housemanager-server');
  if (!smtp) console.log('Service e-mail is not configured. Arrears notices go out by web push only; sign-up needs no e-mail confirmation.');
  const reminders = createArrearsReminders({ restOrigin, serviceToken, mailConfig: smtp, appUrl: config.appUrl });
  // 운영 서버에서는 화면에서 DB 전체를 되돌리는 복원은 열지 않는다. 서버 백업 파일 목록과 수동 백업만 제공한다.
  services = createTenantAccountService({
    authOrigin, restOrigin, appOrigin: config.appUrl, serviceToken, reminders,
    backup: () => createLocalBackup({ pg: config.pgBin, password: config.adminPassword }), listBackups: listLocalBackups,
  });
  await new Promise((resolveListen, reject) => { services.once('error', reject); services.listen(config.servicePort, local, resolveListen); });

  const billing = () => {
    try {
      const issued = Number(psql("SET statement_timeout = '8s'; SELECT public.issue_current_rent_invoices(NULL);", 10000));
      if (issued > 0) console.log(`Issued rent invoices: ${issued}`);
      const filled = Number(psql("SET statement_timeout = '8s'; SELECT public.fill_missing_rent_months(NULL);", 10000));
      if (filled > 0) console.log(`Filled missed rent months: ${filled}`);
    } catch {
      console.error('Automatic rent billing did not complete. It will retry on the next run.');
    }
    // 운영자 휴대폰으로 보내는 매일 아침 요약 (9시 이후 하루 한 번만 실제로 보낸다)
    try {
      if (psql("SET statement_timeout = '8s'; SELECT public.site_admin_daily_digest();", 10000).trim() === 't') console.log('Sent the daily operator summary.');
    } catch {
      console.error('The daily operator summary did not complete. It will retry on the next run.');
    }
  };
  const sendReminders = async () => {
    try {
      const result = await reminders.run({ respectStartHour: true });
      if (result.notices > 0) console.log(`Arrears notices: ${result.notices} (e-mailed ${result.emailed}, failed ${result.failed}, web push ${result.pushed})`);
      if (result.preDue > 0 || result.preDueFailed > 0) console.log(`Pre-due notices: e-mailed ${result.preDue}, failed ${result.preDueFailed}`);
    } catch {
      console.error('Automatic arrears notices did not complete. They will retry on the next run.');
    }
  };
  billing();
  void sendReminders();
  timers.push(setInterval(billing, 60_000), setInterval(() => void sendReminders(), 5 * 60_000), setInterval(() => void dailyBackup(), 86_400_000));
  setTimeout(() => void dailyBackup(), 60_000).unref();

  try {
    const keys = loadPushKeys(config.pushKeys);
    stopPush = startDevicePush({ restOrigin, serviceToken, vapidDetails: { subject: env.HOUSEMANAGER_PUSH_SUBJECT || `mailto:${smtp?.from || 'admin@houserent365.com'}`, ...keys } });
  } catch {
    console.error('Web push could not be started. The app is still available.');
  }
  console.log(`HouseManager is running: ${config.appUrl} (listening on ${config.httpHost}:${config.httpPort})`);
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
main().catch((error) => { console.error(error.message); stop(1); });
