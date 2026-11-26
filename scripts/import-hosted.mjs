import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const app = 'http://127.0.0.1:4173';
const port = 4185;
const tables = {
  buildings: 'id,name,address,building_type,memo,created_at',
  units: 'id,building_id,room_number,floor,status,memo,created_at',
  contracts: 'id,unit_id,tenant_name,tenant_phone,deposit,monthly_rent,maintenance_fee,start_date,end_date,payment_day,status,memo,created_at',
  payments: 'id,contract_id,period_ym,status,amount_paid,paid_at,memo,created_at',
  expenses: 'id,building_id,expense_date,category,amount,memo,created_at',
};
const references = {
  units: ['building_id', 'buildings'],
  contracts: ['unit_id', 'units'],
  payments: ['contract_id', 'contracts'],
  expenses: ['building_id', 'buildings'],
};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const utf8 = (value) => `convert_from(decode('${Buffer.from(value).toString('base64')}', 'base64'), 'UTF8')`;

export function buildImportSql(records, owner, { rollback = false } = {}) {
  if (!uuid.test(owner)) throw new Error('Invalid target account.');
  const ids = {};
  for (const name of Object.keys(tables)) {
    const rows = records[name];
    if (!Array.isArray(rows) || rows.some((row) => !uuid.test(row.id))) throw new Error('Invalid record IDs.');
    ids[name] = new Set(rows.map((row) => row.id));
    if (rows.length !== ids[name].size) throw new Error('Duplicate record IDs in source.');
    const link = references[name];
    if (link && rows.some((row) => !ids[link[1]].has(row[link[0]]))) {
      throw new Error('Source records include missing parent relationships.');
    }
  }
  const raw = JSON.stringify(records);
  if (Buffer.byteLength(raw) > 20_000_000) throw new Error('Import payload exceeds local transfer limit.');
  const ownerSql = `'${owner}'::uuid`;
  const steps = Object.entries(tables).map(([name, columns]) => {
    const selected = columns.split(',').map((col) => `s.${col}`).join(', ');
    const source = `jsonb_populate_recordset(NULL::public.${name}, (SELECT payload->'${name}' FROM imported_snapshot)) AS s`;
    const relation = references[name] ? `OR d.${references[name][0]} IS DISTINCT FROM s.${references[name][0]}` : '';
    return `
      WITH copied AS (
        INSERT INTO public.${name} (owner_id, ${columns})
        SELECT ${ownerSql}, ${selected} FROM ${source}
        ON CONFLICT (id) DO NOTHING
        RETURNING 1
      ) INSERT INTO imported_counts SELECT '${name}', count(*) FROM copied;
      DO \$\$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM ${source} LEFT JOIN public.${name} AS d ON d.id = s.id
          WHERE d.owner_id IS DISTINCT FROM ${ownerSql} ${relation}
        ) THEN RAISE EXCEPTION 'Import ownership or relationship conflict'; END IF;
      END \$\$;
    `;
  }).join('\n');
  return `
    BEGIN;
    SET LOCAL lock_timeout = '5s';
    SET LOCAL statement_timeout = '45s';
    LOCK TABLE public.buildings, public.units, public.contracts, public.payments, public.expenses IN SHARE ROW EXCLUSIVE MODE;
    CREATE TEMP TABLE imported_snapshot ON COMMIT DROP AS SELECT ${utf8(raw)}::jsonb AS payload;
    CREATE TEMP TABLE imported_counts (name text, count integer) ON COMMIT DROP;
    ${steps}
    SELECT json_object_agg(name, count) FROM imported_counts;
    ${rollback ? 'ROLLBACK' : 'COMMIT'};
  `;
}

function psql(sql) {
  const secrets = JSON.parse(readFileSync(join(root, '.housemanager-local/secrets.json'), 'utf8'));
  const bin = process.env.HOUSEMANAGER_PG_BIN ?? 'C:/Program Files/PostgreSQL/18/bin';
  const result = spawnSync(join(bin, 'psql.exe'), [
    '-XqAtw', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=terse', '-h', '127.0.0.1', '-p', '45432', '-U', 'postgres', '-d', 'postgres',
  ], { input: sql, encoding: 'utf8', timeout: 60_000, windowsHide: true, env: { ...process.env, PGPASSWORD: secrets.admin, PGCLIENTENCODING: 'UTF8' } });
  if (result.status !== 0) throw new Error('Local transaction failed. Verify record conflicts and database availability.');
  return result.stdout.trim();
}

async function authenticatedUser(api, key, token) {
  const response = await fetch(`${api}/auth/v1/user`, {
    headers: { apikey: key, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) return null;
  const user = await response.json();
  return uuid.test(user.id) ? user : null;
}

async function fetchTable(api, headers, name) {
  const rows = [];
  while (true) {
    const params = new URLSearchParams({ select: tables[name], order: 'id.asc', limit: '500' });
    if (rows.length) params.set('id', `gt.${rows.at(-1).id}`);
    const response = await fetch(`${api}/rest/v1/${name}?${params}`, { headers, signal: AbortSignal.timeout(20_000) });
    const result = await response.json();
    if (!response.ok) {
      if (name === 'expenses' && response.status === 404 && result.code === 'PGRST205') return [];
      throw new Error(`Could not read source table: ${name}.`);
    }
    if (!Array.isArray(result) || result.some((row) => !uuid.test(row.id))) throw new Error('Unexpected source records.');
    if (!result.length) return rows;
    rows.push(...result);
    if (rows.length > 50_000) throw new Error('Source exceeds local transfer limit.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadEnv('cloud', root, 'VITE_SUPABASE_');
  const endpoint = new URL(config.VITE_SUPABASE_URL);
  if (endpoint.protocol !== 'https:' || !/^[a-z0-9]{20}\.supabase\.co$/.test(endpoint.hostname) || endpoint.pathname !== '/') {
    throw new Error('Expected an official Supabase source URL.');
  }
  const api = endpoint.origin;
  const key = config.VITE_SUPABASE_ANON_KEY;
  if (!key) throw new Error('Missing hosted public API key.');
  const nonce = randomBytes(24).toString('hex');
  let running = false;
  let completed = null;

  createServer(async (req, res) => {
    const respond = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    if (req.headers.host !== `127.0.0.1:${port}` || req.headers.origin !== app) return respond(403, {});
    res.setHeader('Access-Control-Allow-Origin', app);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Transfer-Key');
    if (req.method === 'OPTIONS') return respond(204, {});
    if (req.headers['x-transfer-key'] !== nonce) return respond(403, {});
    if (req.method === 'GET' && req.url === '/config') return respond(200, { api, key });
    if (req.method !== 'POST' || req.url !== '/import') return respond(404, {});
    if (completed) return respond(200, completed);
    if (running) return respond(409, { code: 'BUSY' });
    running = true;
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 20_000) return respond(413, {});
      }
      const { remoteToken, localToken } = JSON.parse(raw);
      if (typeof remoteToken !== 'string' || !remoteToken) return respond(401, { code: 'REMOTE_LOGIN' });
      const sourceUser = await authenticatedUser(api, key, remoteToken);
      if (!sourceUser) return respond(401, { code: 'REMOTE_LOGIN' });
      let owner;
      if (typeof localToken === 'string' && localToken) {
        owner = (await authenticatedUser(app, '', localToken))?.id;
      }
      if (!owner && typeof sourceUser.email === 'string') {
        // Match the already-created local account only when its verified email is identical.
        const match = psql(`SELECT id FROM auth.users WHERE deleted_at IS NULL AND lower(email) = lower(${utf8(sourceUser.email)}) LIMIT 2;`);
        if (uuid.test(match)) owner = match;
      }
      if (!owner) return respond(409, { code: 'LOCAL_LOGIN' });
      const headers = { apikey: key, Authorization: `Bearer ${remoteToken}` };
      const list = await Promise.all(Object.keys(tables).map(async (name) => [name, await fetchTable(api, headers, name)]));
      const snapshot = Object.fromEntries(list);
      const source = Object.fromEntries(list.map(([name, rows]) => [name, rows.length]));
      const inserted = JSON.parse(psql(buildImportSql(snapshot, owner)));
      completed = { source, inserted };
      console.log('Verified local import:', JSON.stringify(completed));
      return respond(200, completed);
    } catch (error) {
      console.error('Import stopped:', error.message);
      return respond(500, { code: 'IMPORT_FAILED' });
    } finally {
      running = false;
    }
  }).listen(port, '127.0.0.1', () =>
    console.log(`Open ${app}/scripts/import-hosted.html#${nonce}`)
  );
}
