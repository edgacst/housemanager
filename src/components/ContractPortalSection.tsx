import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Select } from '@/components/forms';
import { ManagedTenantAccount } from '@/components/ManagedTenantAccount';
import { RepairPhotos } from '@/components/Attachments';
import { formatDate, todayISO } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { repairStatusKey, statusText } from '@/lib/statusTones';
import { repairStatuses, updateOwnerRepairStatus, type OwnerPortalOverview, type RepairRequest } from '@/lib/tenantPortal';

type ContractPortalSectionProps = { contractId: string; readOnly?: boolean } & (
  { section: 'account'; tenantName: string } | { section: 'repairs' }
);

export function ContractPortalSection(props: ContractPortalSectionProps) {
  const { contractId, section, readOnly = false } = props;
  const [overview, setOverview] = useState<OwnerPortalOverview | null>(null);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [accountRevision, setAccountRevision] = useState(0);

  const load = useCallback(async () => {
    setError('');
    const { data, error } = await supabase.rpc('owner_portal_overview', { p_contract_id: contractId });
    if (error) setError('세입자 포털 정보를 불러오지 못했습니다.');
    else setOverview(data as OwnerPortalOverview);
  }, [contractId]);

  useEffect(() => { void load(); }, [load]);

  async function issueInvite() {
    setBusy(true);
    setError('');
    setFeedback('');
    const { data, error } = await supabase.rpc('owner_issue_portal_invite', { p_contract_id: contractId }).returns<string>();
    if (error) {
      setError(error.code === 'P0001' ? error.message : '초대 링크를 만들지 못했습니다.');
    } else {
      setLink(`${window.location.origin}/tenant#invite=${data}`);
      await load();
    }
    setBusy(false);
  }

  async function revoke() {
    if (overview?.linked && !window.confirm('이 계약에 연결된 세입자 계정의 접근을 해제할까요?')) return;
    setBusy(true);
    setError('');
    setFeedback('');
    const { error } = await supabase.rpc('owner_revoke_portal_access', { p_contract_id: contractId });
    if (error) {
      setError('세입자 포털 접근을 해제하지 못했습니다.');
    } else {
      setLink('');
      setAccountRevision((value) => value + 1);
      await load();
    }
    setBusy(false);
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setFeedback('초대 링크를 복사했습니다.');
    } catch {
      setFeedback('링크를 선택해 복사해 주세요.');
    }
  }

  async function updateRepair(id: string, status: RepairRequest['status']) {
    setBusy(true);
    setError('');
    const { error } = await updateOwnerRepairStatus(id, status);
    if (error) setError('수리 상태를 저장하지 못했습니다.');
    else await load();
    setBusy(false);
  }

  return (
    <section className="space-y-3 rounded-xl border border-gray-200 p-4">
      {error && <p role="alert" className="text-sm text-red-700">{error} <button type="button" onClick={load} className="underline">새로고침</button></p>}
      {!error && !overview && <p role="status" className="text-sm text-gray-600">불러오는 중입니다.</p>}
      {overview && section === 'account' && readOnly && (
        <p className="text-sm text-gray-700">
          {overview.managed_username ? `세입자 아이디 ${overview.managed_username}` : overview.linked ? '세입자 이메일 계정 연결됨' : overview.invite_expires_at ? '초대 대기 중' : '연결된 계정 없음'}
          <span className="mt-1 block text-xs text-gray-500">세입자 계정 발급·초대·해제는 관리 권한이 있는 계정에서 할 수 있습니다.</span>
        </p>
      )}
      {overview && section === 'account' && !readOnly && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-gray-700">{overview.managed_username ? `세입자 아이디 ${overview.managed_username}` : overview.linked ? '세입자 이메일 계정 연결됨' : overview.invite_expires_at ? '초대 대기 중' : '연결된 계정 없음'}</p>
            <div className="flex flex-wrap gap-2">
              {(overview.linked || overview.invite_expires_at) && <Button type="button" variant="ghost" disabled={busy} onClick={revoke}>{overview.linked ? '연결 해제' : '초대 취소'}</Button>}
            </div>
          </div>
          {(!overview.linked || overview.managed_username) && <ManagedTenantAccount
            key={`${contractId}:${accountRevision}`}
            contractId={contractId}
            tenantName={props.tenantName}
            issuedUsername={overview.managed_username ?? null}
            onSaved={load}
          />}
          {!overview.linked && (
            <details className="text-sm text-gray-700">
              <summary className="cursor-pointer">기존 이메일 계정으로 초대</summary>
              <Button type="button" variant="ghost" className="mt-2" disabled={busy} onClick={issueInvite}>{overview.invite_expires_at ? '초대 다시 발급' : '초대 링크 만들기'}</Button>
            </details>
          )}
          {link && !overview.linked && (
            <div className="space-y-2 rounded-lg bg-blue-50 p-3">
              <p className="text-sm text-blue-900">24시간 동안 유효한 1회용 링크입니다. 이 계약의 세입자에게만 전달하세요.</p>
              <Input aria-label="세입자 초대 링크" readOnly value={link} onFocus={(event) => event.target.select()} />
              <Button type="button" variant="secondary" onClick={copyLink}>링크 복사</Button>
              {feedback && <p role="status" className="text-sm text-blue-800">{feedback}</p>}
            </div>
          )}
        </>
      )}
      {overview && section === 'repairs' && (
        overview.repairs.length === 0 ? <p className="text-sm text-gray-600">접수된 수리 요청이 없습니다.</p> : (
          <ul className="space-y-2">
            {overview.repairs.map((repair) => (
              <li key={repair.id} className="space-y-1 rounded-lg bg-gray-50 p-3 text-sm">
                <p className="break-words font-semibold">{repair.title}</p>
                <p className="whitespace-pre-wrap break-words text-gray-700">{repair.description}</p>
                <p className="text-xs text-gray-500">{formatDate(todayISO(new Date(repair.created_at)))}</p>
                <RepairPhotos repairId={repair.id} />
                <Select aria-label={`${repair.title} 처리 상태`} className={`font-semibold ${statusText(repairStatusKey(repair.status))}`} disabled={busy || readOnly} value={repair.status} onChange={(event) => updateRepair(repair.id, event.target.value as RepairRequest['status'])}>
                  {Object.entries(repairStatuses).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                </Select>
              </li>
            ))}
          </ul>
        )
      )}
    </section>
  );
}
