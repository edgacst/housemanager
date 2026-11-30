import { useState, type FormEvent } from 'react';
import { Button, Field, Input, Textarea } from '@/components/forms';
import { PrintReportButton, type PrintableReport } from '@/components/PrintReport';
import { parseExpenseAmount } from '@/lib/expenses';
import { formatBuildingRoom, formatDate, formatKRW, todayISO } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import type { Contract } from '@/lib/types';

type ArrearsItem = { period_ym: string; due_date: string; amount: number };
type RepairItem = { id: string; expense_date: string; amount: number; memo: string };
type SettlementSources = { arrears: ArrearsItem[]; repairs: RepairItem[] };
type Party = { tenant_name: string; building_name: string; room_number: string };

export type DepositSettlementRecord = {
  deposit_amount: number;
  arrears: number;
  repair_cost: number;
  other_cost: number;
  notes: string;
  balance: number;
  updated_at: string;
  report_details?: { party?: Party | null; arrears?: ArrearsItem[] | null; repairs?: RepairItem[] | null };
};

const deductionFields = { arrears: '미납 월세·관리비', repair_cost: '수리비', other_cost: '기타 공제' } as const;
type Deduction = keyof typeof deductionFields;
const deductions = Object.keys(deductionFields) as Deduction[];
const maxDeduction = 2_147_483_647;

function toWon(value: string) {
  if (value === '' || /^0+$/.test(value)) return 0;
  const amount = parseExpenseAmount(value);
  return amount !== null && amount <= maxDeduction ? amount : null;
}

function sumItems(items: { amount: number }[]) {
  return items.reduce((total, item) => total + item.amount, 0);
}

function settlementReport(saved: DepositSettlementRecord, contract: Contract, location: string): PrintableReport {
  const { party, arrears, repairs } = saved.report_details ?? {};
  const tables: PrintableReport['tables'] = [{
    title: '공제 내역',
    columns: ['항목', '공제액'],
    rows: deductions.map((key) => [deductionFields[key], formatKRW(saved[key])]),
    amounts: [1],
  }];
  if (arrears?.length) tables.push({
    title: '월별 미납 내역',
    columns: ['납부 대상 월', '납부 기한', '미납액'],
    rows: arrears.map((item) => [item.period_ym, formatDate(item.due_date), formatKRW(item.amount)]),
    amounts: [2],
  });
  if (repairs?.length) tables.push({
    title: '임차인 부담 수리비 내역',
    columns: ['지출일', '공제액'],
    rows: repairs.map((item) => [formatDate(item.expense_date), formatKRW(item.amount)]),
    amounts: [1],
  });
  return {
    title: '퇴거 보증금 정산서',
    period: `임차인 ${party?.tenant_name ?? contract.tenant_name}`,
    building: party ? formatBuildingRoom(party.building_name, party.room_number) : location,
    date: formatDate(todayISO(new Date(saved.updated_at))),
    summary: [
      { label: '계약 보증금', amount: formatKRW(saved.deposit_amount) },
      { label: '공제 합계', amount: formatKRW(saved.arrears + saved.repair_cost + saved.other_cost) },
      { label: saved.balance < 0 ? '추가 정산액' : '반환액', amount: formatKRW(Math.abs(saved.balance)) },
    ],
    note: '계약 보증금에서 아래 공제액을 차감해 정산했습니다.',
    tables,
  };
}

export function DepositSettlementForm({ contract, location, initial }: {
  contract: Contract;
  location: string;
  initial: DepositSettlementRecord | null;
}) {
  const [saved, setSaved] = useState(initial);
  const [amounts, setAmounts] = useState<Record<Deduction, string>>({
    arrears: String(initial?.arrears ?? 0), repair_cost: String(initial?.repair_cost ?? 0), other_cost: String(initial?.other_cost ?? 0),
  });
  const [arrearsItems, setArrearsItems] = useState(initial?.report_details?.arrears ?? null);
  const [repairItems, setRepairItems] = useState(initial?.report_details?.repairs ?? null);
  const [repairChoices, setRepairChoices] = useState<RepairItem[] | null>(null);
  const [selectedRepairs, setSelectedRepairs] = useState<string[]>([]);
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<'save' | keyof SettlementSources | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const arrears = toWon(amounts.arrears);
  const repair = toWon(amounts.repair_cost);
  const other = toWon(amounts.other_cost);
  const balance = arrears === null || repair === null || other === null ? null : contract.deposit - arrears - repair - other;
  const report = saved && !dirty && !busy && !repairChoices
    ? settlementReport(saved, contract, location) : null;

  function markChanged() {
    setDirty(true);
    setError('');
    setNotice('');
  }

  function editAmount(key: Deduction, value: string) {
    setAmounts((current) => ({ ...current, [key]: value }));
    if (key === 'arrears') setArrearsItems(null);
    if (key === 'repair_cost') setRepairItems(null);
    markChanged();
  }

  async function loadSources(kind: keyof SettlementSources) {
    setBusy(kind);
    setError('');
    setNotice('');
    const { data, error } = await supabase.rpc('owner_deposit_settlement_sources', { p_contract_id: contract.id });
    setBusy(null);
    if (error) {
      setError(kind === 'arrears' ? '미납 내역을 불러오지 못했습니다.' : '수리비 내역을 불러오지 못했습니다.');
      return;
    }
    const sources = data as SettlementSources;
    if (kind === 'arrears') {
      const total = sumItems(sources.arrears);
      if (total > maxDeduction) {
        setError('불러온 미납액이 한 번에 저장할 수 있는 한도를 초과합니다.');
        return;
      }
      setArrearsItems(sources.arrears);
      setAmounts((current) => ({ ...current, arrears: String(total) }));
      markChanged();
    } else {
      setSelectedRepairs(repairItems?.map((item) => item.id) ?? []);
      setRepairChoices(sources.repairs);
    }
  }

  function applyRepairs() {
    const items = repairChoices?.filter((item) => selectedRepairs.includes(item.id)) ?? [];
    const total = sumItems(items);
    if (total > maxDeduction) {
      setError('선택한 수리비가 한 번에 저장할 수 있는 한도를 초과합니다.');
      return;
    }
    setRepairItems(items);
    setAmounts((current) => ({ ...current, repair_cost: String(total) }));
    setRepairChoices(null);
    markChanged();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || repairChoices) return;
    setError('');
    setNotice('');
    if (balance === null) {
      setError('공제액을 0원 이상 2,147,483,647원 이하의 정수로 입력해 주세요.');
      return;
    }
    setBusy('save');
    const { data, error } = await supabase.rpc('owner_save_itemized_deposit_settlement', {
      p_contract_id: contract.id,
      p_expected_deposit: contract.deposit,
      p_arrears: arrears,
      p_repair_cost: repair,
      p_other_cost: other,
      p_notes: notes.trim(),
      p_sources: { arrears: arrearsItems, repairs: repairItems },
      p_expected_updated_at: saved?.updated_at ?? null,
    });
    setBusy(null);
    if (error) {
      setError(error.code === 'P0001' ? error.message : '보증금 정산을 저장하지 못했습니다.');
      return;
    }
    setSaved(data as DepositSettlementRecord);
    setDirty(false);
    setNotice('보증금 정산을 저장했습니다.');
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-gray-200 p-4">
      <h3 className="font-semibold text-gray-900">보증금 정산</h3>
      <p className="text-sm text-gray-700">계약 보증금 <strong>{formatKRW(contract.deposit)}</strong></p>
      <fieldset disabled={busy !== null} className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={busy !== null || repairChoices !== null} onClick={() => void loadSources('arrears')}>
            {busy === 'arrears' ? '불러오는 중…' : '미납액 불러오기'}
          </Button>
          <Button type="button" variant="secondary" disabled={busy !== null || repairChoices !== null} aria-expanded={repairChoices !== null} onClick={() => void loadSources('repairs')}>
            {busy === 'repairs' ? '불러오는 중…' : '수리비 선택'}
          </Button>
        </div>
        {repairChoices && <div className="space-y-2 rounded-lg border border-blue-100 bg-blue-50 p-3">
          {repairChoices.length > 0 ? <>
            <p className="text-sm font-medium text-blue-950">임차인 부담으로 확인한 수리비를 선택해 주세요.</p>
            <ul className="max-h-52 space-y-1 overflow-y-auto">
              {repairChoices.map((item) => (
                <li key={item.id}>
                  <label className="flex items-start gap-2 rounded-md bg-white p-2 text-sm text-gray-800">
                    <input className="mt-0.5 h-4 w-4 shrink-0 accent-blue-600" type="checkbox" checked={selectedRepairs.includes(item.id)} onChange={(event) => {
                      const checked = event.target.checked;
                      setSelectedRepairs((current) => checked ? [...current, item.id] : current.filter((id) => id !== item.id));
                    }} />
                    <span className="min-w-0 break-words">
                      {formatDate(item.expense_date)} · <strong>{formatKRW(item.amount)}</strong>
                      {item.memo && <span className="block text-xs text-gray-600">{item.memo}</span>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </> : <p className="text-sm text-blue-950">이 계약 기간에 해당 호실로 등록된 수리비가 없습니다.</p>}
          <div className="flex flex-wrap gap-2">
            {repairChoices.length > 0 && <Button type="button" onClick={applyRepairs}>선택한 수리비 반영</Button>}
            <Button type="button" variant="secondary" onClick={() => { setRepairChoices(null); setError(''); }}>
              {repairChoices.length ? '취소' : '닫기'}
            </Button>
          </div>
        </div>}
        <div className="grid gap-3 sm:grid-cols-3">
          {deductions.map((key) => (
            <Field key={key} label={deductionFields[key]}>
              <Input aria-label={deductionFields[key]} inputMode="numeric" maxLength={13} value={amounts[key]} hint={`보증금에서 뺄 ${deductionFields[key]} 금액을 원 단위로 입력하세요. 공제할 금액이 없으면 0`}
                onChange={(event) => editAmount(key, event.target.value)} suffix="원" />
            </Field>
          ))}
        </div>
        {arrearsItems && (arrearsItems.length ? <details className="text-sm text-gray-700">
          <summary className="cursor-pointer">불러온 미납 내역 {arrearsItems.length}건</summary>
          <ul className="mt-1 space-y-1 pl-4">
            {arrearsItems.map((item) => <li key={item.period_ym}>{item.period_ym} · {formatKRW(item.amount)}</li>)}
          </ul>
        </details> : <p className="text-sm text-gray-600">불러올 미납액이 없습니다.</p>)}
        {repairItems && <p className="text-sm text-gray-600">선택한 수리비 {repairItems.length}건</p>}
        <Field label="공제 근거 및 내부 메모"><Textarea rows={2} maxLength={2000} value={notes} onChange={(event) => { setNotes(event.target.value); markChanged(); }} /></Field>
      </fieldset>
      {balance !== null && <p className="rounded-lg bg-blue-50 p-3 text-sm font-semibold text-blue-900">{balance < 0 ? '추가 정산액' : '반환 예상액'} {formatKRW(Math.abs(balance))}</p>}
      {saved && <p className="text-xs text-gray-600">최근 저장 {formatDate(todayISO(new Date(saved.updated_at)))} · 기준 보증금 {formatKRW(saved.deposit_amount)} · {saved.balance < 0 ? '추가 정산' : '반환'} {formatKRW(Math.abs(saved.balance))}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy !== null || repairChoices !== null}>{busy === 'save' ? '저장 중…' : '보증금 정산 저장'}</Button>
        <PrintReportButton report={report} label="정산서 인쇄 / PDF" />
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-green-700">{notice}</p>}
    </form>
  );
}
