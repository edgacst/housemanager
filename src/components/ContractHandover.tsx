import { useEffect, useState, type FormEvent } from 'react';
import { Button, Field, Input, Textarea } from '@/components/forms';
import { parseExpenseAmount } from '@/lib/expenses';
import { formatDate, formatKRW, todayISO } from '@/lib/format';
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
type Settlement = {
  deposit_amount: number;
  arrears: number;
  repair_cost: number;
  other_cost: number;
  notes: string;
  balance: number;
  updated_at: string;
};

export function ContractHandover({ contract }: { contract: Contract }) {
  const [data, setData] = useState<{ lists: Checklist[]; settlement: Settlement | null } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const [lists, settlement] = await Promise.all([
        supabase.from('contract_checklists').select('phase,checked,notes').eq('contract_id', contract.id).abortSignal(controller.signal).returns<Checklist[]>(),
        supabase.from('contract_deposit_settlements').select('*').eq('contract_id', contract.id).abortSignal(controller.signal).maybeSingle<Settlement>(),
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
      <SettlementForm contract={contract} initial={data.settlement} />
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

const deductionFields = { arrears: '미납 월세·관리비', repair_cost: '수리비', other_cost: '기타 공제' } as const;
type Deduction = keyof typeof deductionFields;

function SettlementForm({ contract, initial }: { contract: Contract; initial: Settlement | null }) {
  const [saved, setSaved] = useState(initial);
  const [amounts, setAmounts] = useState<Record<Deduction, string>>({
    arrears: String(initial?.arrears ?? 0), repair_cost: String(initial?.repair_cost ?? 0), other_cost: String(initial?.other_cost ?? 0),
  });
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function toWon(value: string) {
    return value === '' || /^0+$/.test(value) ? 0 : parseExpenseAmount(value);
  }

  const arrears = toWon(amounts.arrears);
  const repair = toWon(amounts.repair_cost);
  const other = toWon(amounts.other_cost);
  const balance = arrears === null || repair === null || other === null ? null : contract.deposit - arrears - repair - other;

  async function save(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (balance === null) {
      setError('공제액을 0원 이상 2,147,483,647원 이하의 정수로 입력해 주세요.');
      return;
    }
    setBusy(true);
    const { data, error } = await supabase.rpc('owner_save_deposit_settlement', {
      p_contract_id: contract.id, p_expected_deposit: contract.deposit,
      p_arrears: arrears, p_repair_cost: repair, p_other_cost: other, p_notes: notes.trim(),
    });
    setBusy(false);
    if (error) setError(error.code === 'P0001' ? error.message : '보증금 정산을 저장하지 못했습니다.');
    else {
      setSaved(data as Settlement);
      setNotice('보증금 정산을 저장했습니다.');
    }
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-gray-200 p-4" onChange={() => { setNotice(''); setError(''); }}>
      <h3 className="font-semibold text-gray-900">보증금 정산</h3>
      <p className="text-sm text-gray-700">계약 보증금 <strong>{formatKRW(contract.deposit)}</strong></p>
      <fieldset disabled={busy} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          {(Object.keys(deductionFields) as Deduction[]).map((key) => (
            <Field key={key} label={deductionFields[key]}>
              <Input inputMode="numeric" pattern="[0-9]*" maxLength={10} value={amounts[key]} onChange={(event) => setAmounts({ ...amounts, [key]: event.target.value })} suffix="원" />
            </Field>
          ))}
        </div>
        <Field label="공제 근거 및 메모"><Textarea rows={2} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} /></Field>
      </fieldset>
      {balance !== null && <p className="rounded-lg bg-blue-50 p-3 text-sm font-semibold text-blue-900">{balance < 0 ? '추가 정산액' : '반환 예상액'} {formatKRW(Math.abs(balance))}</p>}
      {saved && <p className="text-xs text-gray-600">최근 저장 {formatDate(todayISO(new Date(saved.updated_at)))} · 기준 보증금 {formatKRW(saved.deposit_amount)} · {saved.balance < 0 ? '추가 정산' : '반환'} {formatKRW(Math.abs(saved.balance))}</p>}
      <Button type="submit" disabled={busy}>{busy ? '저장 중…' : '보증금 정산 저장'}</Button>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-green-700">{notice}</p>}
    </form>
  );
}
