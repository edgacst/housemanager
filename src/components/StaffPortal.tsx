import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Field, Input, Select } from '@/components/forms';
import { Modal } from '@/components/Modal';
import { DeviceNotifications } from '@/components/DeviceNotifications';
import { paymentAmount } from '@/lib/billing';
import { signOutWithDevicePush } from '@/lib/devicePush';
import { formatDate, formatKRW, todayISO } from '@/lib/format';
import { portalPaths } from '@/lib/portalEntry';
import { staffRoles, type StaffLedger, type StaffRow } from '@/lib/staff';
import { supabase } from '@/lib/supabase';
import type { PaymentStatus } from '@/lib/types';

const labels = { paid: '완납', partial: '일부납', unpaid: '미납' };

export function StaffPortal({ showLandlordLink }: { showLandlordLink: boolean }) {
  const [ledger, setLedger] = useState<StaffLedger | null>(null);
  const [code, setCode] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('invite') ?? '');
  const [target, setTarget] = useState<StaffRow | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('staff_ledger');
    if (error) {
      setLedger(null);
      setError('담당 건물을 불러오지 못했습니다.');
    } else setLedger(data as StaffLedger);
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function claim(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const { error } = await supabase.rpc('claim_staff_invite', { p_code: code.trim() });
    if (error) setError(error.code === 'P0001' ? error.message : '초대를 연결하지 못했습니다.');
    else {
      setCode('');
      history.replaceState(null, '', '/staff');
      setNotice('건물 권한이 연결되었습니다.');
      await load();
    }
    setBusy(false);
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 p-4">
          <h1 className="text-lg font-bold text-blue-900">하우스매니저 직원 포털</h1>
          <div className="flex flex-wrap items-center gap-2">
            {showLandlordLink && <a href={portalPaths.landlord} className="text-sm font-medium text-blue-700">임대인 화면</a>}
            <DeviceNotifications />
            <Button variant="ghost" onClick={signOutWithDevicePush}>로그아웃</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-4 p-4">
        <form className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" onSubmit={claim}>
          <Field label="직원 초대 코드"><Input value={code} onChange={(event) => setCode(event.target.value)} required maxLength={64} autoComplete="off" spellCheck={false} /></Field>
          <Button type="submit" disabled={busy}>건물 권한 연결</Button>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {notice && <p role="status" className="text-sm text-green-700">{notice}</p>}
        </form>
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-bold text-gray-900">{ledger ? `${ledger.month} 수납 현황` : '수납 현황'}</h2>
          <Button variant="ghost" onClick={() => { setError(''); void load(); }}>새로고침</Button>
        </div>
        {!ledger && !error && <p role="status">담당 건물을 불러오는 중입니다.</p>}
        {ledger?.buildings.length === 0 && <p className="rounded-xl bg-white p-4 text-sm text-gray-600">연결된 건물이 없습니다.</p>}
        {ledger?.buildings.map((building) => (
          <section className="rounded-2xl bg-white p-4 shadow-sm" key={building.id}>
            <h3 className="font-bold text-gray-900">{building.name}</h3>
            <p className="mt-1 text-sm text-gray-600">호실 {building.unit_count}실 · {staffRoles[building.role]}</p>
            {building.rows.length === 0 && <p className="mt-3 text-sm text-gray-600">이번 달 수납 대상이 없습니다.</p>}
            <ul className="mt-3 divide-y divide-gray-100">
              {building.rows.map((row) => (
                <li className="flex flex-wrap items-center justify-between gap-2 py-2" key={row.contract_id}>
                  <div><p className="text-sm font-semibold">{row.room}호 · {row.tenant}</p><p className="text-xs text-gray-600">{formatDate(row.due_date)} · {formatKRW(row.payment?.amount ?? 0)} / {formatKRW(row.expected)} · {row.payment ? labels[row.payment.status] : '기록 없음'}</p></div>
                  {building.role === 'operator' && <Button variant="secondary" onClick={() => setTarget(row)}>납부 처리</Button>}
                </li>
              ))}
            </ul>
          </section>
        ))}
        {target && ledger && <StaffPayment row={target} month={ledger.month} onClose={() => setTarget(null)} onSaved={async () => { setTarget(null); setNotice('납부 기록을 저장했습니다.'); await load(); }} />}
      </main>
    </div>
  );
}

function StaffPayment({ row, month, onClose, onSaved }: { row: StaffRow; month: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const [status, setStatus] = useState<PaymentStatus>(row.payment?.status ?? 'paid');
  const [amount, setAmount] = useState(String(row.payment?.amount ?? ''));
  const [date, setDate] = useState(row.payment?.date ?? todayISO());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const paid = paymentAmount(status, Number(amount), row.expected);
    if (paid === null) { setError('일부납 금액이 월 납부액보다 작은지 확인해 주세요.'); return; }
    setBusy(true);
    setError('');
    const { error } = await supabase.rpc('staff_record_payment', {
      p_contract: row.contract_id, p_month: month, p_status: status, p_amount: paid,
      p_date: status === 'unpaid' ? null : date, p_expected: row.payment,
    });
    setBusy(false);
    if (error) setError(error.code === 'P0001' ? error.message : '납부 기록을 저장할 권한이 없거나 기록이 변경되었습니다.');
    else await onSaved();
  }

  return (
    <Modal open title={`${row.room}호 납부 처리`} onClose={() => { if (!busy) onClose(); }}>
      <form onSubmit={save} className="space-y-3">
        <p className="text-sm">월 납부액 {formatKRW(row.expected)}</p>
        <Field label="납부 상태"><Select value={status} onChange={(event) => setStatus(event.target.value as PaymentStatus)}>{Object.entries(labels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</Select></Field>
        {status === 'partial' && <Field label="납부액"><Input required type="number" min={1} max={row.expected - 1} value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>}
        {status !== 'unpaid' && <Field label="실제 납부일"><Input required type="date" value={date} max={todayISO()} onChange={(event) => setDate(event.target.value)} /></Field>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <Button type="submit" disabled={busy}>저장</Button>
      </form>
    </Modal>
  );
}
