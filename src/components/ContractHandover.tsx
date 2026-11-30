import { useEffect, useState, type FormEvent } from 'react';
import { Button, Field, Textarea } from '@/components/forms';
import { DepositSettlementForm, type DepositSettlementRecord } from '@/components/DepositSettlement';
import { supabase } from '@/lib/supabase';
import type { Contract } from '@/lib/types';

const checklists = {
  move_in: {
    title: '입주 체크리스트',
    items: { condition: '시설 상태 점검', keys: '열쇠·출입수단 인계', meters: '전기·수도·가스 검침', documents: '계약서 및 입주 안내 전달' },
  },
  move_out: {
    title: '퇴거 체크리스트',
    items: { condition: '시설 상태 및 원상복구 확인', keys: '열쇠·출입수단 회수', meters: '전기·수도·가스 최종 검침', balance: '월세·관리비 잔액 확인', deposit: '보증금 반환 확인' },
  },
};

type Phase = keyof typeof checklists;
type Checklist = { phase: Phase; checked: string[]; notes: string };
export function ContractHandover({ contract, location }: { contract: Contract; location: string }) {
  const [data, setData] = useState<{ lists: Checklist[]; settlement: DepositSettlementRecord | null } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const [lists, settlement] = await Promise.all([
        supabase.from('contract_checklists').select('phase,checked,notes').eq('contract_id', contract.id).abortSignal(controller.signal).returns<Checklist[]>(),
        supabase.from('contract_deposit_settlements').select('*').eq('contract_id', contract.id).abortSignal(controller.signal).maybeSingle<DepositSettlementRecord>(),
      ]);
      if (controller.signal.aborted) return;
      if (lists.error || settlement.error) setError(true);
      else setData({ lists: lists.data, settlement: settlement.data });
    }
    void load();
    return () => controller.abort();
  }, [contract.id, attempt]);

  if (error) return <p role="alert" className="text-sm text-red-700">입주·퇴거 기록을 불러오지 못했습니다. <button className="underline" onClick={() => { setError(false); setAttempt(attempt + 1); }}>다시 시도</button></p>;
  if (!data) return <p role="status" className="text-sm text-gray-600">기록을 불러오는 중입니다.</p>;

  return (
    <div className="space-y-3">
      {(['move_in', 'move_out'] as const).map((phase) => (
        <ChecklistForm key={phase} contractId={contract.id} phase={phase} initial={data.lists.find((item) => item.phase === phase)} />
      ))}
      <DepositSettlementForm contract={contract} location={location} initial={data.settlement} />
    </div>
  );
}

function ChecklistForm({ contractId, phase, initial }: { contractId: string; phase: Phase; initial?: Checklist }) {
  const [checked, setChecked] = useState(initial?.checked ?? []);
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const { title, items } = checklists[phase];

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    setError(false);
    const { error } = await supabase.from('contract_checklists')
      .upsert({ contract_id: contractId, phase, checked, notes: notes.trim() }, { onConflict: 'contract_id,phase' });
    setBusy(false);
    setError(Boolean(error));
    setMessage(error ? '체크리스트를 저장하지 못했습니다.' : '체크리스트를 저장했습니다.');
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-gray-200 p-4" onChange={() => setMessage('')}>
      <fieldset disabled={busy} className="space-y-2">
        <legend className="mb-2 font-semibold text-gray-900">{title}</legend>
        {Object.entries(items).map(([id, label]) => (
          <label key={id} className="flex items-start gap-2 text-sm text-gray-800">
            <input className="mt-0.5 h-4 w-4 accent-blue-600" type="checkbox" checked={checked.includes(id)} onChange={(event) => {
              setChecked(event.target.checked ? [...checked, id] : checked.filter((value) => value !== id));
            }} />
            <span>{label}</span>
          </label>
        ))}
        <Field label="검침값 및 메모"><Textarea rows={2} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} /></Field>
      </fieldset>
      <Button type="submit" variant="secondary" disabled={busy}>{busy ? '저장 중…' : `${title} 저장`}</Button>
      {message && <p role={error ? 'alert' : 'status'} className={`text-sm ${error ? 'text-red-700' : 'text-green-700'}`}>{message}</p>}
    </form>
  );
}
