import { useState, type FormEvent } from 'react';
import { Button, Field, Input } from '@/components/forms';
import { Modal } from '@/components/Modal';
import { formatDate, formatKRW, nextYM } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import type { Contract, ContractTerms } from '@/lib/types';

function Terms({ terms }: { terms: ContractTerms }) {
  return (
    <dl className="mt-1.5 space-y-1 text-xs text-gray-700">
      <div><dt className="sr-only">계약 기간</dt><dd>{formatDate(terms.start_date)} ~ {formatDate(terms.end_date)}</dd></div>
      <div className="flex flex-wrap gap-x-1"><dt>보증금</dt><dd className="font-semibold">{formatKRW(terms.deposit)}</dd></div>
      <div className="flex flex-wrap gap-x-1"><dt>월세</dt><dd className="font-semibold">{formatKRW(terms.monthly_rent)}</dd></div>
      <div className="flex flex-wrap gap-x-1"><dt>관리비</dt><dd className="font-semibold">{formatKRW(terms.maintenance_fee)}</dd></div>
    </dl>
  );
}

export function RenewalHistory({ contract, today, disabled, onRenew }: { contract: Contract; today: string; disabled: boolean; onRenew: () => void }) {
  const history = contract.renewal_history ?? [];

  return (
    <section aria-labelledby="contract-renewal-title" className="space-y-3 rounded-xl border border-gray-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="contract-renewal-title" className="font-bold text-gray-900">계약 갱신 이력</h3>
        {contract.status === 'active' && <Button variant="secondary" type="button" disabled={disabled} onClick={onRenew}>계약 갱신</Button>}
      </div>
      {history.length === 0 ? <p className="text-xs text-gray-600">등록된 갱신 이력이 없습니다.</p> : (
        <ul className="space-y-2">
          {[...history].reverse().map((renewal) => (
            <li key={renewal.next.start_date} className="rounded-lg bg-gray-50 p-2.5">
              <details>
                <summary className="cursor-pointer text-sm font-semibold text-gray-900">
                  {formatDate(renewal.next.start_date)} 갱신{renewal.next.start_date > today && ' 예정'}
                </summary>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <div><p className="text-xs font-semibold text-gray-600">갱신 전</p><Terms terms={renewal.previous} /></div>
                  <div><p className="text-xs font-semibold text-blue-700">갱신 후</p><Terms terms={renewal.next} /></div>
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function RenewalForm({ contract, onClose, onSaved }: { contract: Contract; onClose: () => void; onSaved: () => Promise<void> }) {
  const start = new Date(Date.parse(`${contract.end_date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const month = start.slice(0, 7);
  const billingMonth = start.endsWith('-01') ? month : nextYM(month);
  const [end, setEnd] = useState('');
  const [deposit, setDeposit] = useState(String(contract.deposit));
  const [rent, setRent] = useState(String(contract.monthly_rent));
  const [fee, setFee] = useState(String(contract.maintenance_fee));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!end || end <= start) {
      setError('새 종료일은 갱신 시작일 이후여야 합니다.');
      return;
    }
    const amounts = [deposit, rent, fee].map((value) => /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value.trim()) ? Number(value.replace(/,/g, '')) : NaN);
    if (amounts.some((amount) => !Number.isInteger(amount) || amount > 2_147_483_647)
      || amounts[1] + amounts[2] > 2_147_483_647) {
      setError('보증금, 월세, 관리비는 0원 이상 정수로 입력해 주세요.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { start_date, end_date, unit_id, deposit, monthly_rent, maintenance_fee, tenant_name, tenant_phone } = contract;
      const { error } = await supabase.rpc('owner_renew_contract', {
        p_contract: contract.id,
        p_expected: { start_date, end_date, unit_id, deposit, monthly_rent, maintenance_fee, tenant_name, tenant_phone },
        p_end_date: end, p_deposit: amounts[0], p_monthly_rent: amounts[1], p_maintenance_fee: amounts[2],
      });
      if (error) {
        setError(error.code === 'P0001' ? error.message : '계약 갱신을 저장하지 못했습니다. 다시 시도해 주세요.');
        return;
      }
      await onSaved();
    } catch {
      setError('계약 갱신을 저장하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open title="계약 갱신" onClose={() => { if (!busy) onClose(); }}>
      <form className="space-y-4" onSubmit={save}>
        <p className="text-sm font-semibold text-gray-900">{contract.tenant_name}</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="갱신 시작일"><Input type="date" value={start} readOnly className="min-w-0 bg-gray-50" /></Field>
          <Field label="새 종료일" required><Input name="end_date" type="date" required min={start} value={end} disabled={busy} onChange={(event) => setEnd(event.target.value)} /></Field>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Field label="새 보증금" required><Input name="deposit" inputMode="numeric" required value={deposit} disabled={busy} onChange={(event) => setDeposit(event.target.value)} /></Field>
          <Field label="새 월세" required><Input name="monthly_rent" inputMode="numeric" required value={rent} disabled={busy} onChange={(event) => setRent(event.target.value)} /></Field>
          <Field label="새 관리비" required><Input name="maintenance_fee" inputMode="numeric" required value={fee} disabled={busy} onChange={(event) => setFee(event.target.value)} /></Field>
        </div>
        <p className="text-sm text-gray-600">새 월세와 관리비는 {billingMonth.replace('-', '년 ')}월분부터 청구에 반영됩니다.</p>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>취소</Button>
          <Button type="submit" disabled={busy}>{busy ? '저장 중…' : '갱신 저장'}</Button>
        </div>
      </form>
    </Modal>
  );
}
