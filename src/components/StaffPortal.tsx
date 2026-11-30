import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Field, Input } from '@/components/forms';
import { PaymentModal } from '@/components/PaymentModal';
import { DeviceNotifications } from '@/components/DeviceNotifications';
import { signOutWithDevicePush } from '@/lib/devicePush';
import { formatDate, formatKRW } from '@/lib/format';
import { portalPaths } from '@/lib/portalEntry';
import { staffRoles, type StaffLedger, type StaffRow } from '@/lib/staff';
import { supabase } from '@/lib/supabase';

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
            <a href="/notices" className="text-sm font-medium text-blue-700 hover:underline">공지사항</a>
            <DeviceNotifications />
            <Button variant="ghost" onClick={signOutWithDevicePush}>로그아웃</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-4 p-4">
        <form data-tone="indigo" className="tinted-card space-y-3 rounded-2xl p-4 shadow-sm" onSubmit={claim}>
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
          <section data-tone="blue" className="tinted-card rounded-2xl p-4 shadow-sm" key={building.id}>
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
        {target && ledger && <PaymentModal open contractId={target.contract_id} ym={ledger.month} tenantName={`${target.room}호 · ${target.tenant}`}
          onClose={() => setTarget(null)} onSaved={load} />}
      </main>
    </div>
  );
}
