import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Field, Input, Select } from '@/components/forms';
import {
  PLAN_LABELS, closeSubscriptionRequest, defaultPaidEndDate, fetchSubscriptionRequests, saveAccountPlan,
  type SubscriptionRequestRow,
} from '@/lib/accountPlan';
import { formatDate, todayISO } from '@/lib/format';

const pageSize = 20;
const statusLabels = { requested: '처리 대기', done: '처리 완료', cancelled: '취소' } as const;
const dateTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' });

/** 사이트 운영 관리자: 구독 신청을 확인하고, 결제 확인 후 요금제를 적용한다. */
export function AdminSubscriptionRequests() {
  const [status, setStatus] = useState<'requested' | 'done' | 'cancelled'>('requested');
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ total: number; rows: SubscriptionRequestRow[] } | 'forbidden' | 'error' | null>(null);
  const [applying, setApplying] = useState<string | null>(null);

  const load = useCallback(async () => {
    setList(null);
    try {
      setList(await fetchSubscriptionRequests(status, page, pageSize));
    } catch (error) {
      setList((error as { code?: string }).code === '42501' ? 'forbidden' : 'error');
    }
  }, [status, page]);

  useEffect(() => { void load(); }, [load]);

  async function cancel(id: string) {
    if (!confirm('이 구독 신청을 취소 처리할까요?')) return;
    await closeSubscriptionRequest(id, 'cancelled').catch((error: Error) => alert(error.message));
    await load();
  }

  return (
    <section aria-labelledby="admin-subscriptions-title" data-tone="sky" className="tinted-card rounded-2xl p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3">
          <h2 id="admin-subscriptions-title" className="text-xl font-bold">구독 신청</h2>
          {list && typeof list !== 'string' && <p role="status" className="text-sm tabular-nums text-slate-600">{statusLabels[status]} {list.total.toLocaleString('ko-KR')}건</p>}
        </div>
        <div className="w-36">
          <Select aria-label="신청 상태" value={status} onChange={(event) => { setPage(0); setStatus(event.target.value as typeof status); }}
            hint="처리 대기는 결제 확인 전인 신청입니다">
            {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </div>
      </div>
      <p className="mt-2 text-sm text-slate-600">신청자에게 결제 방법을 안내하고, 결제가 확인되면 <strong>요금제 적용</strong>을 눌러 주세요. 요금제 적용과 함께 신청이 처리 완료로 바뀝니다.</p>

      {list === null && <p role="status" className="mt-4 text-sm text-slate-600">구독 신청을 불러오는 중입니다.</p>}
      {list === 'forbidden' && <p role="alert" className="mt-4 text-sm text-slate-700">운영 관리자 권한이 필요합니다.</p>}
      {list === 'error' && <p role="alert" className="mt-4 text-sm text-slate-700">구독 신청을 불러오지 못했습니다. <button type="button" className="underline" onClick={() => void load()}>다시 시도</button></p>}
      {list && typeof list !== 'string' && (list.rows.length === 0
        ? <p className="mt-4 text-sm text-slate-600">{statusLabels[status]}인 신청이 없습니다.</p>
        : (
          <ul className="mt-4 divide-y divide-slate-200">
            {list.rows.map((row) => (
              <li key={row.id} className="space-y-2 py-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <p className="font-semibold">{row.account_name ?? row.login ?? '회원'} <span className="font-normal text-slate-600">{row.login}</span></p>
                    <p className="text-slate-700">
                      신청 <strong>{PLAN_LABELS[row.plan]}</strong> · 현재 {PLAN_LABELS[row.current_plan.plan]}
                      {row.current_plan.trial ? ' (무료 체험)' : ''}{row.current_plan.ends_at ? ` · ${formatDate(row.current_plan.ends_at)}까지` : ''}
                    </p>
                    <p className="text-slate-700">담당 {row.contact_name} · <a href={`tel:${row.phone}`} className="font-semibold text-blue-700 underline">{row.phone}</a></p>
                    {row.memo && <p className="whitespace-pre-line text-slate-600">요청: {row.memo}</p>}
                    <p className="text-xs text-slate-500">{dateTime.format(new Date(row.created_at))}</p>
                  </div>
                  {row.status === 'requested' && (
                    <div className="flex shrink-0 gap-2">
                      <Button type="button" className="!px-3 !py-2 text-xs" onClick={() => setApplying(applying === row.id ? null : row.id)}>요금제 적용</Button>
                      <Button type="button" variant="ghost" className="!px-3 !py-2 text-xs" onClick={() => void cancel(row.id)}>취소 처리</Button>
                    </div>
                  )}
                </div>
                {applying === row.id && <ApplyPlanForm row={row} onCancel={() => setApplying(null)} onDone={async () => { setApplying(null); await load(); }} />}
              </li>
            ))}
          </ul>
        ))}
      {list && typeof list !== 'string' && list.total > pageSize && (
        <nav aria-label="구독 신청 페이지" className="mt-4 flex items-center justify-center gap-2">
          <Button variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>이전</Button>
          <span className="px-2 text-sm text-slate-600">{page + 1} / {Math.ceil(list.total / pageSize)}쪽</span>
          <Button variant="ghost" disabled={(page + 1) * pageSize >= list.total} onClick={() => setPage(page + 1)}>다음</Button>
        </nav>
      )}
    </section>
  );
}

function ApplyPlanForm({ row, onCancel, onDone }: { row: SubscriptionRequestRow; onCancel: () => void; onDone: () => Promise<void> }) {
  const [endsAt, setEndsAt] = useState(() => defaultPaidEndDate(todayISO()));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function apply(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await saveAccountPlan({ ownerId: row.owner_id, plan: row.plan, endsAt, maxBuildings: '', maxUnits: '', maxMembers: '', maxStorageGb: '', note, trial: false });
      await closeSubscriptionRequest(row.id, 'done');
      await onDone();
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : '요금제를 적용하지 못했습니다.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={apply} className="grid gap-3 rounded-xl bg-white p-3 sm:grid-cols-3">
      <Field label="적용 요금제"><Input value={PLAN_LABELS[row.plan]} readOnly disabled /></Field>
      <Field label="이용 종료일">
        <Input type="date" value={endsAt} required disabled={busy} onChange={(event) => setEndsAt(event.target.value)}
          hint="결제한 기간의 마지막 날을 고르세요. 기본값은 오늘부터 1개월입니다. 연간 결제면 1년 뒤로 바꿔 주세요" />
      </Field>
      <Field label="메모">
        <Input value={note} maxLength={200} disabled={busy} onChange={(event) => setNote(event.target.value)} placeholder="예: 11/30 계좌이체 확인"
          hint="결제 확인 내용 등 운영자용 메모를 입력하세요" />
      </Field>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
        <Button type="submit" disabled={busy}>{busy ? '적용 중…' : '결제 확인, 요금제 적용'}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>닫기</Button>
        {error && <p role="alert" className="w-full text-sm text-red-700">{error}</p>}
      </div>
    </form>
  );
}
