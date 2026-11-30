import { useCallback, useEffect, useState } from 'react';
import { Button, Field, Input, Select } from '@/components/forms';
import { staffRoles, type StaffDirectory, type StaffRole } from '@/lib/staff';
import { supabase } from '@/lib/supabase';

export function BuildingStaff({ buildingId }: { buildingId: string }) {
  const [directory, setDirectory] = useState<StaffDirectory | null>(null);
  const [role, setRole] = useState<StaffRole>('viewer');
  const [link, setLink] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('owner_building_staff', { p_building: buildingId });
    if (error) setError('직원 권한을 불러오지 못했습니다.');
    else setDirectory(data as StaffDirectory);
  }, [buildingId]);

  useEffect(() => { void load(); }, [load]);

  async function issue() {
    setBusy(true);
    setError('');
    setNotice('');
    const { data, error } = await supabase.rpc('owner_issue_staff_invite', { p_building: buildingId, p_role: role });
    if (error) setError('직원 초대를 만들지 못했습니다.');
    else {
      setLink(`${window.location.origin}/staff#invite=${data}`);
      await load();
    }
    setBusy(false);
  }

  async function revoke(member: string | null) {
    setBusy(true);
    setError('');
    setNotice('');
    const { error } = await supabase.rpc('owner_revoke_staff', { p_building: buildingId, p_member: member });
    if (error) setError('권한을 해제하지 못했습니다.');
    else {
      if (member === null) setLink('');
      await load();
    }
    setBusy(false);
  }

  return (
    <details className="rounded-xl border border-gray-200 p-3 text-sm">
      <summary className="cursor-pointer font-semibold">직원 권한 관리</summary>
      <div className="mt-3 space-y-3">
        {error && <p role="alert" className="text-red-700">{error} <button type="button" className="underline" onClick={() => { setError(''); void load(); }}>다시 불러오기</button></p>}
        {directory && (
          <>
            <p className="text-gray-600">초대받은 직원은 이 건물의 이번 달 수납 현황을 볼 수 있습니다. 수납 담당은 납부 기록도 저장할 수 있습니다.</p>
            <Field label="초대 권한">
              <Select value={role} onChange={(event) => setRole(event.target.value as StaffRole)} hint="조회 전용은 수납 현황만 보고, 수납 담당은 납부 처리도 할 수 있습니다">
                {Object.entries(staffRoles).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select>
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={issue}>{directory.invite_expires_at ? '초대 다시 발급' : '직원 초대 링크 만들기'}</Button>
              {directory.invite_expires_at && <Button type="button" variant="ghost" disabled={busy} onClick={() => revoke(null)}>초대 취소</Button>}
            </div>
            {link && (
              <div className="space-y-2 rounded-lg bg-blue-50 p-3">
                <p>직원에게 24시간 동안 유효한 1회용 링크를 전달하세요.</p>
                <Input aria-label="직원 초대 링크" readOnly value={link} onFocus={(event) => event.target.select()} />
                <Button type="button" variant="ghost" onClick={async () => {
                  try { await navigator.clipboard.writeText(link); setNotice('링크를 복사했습니다.'); }
                  catch { setNotice('링크를 선택해 복사해 주세요.'); }
                }}>링크 복사</Button>
                {notice && <p role="status">{notice}</p>}
              </div>
            )}
            {directory.members.length === 0 ? <p className="text-gray-600">연결된 직원이 없습니다.</p> : (
              <ul className="divide-y divide-gray-100">
                {directory.members.map((member) => (
                  <li className="flex items-center justify-between gap-2 py-2" key={member.id}>
                    <div className="min-w-0 break-words"><p className="font-medium">{member.email ?? '이메일 없음'}</p><p className="text-xs text-gray-600">{staffRoles[member.role]}</p></div>
                    <Button type="button" variant="ghost" className="shrink-0" disabled={busy} onClick={() => revoke(member.id)}>접근 해제</Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {!error && !directory && <p role="status">직원 권한을 불러오는 중입니다.</p>}
      </div>
    </details>
  );
}
