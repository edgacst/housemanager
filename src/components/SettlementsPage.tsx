import { useEffect, useState } from 'react';
import { CalendarDays, CircleCheck, Receipt, Wallet } from 'lucide-react';
import { Button, Field, Input, Select } from '@/components/forms';
import { ExpensesSection } from '@/components/ExpensesSection';
import { formatDate, formatKRW } from '@/lib/format';
import { fetchMonthlyPayments } from '@/lib/renterQueries';
import { monthlySettlement } from '@/lib/settlement';
import type { RenterData } from '@/lib/useRenterData';
import type { Payment } from '@/lib/types';

interface SettlementsPageProps extends RenterData {
  today: string;
}

const paymentLabels = {
  paid: ['완납', 'bg-green-50 text-green-700'],
  partial: ['일부납', 'bg-amber-50 text-amber-700'],
  unpaid: ['미납', 'bg-red-50 text-red-700'],
  scheduled: ['납부 예정', 'bg-blue-50 text-blue-700'],
  'no-charge': ['납부액 없음', 'bg-gray-100 text-gray-600'],
};

export function SettlementsPage({ buildings, units, contracts, payments, today }: SettlementsPageProps) {
  const currentMonth = today.slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState('');
  const [buildingId, setBuildingId] = useState('');
  const [history, setHistory] = useState<{ month: string; payments: Payment[] | null } | null>(null);
  const [retry, setRetry] = useState(0);
  const month = selectedMonth || currentMonth;
  const isCurrentMonth = month === currentMonth;

  useEffect(() => {
    if (isCurrentMonth) return;
    const controller = new AbortController();
    fetchMonthlyPayments(month, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setHistory({ month, payments: rows });
      })
      .catch(() => {
        if (!controller.signal.aborted) setHistory({ month, payments: null });
      });
    return () => controller.abort();
  }, [isCurrentMonth, month, retry]);

  const historyForMonth = history?.month === month ? history : null;
  const selectedPayments = isCurrentMonth ? payments : historyForMonth?.payments;
  const report = selectedPayments
    ? monthlySettlement({ buildings, units, contracts, payments: selectedPayments, month, today, buildingId })
    : null;

  function changeMonth(value: string) {
    if (value && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || value > currentMonth)) return;
    setHistory(null);
    setSelectedMonth(value === currentMonth ? '' : value);
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">월별 정산</h1>
        <p className="mt-1 text-sm text-gray-500">납부 대상 월 기준으로 월세와 관리비를 조회합니다.</p>
      </div>

      <div className="grid gap-3 rounded-2xl bg-white p-4 shadow-sm sm:grid-cols-2">
        <Field label="조회 월">
          <Input type="month" value={month} max={currentMonth} onChange={(event) => changeMonth(event.target.value)} />
        </Field>
        <Field label="건물">
          <Select value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
            <option value="">전체 건물</option>
            {buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}
          </Select>
        </Field>
      </div>

      {!report ? (
        <div className="rounded-2xl bg-white p-8 text-center text-sm text-gray-500 shadow-sm">
          {historyForMonth?.payments === null ? (
            <>
              <p role="alert" className="font-medium text-red-600">수납 기록을 불러오지 못했습니다.</p>
              <Button className="mt-3" variant="secondary" onClick={() => { setHistory(null); setRetry((value) => value + 1); }}>
                다시 시도
              </Button>
            </>
          ) : <p role="status">수납 기록을 불러오는 중입니다.</p>}
        </div>
      ) : (
        <>
          <dl className="grid gap-3 sm:grid-cols-3" aria-label="월별 수납 합계">
            <div className="rounded-2xl bg-white p-4 shadow-sm">
              <dt className="flex items-center gap-2 text-sm text-gray-600"><Wallet className="h-4 w-4 text-blue-600" />예상 수납액</dt>
              <dd className="mt-2 text-xl font-bold text-gray-900">{formatKRW(report.totals.expected)}</dd>
            </div>
            <div className="rounded-2xl bg-white p-4 shadow-sm">
              <dt className="flex items-center gap-2 text-sm text-gray-600"><CircleCheck className="h-4 w-4 text-green-600" />실제 수납액</dt>
              <dd className="mt-2 text-xl font-bold text-green-700">{formatKRW(report.totals.received)}</dd>
            </div>
            <div className="rounded-2xl bg-white p-4 shadow-sm">
              <dt className="flex items-center gap-2 text-sm text-gray-600"><Receipt className="h-4 w-4 text-amber-600" />미수금</dt>
              <dd className="mt-2 text-xl font-bold text-amber-700">{formatKRW(report.totals.balance)}</dd>
            </div>
          </dl>
          <p className="text-xs leading-relaxed text-gray-600">
            {isCurrentMonth ? '이번 달 미수금에는 납부 예정 금액이 포함됩니다.' : '이전 달에는 저장된 납부 기록을 집계합니다.'}{' '}
            완납의 예상액은 저장된 금액을, 그 외 예상액은 현재 계약 금액을 기준으로 표시합니다.
          </p>

          <section className="overflow-hidden rounded-2xl bg-white shadow-sm" aria-labelledby="settlement-list-title">
            <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
              <h2 id="settlement-list-title" className="text-sm font-bold text-gray-900">호실별 수납 내역</h2>
              <span className="text-xs text-gray-500">{report.rows.length}건</span>
            </div>
            {report.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-gray-500">
                <CalendarDays className="mx-auto mb-2 h-7 w-7 text-gray-400" />
                선택한 월과 건물에 표시할 수납 내역이 없습니다.
              </div>
            ) : (
              <ul className="divide-y divide-gray-100">
                {report.rows.map((row) => {
                  const [label, color] = paymentLabels[row.status];
                  return (
                    <li key={row.id} className="px-4 py-3 md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,4fr)] md:items-center md:gap-4">
                      <div className="flex min-w-0 items-start justify-between gap-2 md:items-center">
                        <div className="min-w-0">
                          <p className="break-words text-sm font-semibold text-gray-900">{row.tenantName}</p>
                          <p className="break-words text-xs text-gray-600">
                            {row.buildingName}{row.roomNumber ? ` · ${row.roomNumber}호` : ''}{row.terminated ? ' · 종료 계약' : ''}
                          </p>
                        </div>
                        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${color}`}>{label}</span>
                      </div>
                      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4 md:mt-0">
                        <div><dt className="text-xs text-gray-500">예상액</dt><dd>{formatKRW(row.expected)}</dd></div>
                        <div><dt className="text-xs text-gray-500">수납액</dt><dd>{formatKRW(row.received)}</dd></div>
                        <div><dt className="text-xs text-gray-500">미수금</dt><dd>{formatKRW(row.balance)}</dd></div>
                        <div><dt className="text-xs text-gray-500">납부일</dt><dd>{row.paidAt ? formatDate(row.paidAt) : '—'}</dd></div>
                      </dl>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
      <ExpensesSection key={month} month={month} today={today} buildingId={buildingId} buildings={buildings} receivedTotal={report?.totals.received ?? null} />
    </div>
  );
}
