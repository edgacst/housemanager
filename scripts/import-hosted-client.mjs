import { createClient } from '@supabase/supabase-js';
import { supabase as local } from '/src/lib/supabase.ts';
import { recoveryPayload } from './import-recovery-proof.mjs';

const status = document.querySelector('#status');
const form = document.querySelector('#login');
const submit = form.querySelector('button');
const recoverButton = document.querySelector('#recover');
const recoveryEmail = document.querySelector('#recovery-email');
const recoveryProof = document.querySelector('#recovery-proof');
const recoveryPassword = document.querySelector('#recovery-password');
const nonce = location.hash.slice(1);
const base = 'http://127.0.0.1:4185';
const headers = { 'X-Transfer-Key': nonce, 'Content-Type': 'application/json' };
const labels = { buildings: '건물', units: '호실', contracts: '계약', payments: '납부 기록', expenses: '지출' };
let remote;
let recovery;
let hostedApi;
let requestedEmail = '';
let mode = 'remote';

function showLogin(target, message) {
  mode = target;
  status.textContent = message;
  form.hidden = false;
  recoverButton.hidden = target !== 'remote';
}

async function importRecords() {
  const source = (await remote.auth.getSession()).data.session;
  if (!source) return showLogin('remote', '이전에 사용하던 하우스매니저 계정으로 로그인해 주세요.');
  form.hidden = true;
  recoverButton.hidden = true;
  status.textContent = '기존 기록을 가져오는 중입니다. 이 탭을 열어 두세요.';
  const destination = (await local.auth.getSession()).data.session;
  const answer = await fetch(`${base}/import`, {
    method: 'POST', headers,
    body: JSON.stringify({ remoteToken: source.access_token, localToken: destination?.access_token }),
  });
  const result = await answer.json();
  if (result.code === 'REMOTE_LOGIN') return showLogin('remote', '이전 계정의 세션이 만료됐습니다. 다시 로그인해 주세요.');
  if (result.code === 'LOCAL_LOGIN') return showLogin('local', '기록을 받을 이 PC의 로컬 계정으로 로그인해 주세요.');
  if (!answer.ok) {
    status.textContent = '이전을 완료하지 못했습니다. 이 탭의 메시지를 알려 주세요.';
    return;
  }
  status.textContent = [
    '가져오기가 완료되었습니다.',
    ...Object.entries(labels).map(([key, label]) => `${label} ${result.inserted[key]}건 추가 (원본 ${result.source[key]}건)`),
  ].join('\n');
  document.querySelector('#back').hidden = false;
  history.replaceState(null, '', location.pathname);
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  submit.disabled = true;
  const values = new FormData(form);
  const auth = mode === 'remote' ? remote.auth : local.auth;
  try {
    const result = await auth.signInWithPassword({ email: values.get('email'), password: values.get('password') });
    if (result.error) {
      status.textContent = mode === 'remote' ? '기존 계정 로그인을 확인해 주세요.' : '로컬 계정 로그인을 확인해 주세요.';
      return;
    }
    form.reset();
    await importRecords();
  } catch {
    status.textContent = '연결이 끊겼습니다. 이전 도구를 다시 열어 주세요.';
  } finally {
    submit.disabled = false;
  }
});

function openRecovery() {
  recoveryEmail.elements.email.value = form.elements.email.value;
  form.reset();
  form.hidden = true;
  recoverButton.hidden = true;
  recoveryEmail.hidden = false;
  status.textContent = '기존 하우스매니저에 가입할 때 사용한 이메일을 입력해 주세요.';
  recoveryEmail.elements.email.focus();
}

recoverButton.addEventListener('click', openRecovery);
document.querySelector('#login-again').addEventListener('click', () => {
  recoveryEmail.hidden = true;
  form.elements.email.value = recoveryEmail.elements.email.value;
  showLogin('remote', '이전에 사용하던 하우스매니저 계정으로 로그인해 주세요.');
});

document.querySelector('#resend').addEventListener('click', () => {
  recoveryProof.reset();
  recoveryProof.hidden = true;
  recoveryEmail.hidden = false;
  status.textContent = '이메일을 확인한 뒤 재설정 메일을 다시 요청하세요.';
});

function submitRecovery(target, handler, errorMessage) {
  target.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = target.querySelector('[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    try {
      await handler(new FormData(target));
    } catch {
      status.textContent = errorMessage;
    } finally {
      button.disabled = false;
    }
  });
}

submitRecovery(recoveryEmail, async (values) => {
  requestedEmail = String(values.get('email')).trim().toLowerCase();
  const { error } = await recovery.auth.resetPasswordForEmail(requestedEmail);
  if (error?.code === 'email_address_not_authorized') {
    status.textContent = 'Supabase가 이 이메일 주소로 발송을 제한합니다. 기존 계정 복구에는 프로젝트 관리자의 도움이 필요합니다.';
    return;
  }
  if (error?.status === 429) {
    status.textContent = '메일 요청이 너무 많아 잠시 제한됐습니다. 기다렸다가 다시 요청해 주세요.';
    return;
  }
  if (error) throw error;
  recoveryEmail.hidden = true;
  recoveryProof.hidden = false;
  status.textContent = '가입된 이메일이라면 재설정 메일이 발송됩니다. 메일을 확인해 주세요.';
}, '재설정 메일을 요청하지 못했습니다. 잠시 후 다시 시도해 주세요.');

submitRecovery(recoveryProof, async (values) => {
  const payload = recoveryPayload(String(values.get('proof')), hostedApi, requestedEmail);
  if (!payload) {
    status.textContent = '이 프로젝트에서 받은 재설정 링크나 숫자 코드를 입력해 주세요.';
    return;
  }
  const { data, error } = await recovery.auth.verifyOtp(payload);
  if (error || !data.session || data.user?.email?.toLowerCase() !== requestedEmail) throw new Error('Invalid recovery');
  recoveryProof.reset();
  recoveryProof.hidden = true;
  recoveryPassword.hidden = false;
  status.textContent = '이메일을 확인했습니다. 새 비밀번호를 직접 입력해 주세요.';
}, '재설정 링크나 코드가 만료됐거나 이미 사용되었습니다. 메일을 다시 요청해 주세요.');

submitRecovery(recoveryPassword, async (values) => {
  const password = values.get('password');
  if (password !== values.get('repeat')) {
    status.textContent = '새 비밀번호 두 칸을 같은 값으로 입력해 주세요.';
    return;
  }
  const { error } = await recovery.auth.updateUser({ password });
  if (error) throw error;
  recoveryPassword.reset();
  recoveryPassword.hidden = true;
  const signIn = await remote.auth.signInWithPassword({ email: requestedEmail, password });
  if (signIn.error) {
    showLogin('remote', '비밀번호를 변경했습니다. 새 비밀번호로 로그인해 주세요.');
    return;
  }
  try {
    await importRecords();
  } catch {
    showLogin('remote', '비밀번호를 변경했습니다. 연결을 확인한 뒤 새 비밀번호로 다시 로그인해 주세요.');
  }
}, '비밀번호를 저장하지 못했습니다. 새 비밀번호를 확인하거나 재설정 메일을 다시 요청해 주세요.');

try {
  const answer = await fetch(`${base}/config`, { headers });
  if (!answer.ok) throw new Error('Import session unavailable');
  const { api, key } = await answer.json();
  hostedApi = api;
  remote = createClient(api, key, { auth: { autoRefreshToken: false, detectSessionInUrl: false } });
  recovery = createClient(api, key, {
    auth: { storageKey: 'housemanager-recovery', autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
  });
  if (new URLSearchParams(location.search).get('recover') === '1') openRecovery();
  else await importRecords();
} catch {
  status.textContent = '이전 도구에 연결할 수 없습니다.';
}
