// 로컬 실행기(start-local.mjs)와 운영 서버(start-server.mjs)가 함께 쓰는 DB 준비·마이그레이션·토큰 코드.
import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const exeSuffix = process.platform === 'win32' ? '.exe' : '';

export function run(exe, args, options = {}) {
  const result = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr?.trim() || `Command failed: ${exe}`);
  return result.stdout?.trim();
}

/** psql로 SQL을 실행하는 함수를 만든다. */
export function createPsql({ pgBin, host, port, password }) {
  return (sql, timeout, database = 'postgres') => run(join(pgBin, `psql${exeSuffix}`),
    ['-XqAt', '-w', '-v', 'ON_ERROR_STOP=1', '-h', host, '-p', String(port), '-U', 'postgres', '-d', database],
    { input: sql, timeout, env: { ...process.env, PGPASSWORD: password, PGCLIENTENCODING: 'UTF8', PGOPTIONS: '' } });
}

/** PostgREST·Auth가 쓰는 역할과 스키마, 마이그레이션 기록 표를 준비한다. 여러 번 실행해도 된다. */
export function prepareDatabase(psql, restPassword) {
  if (!/^[0-9a-f]{64}$/.test(restPassword)) throw new Error('The API database password must be 64 hex characters.');
  psql(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator LOGIN NOINHERIT; END IF;
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN NOINHERIT; END IF;
    END
    $$;
    ALTER ROLE authenticator PASSWORD '${restPassword}';
    GRANT anon, authenticated, service_role TO authenticator;
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE SCHEMA IF NOT EXISTS housemanager_local;
    CREATE TABLE IF NOT EXISTS housemanager_local.migrations (filename text PRIMARY KEY);
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
    $$;
    GRANT USAGE ON SCHEMA auth TO authenticated;
  `);
}

/** 아직 적용하지 않은 supabase/migrations 파일을 이름 순서대로 하나씩 적용한다. */
export function applyMigrations(psql, migrationsDir, database = 'postgres', log = console.log) {
  const applied = new Set(psql('SELECT filename FROM housemanager_local.migrations;', undefined, database)?.split(/\r?\n/) ?? []);
  for (const filename of readdirSync(migrationsDir).filter((name) => /^\d+_[a-z0-9_]+\.sql$/.test(name)).sort()) {
    if (applied.has(filename)) continue;
    const source = readFileSync(join(migrationsDir, filename), 'utf8').trim();
    const sql = /^BEGIN;[\s\S]*COMMIT;$/i.test(source) ? source.replace(/^BEGIN;|COMMIT;$/gi, '') : source;
    psql(`BEGIN;\n${sql}\nINSERT INTO housemanager_local.migrations VALUES ('${filename}');\nCOMMIT;`, undefined, database);
    log(`Applied migration: ${filename}`);
  }
}

/** HS256 JWT. anon 키나 짧게 쓰는 service_role 토큰을 만든다. */
export function token(secret, role = 'anon', expiresAt, issuer = 'housemanager-local') {
  const header = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url');
  const payload = Buffer.from(JSON.stringify({ role, iss: issuer, ...(expiresAt ? { exp: expiresAt } : {}) })).toString('base64url');
  const input = `${header}.${payload}`;
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`;
}

export async function waitFor(url, { child, isStopping = () => false, attempts = 60 } = {}) {
  for (let attempt = 0; attempt < attempts && !isStopping(); attempt += 1) {
    if (child && (!child.pid || child.exitCode !== null || child.signalCode !== null)) break;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
    } catch {
      // The process can be alive before it starts accepting connections.
    }
    await delay(500);
  }
  throw new Error(`Service did not become ready: ${url}`);
}
