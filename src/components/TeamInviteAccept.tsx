import { useState } from 'react';
import { UsersRound } from 'lucide-react';
import { Button } from '@/components/forms';
import { signOutWithDevicePush } from '@/lib/devicePush';
import { portalPaths } from '@/lib/portalEntry';
import { TEAM_ROLE_DESCRIPTIONS, TEAM_ROLE_LABELS, acceptTeamInvite, clearPendingInvite, type TeamContext } from '@/lib/team';

/** 로그인한 계정으로 팀원 초대를 수락한다. 초대 링크(#code=…) 또는 가입 전에 보관해 둔 코드로 연다. */
export function TeamInviteAccept({ code, email }: { code: string; email: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [joined, setJoined] = useState<TeamContext | null>(null);

  async function accept() {
    setBusy(true);
    setError('');
    try {
      setJoined(await acceptTeamInvite(code));
      clearPendingInvite();
    } catch (acceptError) {
      setError(acceptError instanceof Error ? acceptError.message : '초대를 수락하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  function skip() {
    clearPendingInvite();
    window.location.replace(portalPaths.landlord);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <main className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-sm">
        <h1 className="flex items-center gap-2 text-xl font-bold text-gray-900"><UsersRound className="h-6 w-6 text-blue-600" aria-hidden="true" /> 팀원 초대</h1>
        {joined ? (
          <>
            <p className="text-sm text-gray-700">
              <strong>{joined.company_name || '회사'}</strong>의 팀원이 되었습니다.
              {joined.role && <> 역할은 <strong>{TEAM_ROLE_LABELS[joined.role]}</strong>입니다. {TEAM_ROLE_DESCRIPTIONS[joined.role]}.</>}
            </p>
            <Button type="button" className="w-full" onClick={() => window.location.replace(portalPaths.landlord)}>관리 화면으로 가기</Button>
          </>
        ) : (
          <>
            <p className="text-sm text-gray-700">
              지금 로그인한 계정(<strong className="[overflow-wrap:anywhere]">{email}</strong>)으로 초대를 수락합니다.
              수락하면 초대한 회사의 건물과 계약을 정해진 역할 안에서 다루게 됩니다.
            </p>
            <ul className="list-disc space-y-1 pl-5 text-xs text-gray-600">
              <li>초대받은 이메일과 같은 계정이어야 하고, 이메일 인증을 마쳐야 합니다.</li>
              <li>직접 건물을 등록해 쓰고 있는 계정이나 다른 회사의 팀원인 계정은 수락할 수 없습니다. 팀원용으로 새 계정을 만들어 주세요.</li>
              <li>나중에 회사에서 나가거나 대표가 내보내면 회사 자료에 더 이상 접근할 수 없습니다.</li>
            </ul>
            {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
            <div className="flex flex-col gap-2">
              <Button type="button" disabled={busy} onClick={() => void accept()}>{busy ? '수락하는 중…' : '초대 수락'}</Button>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => void signOutWithDevicePush()}>다른 계정으로 로그인</Button>
              <button type="button" className="text-sm text-gray-500 underline" disabled={busy} onClick={skip}>수락하지 않고 계속</button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
