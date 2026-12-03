import { useState, type ReactNode } from 'react';
import { Button, Field, Input, Select } from '@/components/forms';
import { PaymentModal } from '@/components/PaymentModal';
import { ReceiptPrintButton } from '@/components/ReceiptPrintButton';
import { formatBuildingRoom, formatDate, formatKRW } from '@/lib/format';
import { useMonthlyReceipts } from '@/lib/useMonthlyReceipts';
import { statusText } from '@/lib/statusTones';
import { ContractLink } from '@/components/ContractLink';
import type { Building, Contract, Unit } from '@/lib/types';

interface ReceiptsPageProps {
  buildings: Building[];
  units: Unit[];
  contracts: Contract[];
  today: string;
  backAction: ReactNode;
  reloadPayments: () => Promise<void>;
}

export function ReceiptsPage({ buildings, units, contracts, today, backAction, reloadPayments }: ReceiptsPageProps) {
  const currentMonth = today.slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState('');
  const [buildingId, setBuildingId] = useState('');
  const [target, setTarget] = useState<{ contract: Contract; month: string } | null>(null);
  const month = selectedMonth || currentMonth;
  const { receipts, reloadReceipts } = useMonthlyReceipts(month, today);
  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  const contractById = new Map(contracts.map((contract) => [contract.id, contract]));
  const buildingNames = new Map(buildings.map((building) => [building.id, building.name]));
  const rows = receipts?.flatMap((receipt) => {
    const contract = contractById.get(receipt.contract_id);
    const unit = unitById.get(contract?.unit_id ?? '');
    if (buildingId && unit?.building_id !== buildingId) return [];
    return [{ receipt, contract, location: formatBuildingRoom(buildingNames.get(unit?.building_id ?? ''), unit?.room_number) }];
  });
  const total = rows?.reduce((sum, { receipt }) => sum + receipt.amount_paid, 0) ?? 0;

  function changeMonth(value: string) {
    if (value && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || value > currentMonth)) return;
    const nextMonth = value === currentMonth ? '' : value;
    if (nextMonth === selectedMonth) return;
    setSelectedMonth(nextMonth);
    reloadReceipts();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h1 className="text-2xl font-bold text-gray-900">입금 내역</h1>
        {backAction}
      </div>
      <div data-tone="blue" className="tinted-card grid grid-cols-2 gap-3 rounded-2xl p-4 shadow-sm">
        <Field label="입금 월">
          <Input type="month" className="min-w-0" value={month} max={currentMonth} onChange={(event) => changeMonth(event.target.value)} />
        </Field>
        <Field label="건물">
          <Select className="![appearance:auto]" value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
            <option value="">전체 건물</option>
            {buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}
          </Select>
        </Field>
      </div>

      {receipts === undefined && <p role="status" className="rounded-2xl bg-white p-6 text-sm text-gray-600">입금 내역을 불러오는 중입니다.</p>}
      {receipts === null && <div className="space-y-3 rounded-2xl bg-white p-6">
        <p role="alert" className="text-sm font-medium text-red-700">입금 내역을 불러오지 못했습니다.</p>
        <Button variant="secondary" onClick={reloadReceipts}>다시 시도</Button>
      </div>}
      {rows && <>
        <div data-tone="teal" className="tinted-card rounded-2xl p-4 text-teal-950">
          <p className="text-sm font-medium">입금 합계 · {rows.length.toLocaleString('ko-KR')}건</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{formatKRW(total)}</p>
        </div>
        {rows.length === 0 ? (
          <p data-tone="sky" className="tinted-card rounded-2xl p-8 text-center text-sm text-gray-600 shadow-sm">선택한 월과 건물에 입금 내역이 없습니다.</p>
        ) : (
          <ul data-tone="sky" className="tinted-card divide-y divide-sky-200/70 rounded-2xl shadow-sm">
            {rows.map(({ receipt, contract, location }) => (
              <li key={receipt.id} className="flex items-start justify-between gap-3 p-4">
                <ContractLink contractId={contract?.id} label={`${contract?.tenant_name ?? ''} 계약 상세 보기`} className="-m-2 flex-1 break-words p-2">
                  <p className="font-bold text-gray-900">{contract?.tenant_name || '임차인 정보 없음'}</p>
                  <p className="mt-0.5 text-sm text-gray-600">{location}</p>
                  <p className="mt-0.5 text-xs text-gray-600">입금일 {formatDate(receipt.paid_at)} · 납부 대상 {receipt.period_ym.replace('-', '년 ')}월</p>
                  {receipt.memo && <p className="mt-1 text-sm text-gray-600">{receipt.memo}</p>}
                </ContractLink>
                <div className="shrink-0 text-right">
                  <p className="font-bold tabular-nums text-gray-900">{formatKRW(receipt.amount_paid)}</p>
                  <p className={`mt-0.5 text-xs font-semibold ${statusText(receipt.status === 'paid' ? 'paid' : 'partial')}`}>
                    청구 {receipt.status === 'paid' ? '완납' : '일부 납부'}
                  </p>
                  {contract && <Button type="button" variant="secondary" className="mt-2 !px-2.5 !py-1 text-xs"
                    onClick={() => setTarget({ contract, month: receipt.period_ym })}>입금 관리</Button>}
                  {contract && <div className="mt-2">
                    <ReceiptPrintButton receipt={receipt} tenantName={contract.tenant_name} location={location} today={today} />
                  </div>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </>}
      {target && <PaymentModal open contractId={target.contract.id} tenantName={target.contract.tenant_name} ym={target.month}
        onClose={() => setTarget(null)} onSaved={() => { reloadReceipts(); void reloadPayments(); }} />}
    </div>
  );
}
