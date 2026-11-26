import { useState } from 'react';
import { Button, Textarea } from '@/components/forms';
import { useAuth } from '@/lib/auth';
import { tenantAccountRequest } from '@/lib/managedTenant';

interface ManagedTenantAccountProps {
  contractId: string;
  tenantName: string;
  issuedUsername: string | null;
  onSaved: () => Promise<void>;
}

export function ManagedTenantAccount({ contractId, tenantName, issuedUsername, onSaved }: ManagedTenantAccountProps) {
  const { session } = useAuth();
  const [handoff, setHandoff] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function issueCredentials() {
    if (!session || busy) return;
    if (issuedUsername && !window.confirm('새 비밀번호를 발급하고 기존 비밀번호를 폐기할까요?')) return;
    setBusy(true);
    setError('');
    setNotice('');
    setHandoff('');
    try {
      const { username, password } = issuedUsername
        ? { username: issuedUsername, ...await tenantAccountRequest<{ password: string }>('reset', { contractId }, session.access_token) }
        : await tenantAccountRequest<{ username: string; password: string }>('issue', { contractId }, session.access_token);
      setHandoff([
        `${tenantName.trim() || '세입자'}님, 아래 주소에서 아이디와 비밀번호로 로그인하시면 임차 정보를 확인하실 수 있습니다.`,
        '',
        `주소 ${window.location.origin}/tenant`,
        `아이디 ${username}`,
        `비밀번호 ${password}`,
      ].join('\n'));
      setNotice(issuedUsername ? '새 비밀번호를 발급했습니다.' : '계정을 발급해 이 계약에 연결했습니다.');
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : '세입자 계정을 처리하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-xl bg-blue-50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-blue-900">{issuedUsername ? '재발급하면 같은 아이디로 새 비밀번호를 사용합니다.' : '아이디와 비밀번호를 무작위로 만들어 이 계약에 연결합니다.'}</p>
        <Button type="button" disabled={busy || !session} onClick={issueCredentials}>
          {busy ? '발급 중…' : issuedUsername ? '새 비밀번호 자동 발급' : '세입자 계정 자동 발급'}
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-blue-900">{notice}</p>}
      {handoff && (
        <div className="space-y-2">
          <p className="text-sm text-blue-900">로그인 정보를 세입자 본인에게 전달하세요. 비밀번호는 이 화면을 닫으면 다시 표시되지 않습니다.</p>
          <Textarea aria-label="세입자 로그인 정보" readOnly value={handoff} rows={6} onFocus={(event) => event.target.select()} />
          <Button type="button" variant="secondary" onClick={async () => {
            try { await navigator.clipboard.writeText(handoff); setNotice('로그인 정보를 복사했습니다.'); }
            catch { setNotice('위의 로그인 정보를 직접 선택해 복사해 주세요.'); }
          }}>로그인 정보 복사</Button>
        </div>
      )}
    </div>
  );
}
