import { useState, type ReactNode } from 'react';
import { Receipt } from 'lucide-react';
import { Button, Field, Select } from '@/components/forms';
import { formatBuildingRoom, formatDate, todayISO } from '@/lib/format';
import { repairStatuses, updateOwnerRepairStatus, type RepairRequest } from '@/lib/tenantPortal';
import { useRepairHistory, type RepairHistoryStatus } from '@/lib/useRepairHistory';
import type { Building } from '@/lib/types';
import { RepairPhotos } from '@/components/Attachments';
import { repairStatusKey, statusText } from '@/lib/statusTones';
import { useTeamAccess } from '@/lib/teamAccess';

const statusOptions = Object.entries(repairStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>);

export function RepairHistoryPage({ buildings, backAction, onViewExpenses }: {
  buildings: Building[];
  backAction: ReactNode;
  onViewExpenses: () => void;
}) {
  const canManage = useTeamAccess().can('manage');
  const [buildingId, setBuildingId] = useState('');
  const [status, setStatus] = useState<RepairHistoryStatus>('all');
  const [page, setPage] = useState(1);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string } | null>(null);
  const { history, loading, refresh } = useRepairHistory(buildingId, status, page);

  async function changeStatus(repair: RepairRequest, next: RepairRequest['status']) {
    if (saving || loading || repair.status === next) return;
    setSaving(true);
    setFeedback(null);
    const { error } = await updateOwnerRepairStatus(repair.id, next);
    setSaving(false);
    if (error) setFeedback({ error: true, message: '수리 상태를 저장하지 못했습니다. 다시 시도해 주세요.' });
    else {
      setFeedback({ error: false, message: `수리 요청을 ‘${repairStatuses[next]}’ 상태로 변경했습니다.` });
      refresh();
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h1 className="text-2xl font-bold text-gray-900">수리 내역</h1>
        {backAction}
      </div>
      <div data-tone="gold" className="tinted-card flex flex-wrap items-end gap-3 rounded-2xl p-4 shadow-sm">
        <div className="grid min-w-0 flex-1 basis-56 grid-cols-2 gap-3">
          <Field label="건물">
            <Select className="![appearance:auto]" aria-label="수리 건물" value={buildingId} disabled={saving}
              onChange={(event) => { setBuildingId(event.target.value); setPage(1); setFeedback(null); }}>
              <option value="">전체 건물</option>
              {buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}
            </Select>
          </Field>
          <Field label="처리 상태">
            <Select className="![appearance:auto]" aria-label="수리 상태 필터" value={status} disabled={saving}
              onChange={(event) => { setStatus(event.target.value as RepairHistoryStatus); setPage(1); setFeedback(null); }}>
              <option value="all">전체 상태</option>
              <option value="open">미완료</option>
              {statusOptions}
            </Select>
          </Field>
        </div>
        <Button type="button" variant="secondary" onClick={onViewExpenses}><Receipt aria-hidden="true" size={16} /> 수리비 내역</Button>
      </div>
      {feedback && <p role={feedback.error ? 'alert' : 'status'} className={`text-sm ${feedback.error ? 'text-red-700' : 'text-emerald-700'}`}>{feedback.message}</p>}
      {history === null && (
        <div className="space-y-3 rounded-2xl bg-white p-5">
          <p role="alert" className="text-sm text-red-700">수리 내역을 불러오지 못했습니다.</p>
          <Button type="button" variant="secondary" disabled={loading} onClick={refresh}>다시 시도</Button>
        </div>
      )}
      {history === undefined && <p role="status" className="rounded-2xl bg-white p-5 text-sm text-gray-600">수리 내역을 불러오는 중입니다.</p>}
      {history && (
        <section aria-label="수리 요청 목록" aria-busy={loading} data-tone="orange" className="tinted-card overflow-hidden rounded-2xl shadow-sm">
          <div className="tint-divider flex min-h-14 flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <h2 className="text-sm font-bold text-gray-900">수리 요청 {history.total.toLocaleString('ko-KR')}건</h2>
            {history.pages > 1 && (
              <div className="flex items-center gap-2" aria-label="수리 내역 페이지">
                <Button type="button" variant="secondary" className="!px-2.5 !py-1 text-xs" disabled={history.page <= 1 || loading || saving}
                  onClick={() => setPage(history.page - 1)}>이전</Button>
                <span className="text-xs tabular-nums text-gray-600">{history.page} / {history.pages}</span>
                <Button type="button" variant="secondary" className="!px-2.5 !py-1 text-xs" disabled={history.page >= history.pages || loading || saving}
                  onClick={() => setPage(history.page + 1)}>다음</Button>
              </div>
            )}
          </div>
          {history.items.length === 0 ? <p className="p-6 text-center text-sm text-gray-600">선택한 조건의 수리 요청이 없습니다.</p> : (
            <ul className="divide-y divide-orange-200/65">
              {history.items.map((repair) => (
                <li key={repair.id} className="px-4 py-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 basis-40">
                      <h3 className="break-words text-sm font-semibold text-gray-900">{repair.title}</h3>
                      <p className="mt-0.5 break-words text-xs text-gray-600">
                        {formatBuildingRoom(repair.building_name, repair.room_number)} · 접수 {formatDate(todayISO(new Date(repair.created_at)))}
                      </p>
                    </div>
                    <Select aria-label={`${repair.title} 처리 상태`} className={`!w-auto !py-1.5 !pl-2.5 !pr-1 !text-sm ![appearance:auto] font-semibold ${statusText(repairStatusKey(repair.status))}`}
                      value={repair.status} disabled={saving || loading || !canManage} onChange={(event) => void changeStatus(repair, event.target.value as RepairRequest['status'])}>
                      {statusOptions}
                    </Select>
                  </div>
                  <details className="mt-1.5 text-sm text-gray-700">
                    <summary className="cursor-pointer text-blue-700">요청 내용</summary>
                    <p className="mt-1.5 whitespace-pre-wrap break-words">{repair.description}</p>
                  </details>
                  <div className="mt-1.5"><RepairPhotos repairId={repair.id} /></div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
