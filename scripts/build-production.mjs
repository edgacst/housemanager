// 운영 서버용 화면 빌드. 서버 환경 변수(HOUSEMANAGER_APP_URL, HOUSEMANAGER_JWT_SECRET, HOUSEMANAGER_PUSH_KEYS)로
// 공개 접속 키와 웹 푸시 공개키를 계산해 화면에 넣는다. 비밀 값은 화면에 들어가지 않는다.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPushKeys } from './device-push.mjs';
import { token } from './server-common.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const appUrl = (process.env.HOUSEMANAGER_APP_URL ?? '').trim();
const secret = (process.env.HOUSEMANAGER_JWT_SECRET ?? '').trim();
if (!/^https?:\/\/[^/\s]+$/.test(appUrl) || !/^[0-9a-f]{64}$/.test(secret)) {
  console.error('Set HOUSEMANAGER_APP_URL and HOUSEMANAGER_JWT_SECRET (load the server environment file first).');
  process.exit(1);
}
const pushPath = process.env.HOUSEMANAGER_PUSH_KEYS || join(root, '.housemanager-local', 'push-vapid.json');
const { publicKey } = loadPushKeys(pushPath);

const result = spawnSync(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', ...process.argv.slice(2)], {
  cwd: root, stdio: 'inherit',
  env: {
    ...process.env,
    VITE_SUPABASE_URL: appUrl,
    VITE_SUPABASE_ANON_KEY: token(secret, 'anon', undefined, 'housemanager-server'),
    VITE_DEVICE_PUSH_KEY: publicKey,
    VITE_REMINDER_SERVICE: '1',
    VITE_LOCAL_BACKUP_ENABLED: '',
  },
});
process.exit(result.status ?? 1);
