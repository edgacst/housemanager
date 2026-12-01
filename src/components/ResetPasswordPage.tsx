import { useState, type FormEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { Button, Field } from '@/components/forms';
import { PasswordInput } from '@/components/PasswordInput';
import { supabase } from '@/lib/supabase';
import { portalPaths } from '@/lib/portalEntry';

/** 비밀번호 재설정 메일의 링크로 들어오면 새 비밀번호를 정한다. 링크가 만료됐으면 다시 요청하도록 안내한다. */
export function ResetPasswordPage({ signedIn }: { signedIn: boolean }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (password.length < 6) { setError('비밀번호는 6자 이상으로 정해 주세요.'); return; }
    if (password !== confirm) { setError('두 비밀번호가 같지 않습니다.'); return; }
    setBusy(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (updateError) {
      setError(/same|different/i.test(updateError.message) ? '이전과 다른 비밀번호로 정해 주세요.' : '비밀번호를 바꾸지 못했습니다. 재설정 링크를 다시 받아 주세요.');
      return;
    }
    setDone(true);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <main className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow-sm">
        <h1 className="flex items-center gap-2 text-xl font-bold text-gray-900"><KeyRound className="h-6 w-6 text-blue-600" aria-hidden="true" /> 새 비밀번호 설정</h1>
        {!signedIn && (
          <>
            <p className="text-sm text-gray-700">재설정 링크가 만료되었거나 이미 사용되었습니다. 로그인 화면의 [비밀번호를 잊으셨나요?]에서 링크를 다시 받아 주세요.</p>
            <a href={portalPaths.landlord} className="inline-block text-sm font-semibold text-blue-700 underline">로그인 화면으로</a>
          </>
        )}
        {signedIn && done && (
          <>
            <p role="status" className="text-sm text-green-700">비밀번호를 바꿨습니다. 다음 로그인부터 새 비밀번호를 쓰세요.</p>
            <Button type="button" className="w-full" onClick={() => window.location.replace(portalPaths.landlord)}>계속하기</Button>
          </>
        )}
        {signedIn && !done && (
          <form onSubmit={submit} className="space-y-3">
            <Field label="새 비밀번호" required>
              <PasswordInput autoComplete="new-password" value={password} disabled={busy} onChange={(event) => setPassword(event.target.value)} placeholder="6자 이상" />
            </Field>
            <Field label="새 비밀번호 확인" required>
              <PasswordInput autoComplete="new-password" value={confirm} disabled={busy} onChange={(event) => setConfirm(event.target.value)} />
            </Field>
            {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy}>{busy ? '저장 중…' : '비밀번호 바꾸기'}</Button>
          </form>
        )}
      </main>
    </div>
  );
}
