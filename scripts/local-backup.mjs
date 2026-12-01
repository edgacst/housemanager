import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, rename, rm, stat, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const local = join(root, '.housemanager-local');
// 운영 서버는 환경 변수로 DB 주소와 백업 폴더를 정한다. 로컬 개발은 기본값을 쓴다.
const backupDirectory = process.env.HOUSEMANAGER_BACKUP_DIR || join(local, 'backups');
export const localBackupDirectory = backupDirectory;
const connection = ['-h', process.env.HOUSEMANAGER_DB_HOST || '127.0.0.1', '-p', process.env.HOUSEMANAGER_DB_PORT || '45432', '-U', 'postgres', '-w'];
const exeSuffix = process.platform === 'win32' ? '.exe' : '';
const backupFilename = /^housemanager-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9]{8}\.dump$/;
const restoreDatabase = /^housemanager_restore_[a-z0-9_]{1,42}$/;
const switchDatabase = /^(postgres|housemanager_(restore|previous)_[a-z0-9_]{1,42})$/;

export class LocalRestoreError extends Error {}

function postgresTool(pg, password, tool, args) {
  return exec(join(pg, `${tool}${exeSuffix}`), args, {
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, PGPASSWORD: password, PGCLIENTENCODING: 'UTF8', PGOPTIONS: '' },
  });
}

async function checkBackup(pg, password, file) {
  const { stdout } = await postgresTool(pg, password, 'pg_restore', ['--list', file]);
  const requiredTables = ['auth users', 'public buildings', 'public contracts', 'public payments', 'public expenses', 'public contract_files'];
  if (!requiredTables.every((table) => stdout.includes(`TABLE DATA ${table} `))) {
    throw new Error('하우스매니저 전체 DB 백업인지 확인해 주세요.');
  }
}

export async function createLocalBackup({ pg, password, directory = backupDirectory }) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `housemanager-${stamp}-${randomUUID().slice(0, 8)}.dump`;
  const finalPath = join(directory, filename);
  const partial = `${finalPath}.partial`;
  try {
    await postgresTool(pg, password, 'pg_dump', [...connection, '--format=custom', '--dbname=postgres', '--file', partial]);
    await checkBackup(pg, password, partial);
    const { size } = await stat(partial);
    await rename(partial, finalPath);
    return { filename, bytes: size };
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
}

export async function listLocalBackups() {
  const entries = await readdir(backupDirectory, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const backups = [];
  for (const entry of entries) {
    if (!entry.isFile() || !backupFilename.test(entry.name)) continue;
    const info = await lstat(join(backupDirectory, entry.name)).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (info?.isFile()) backups.push({ filename: entry.name, bytes: info.size, savedAt: info.mtime.toISOString() });
  }
  return backups.sort((a, b) => b.filename.localeCompare(a.filename));
}

export async function restoreSavedLocalBackup({ pg, password, filename, database }) {
  if (typeof filename !== 'string' || !backupFilename.test(filename)) {
    throw new LocalRestoreError('백업 목록에서 파일을 선택해 주세요.');
  }
  const file = join(backupDirectory, filename);
  const info = await lstat(file).catch((error) => {
    if (error.code === 'ENOENT') throw new LocalRestoreError('선택한 백업 파일을 찾을 수 없습니다.');
    throw error;
  });
  if (!info.isFile()) throw new LocalRestoreError('선택한 백업 파일을 찾을 수 없습니다.');
  await restoreIntoNewDatabase(pg, password, file, database);
}

export async function replaceLocalDatabase({ pg, password, current = 'postgres', replacement, previous }) {
  const names = [current, replacement, previous];
  if (names.some((name) => typeof name !== 'string' || !switchDatabase.test(name)) || new Set(names).size !== 3) {
    throw new Error('복원 데이터베이스 이름이 올바르지 않습니다.');
  }
  await postgresTool(pg, password, 'psql', [
    ...connection, '-Xq', '-v', 'ON_ERROR_STOP=1', '-d', 'template1', '-c',
    `BEGIN;
      SET LOCAL lock_timeout = '8s';
      ALTER DATABASE "${current}" RENAME TO "${previous}";
      ALTER DATABASE "${replacement}" RENAME TO "${current}";
    COMMIT;`,
  ]);
}

export async function discardRestoreDatabase({ pg, password, database }) {
  if (!restoreDatabase.test(database)) throw new Error('임시 복원 데이터베이스만 정리할 수 있습니다.');
  await postgresTool(pg, password, 'dropdb', [...connection, '--maintenance-db=template1', '--if-exists', database]);
}

async function restoreIntoNewDatabase(pg, password, file, name) {
  if (!restoreDatabase.test(name)) {
    throw new Error('복원 DB 이름은 housemanager_restore_ 뒤에 영문 소문자, 숫자, 밑줄을 사용해 지정해 주세요.');
  }
  const archive = resolve(file);
  await checkBackup(pg, password, archive);
  // createdb fails if this name already exists. Do not open an existing database for restore.
  await postgresTool(pg, password, 'createdb', [...connection, '--maintenance-db=postgres', '--template=template0', name]);
  try {
    await postgresTool(pg, password, 'pg_restore', [...connection, '--single-transaction', '--exit-on-error', '--dbname', name, archive]);
  } catch (error) {
    await discardRestoreDatabase({ pg, password, database: name }).catch(() => {});
    throw error;
  }
}

async function runCli() {
  const [action, file, name, ...rest] = process.argv.slice(2);
  if (!((action === 'create' && !file && !name) || (action === 'restore' && file && name && !rest.length))) {
    throw new Error('사용법: npm run backup:local -- create 또는 npm run backup:local -- restore 파일 housemanager_restore_이름');
  }
  const { admin: password } = JSON.parse(await readFile(join(local, 'secrets.json'), 'utf8'));
  if (!/^[0-9a-f]{64}$/.test(password ?? '')) throw new Error('로컬 데이터베이스 연결 설정을 확인해 주세요.');
  const pg = process.env.HOUSEMANAGER_PG_BIN ?? 'C:/Program Files/PostgreSQL/18/bin';
  if (action === 'create') {
    const { filename } = await createLocalBackup({ pg, password });
    console.log(`백업 파일 ${join(backupDirectory, filename)}`);
  } else {
    await restoreIntoNewDatabase(pg, password, file, name);
    console.log(`별도 데이터베이스 ${name}에 복원했습니다.`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runCli().catch((error) => {
    console.error(error.stderr?.trim() || error.message);
    process.exitCode = 1;
  });
}
