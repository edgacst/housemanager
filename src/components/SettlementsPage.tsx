import { useEffect, useState } from 'react';
import { CalendarDays, CircleCheck, Receipt, Wallet } from 'lucide-react';
import { Button, Field, Input, Select } from '@/components/forms';
import { ContractLink } from '@/components/ContractLink';
import { AnnualOperatingReport } from '@/components/AnnualOperatingReport';
import { DailyCashReport } from '@/components/DailyCashReport';
import { VatReportView } from '@/components/VatReportView';
import { RentalIncomeView } from '@/components/RentalIncomeView';
import { ProFeatureNotice } from '@/components/ProFeatureNotice';
import { useProFeatures } from '@/lib/proFeatures';
import { ExpensesSection } from '@/components/ExpensesSection';
import { PrintReportButton } from '@/components/PrintReport';
import { expenseCategoryLabels, expenseSummary } from '@/lib/expenses';
import { formatBuildingRoom, formatDate, formatKRW } from '@/lib/format';
import { fetchBillingMonthReceipts, type CashReceipt } from '@/lib/renterQueries';
import { monthlySettlement } from '@/lib/settlement';
import { useMonthlyExpenses } from '@/lib/useMonthlyExpenses';
import { usePaymentMonth } from '@/lib/usePaymentMonth';
import { STATUS_TONES } from '@/lib/statusTones';
import type { RenterData } from '@/lib/useRenterData';

interface SettlementsPageProps extends RenterData {
  today: string;
}

const paymentLabels = {
  paid: ['완납', `${STATUS_TONES.paid.badge} ring-1 ring-inset`],
  partial: ['일부 납부', `${STATUS_TONES.partial.badge} ring-1 ring-inset`],
  unpaid: ['미납', `${STATUS_TONES.unpaid.badge} ring-1 ring-inset`],
  scheduled: ['납부 예정', `${STATUS_TONES.due.badge} ring-1 ring-inset`],
  'no-charge': ['납부액 없음', 'bg-gray-100 text-gray-600'],
};

const reportPeriods = { day: '일자별', month: '월별', year: '연도별', vat: '부가세·분기', income: '주택 임대소득' } as const;
type ReportPeriod = keyof typeof reportPeriods;

export function SettlementsPage(props: SettlementsPageProps) {
  const [period, setPeriod] = useState<ReportPeriod>('month');
  const [buildingId, setBuildingId] = useState('');
  const pro = useProFeatures();

  return (
    <div className="settlement-reports space-y-5">
      <h1 className="text-2xl font-bold text-gray-900">정산·보고서</h1>
      <div data-tone="teal" className="tinted-card flex flex-wrap items-end gap-x-6 gap-y-3 rounded-2xl p-4 shadow-sm">
        <div role="group" aria-label="보고서 기간" className="flex flex-wrap gap-1.5 rounded-lg bg-gray-100 p-1">
          {(Object.keys(reportPeriods) as ReportPeriod[]).map((value) => (
            <Button key={value} type="button" variant={period === value ? 'primary' : 'ghost'} aria-pressed={period === value}
              className="border !px-3 !py-2 aria-pressed:border-transparent" onClick={() => setPeriod(value)}>{reportPeriods[value]}</Button>
          ))}
        </div>
        <div className="w-full sm:w-72">
          <Field label="건물">
            <Select value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
              <option value="">전체 건물</option>
              {props.buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}
            </Select>
          </Field>
        </div>
      </div>
      {period === 'day' && <DailyCashReport {...props} buildingId={buildingId} />}
      {period === 'month' && <MonthlySettlement {...props} buildingId={buildingId} />}
      {period === 'year' && <AnnualOperatingReport {...props} buildingId={buildingId} />}
      {period === 'vat' && (pro ? <VatReportView {...props} buildingId={buildingId} /> : (
        <ProFeatureNotice feature="부가세·간주임대료 자료"
          detail="상가·사무실 과세 계약의 분기·반기별 공급가액과 세액, 보증금 간주임대료를 계산해 엑셀·PDF로 받는 기능입니다. 일자별·월별·연도별 정산은 스타터에서도 그대로 쓸 수 있습니다." />
      ))}
      {period === 'income' && (pro ? <RentalIncomeView {...props} buildingId={buildingId} /> : (
        <ProFeatureNotice feature="주택 임대소득 자료"
          detail="주거용 계약의 연간 월세·관리비 수입과 주택 간주임대료, 분리과세 예상 세액을 계산해 종합소득세 신고 참고 자료로 엑셀·PDF로 받는 기능입니다." />
      ))}
    </div>
  );
}

function MonthlySettlement({ buildings, units, contracts, payments, today, buildingId }: SettlementsPageProps & { buildingId: string }) {
  const currentMonth = today.slice(0, 7);
  const { month, isCurrentMonth, payments: selectedPayments, changeMonth, reloadHistory } = usePaymentMonth(currentMonth, payments);
  const { expenses, reloadExpenses } = useMonthlyExpenses(month);
  const [receiptResult, setReceiptResult] = useState<{ month: string; rows: CashReceipt[] | null }>();
  const [receiptRetry, setReceiptRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetchBillingMonthReceipts(month, controller.signal).then((rows) => {
      if (!controller.signal.aborted) setReceiptResult({ month, rows });
    }).catch(() => {
      if (!controller.signal.aborted) setReceiptResult({ month, rows: null });
    });
    return () => controller.abort();
  }, [month, receiptRetry]);

  const report = selectedPayments
    ? monthlySettlement({ buildings, units, contracts, payments: selectedPayments, month, today, buildingId })
    : null;
  const expenseReport = expenses ? expenseSummary(expenses, buildingId) : null;
  const buildingNames = new Map(buildings.map((building) => [building.id, building.name]));
  const roomNumbers = new Map(units.map((unit) => [unit.id, unit.room_number]));
  const selectedBuilding = buildingId ? buildingNames.get(buildingId) ?? '선택한 건물' : '전체 건물';
  const receipts = receiptResult?.month === month ? receiptResult.rows : undefined;
  const settlementRows = new Map(report?.rows.map((row) => [row.id, row]));
  const receiptRows = receipts?.flatMap((receipt) => {
    const row = settlementRows.get(receipt.contract_id);
    return row ? [[receipt.paid_at ? formatDate(receipt.paid_at) : '미입력', formatBuildingRoom(row.buildingName, row.roomNumber),
      row.tenantName, formatKRW(receipt.amount_paid)]] : [];
  });
  const printable = report && expenseReport && receiptRows ? {
    title: '월별 임대 정산 보고서', period: `${month.replace('-', '년 ')}월`, building: selectedBuilding,
    date: formatDate(today),
    summary: [
      { label: '예상 수납액', amount: formatKRW(report.totals.expected) },
      { label: '실제 수납액', amount: formatKRW(report.totals.received) },
      { label: '미수금', amount: formatKRW(report.totals.balance) },
      { label: '지출 합계', amount: formatKRW(expenseReport.total) },
      { label: '순수익', amount: formatKRW(report.totals.received - expenseReport.total) },
    ],
    note: `수납은 납부 대상 월, 지출은 실제 지출일을 기준으로 집계합니다. ${isCurrentMonth ? '이번 달 미수금에는 납부 예정액도 포함됩니다.' : '이전 달 수납은 저장된 납부 기록을 집계합니다.'}`,
    tables: [
      {
        title: '호실별 수납 내역', columns: ['건물·호실', '임차인', '상태', '예상액', '수납액', '미수금', '최근 입금일'], amounts: [3, 4, 5],
        rows: report.rows.map((row) => [
          formatBuildingRoom(row.buildingName, row.roomNumber), row.tenantName, paymentLabels[row.status][0],
          formatKRW(row.expected), formatKRW(row.received), formatKRW(row.balance), row.paidAt ? formatDate(row.paidAt) : '—',
        ]),
      },
      ...(receiptRows.length ? [{ title: '입금별 내역', columns: ['입금일', '건물·호실', '임차인', '입금액'], amounts: [3], rows: receiptRows }] : []),
      {
        title: '월별 지출 내역', columns: ['지출일', '건물·호실', '분류', '내역', '금액'], amounts: [4],
        rows: expenseReport.rows.map((expense) => [
          formatDate(expense.expense_date), formatBuildingRoom(buildingNames.get(expense.building_id), roomNumbers.get(expense.unit_id ?? '')),
          expenseCategoryLabels[expense.category],
          expense.memo || '—', formatKRW(expense.amount),
        ]),
      },
    ],
  } : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-gray-900">월별 정산</h2>
          <p className="mt-1 text-sm text-gray-500">납부 대상 월 기준으로 월세와 관리비를 조회합니다.</p>
        </div>
        <PrintReportButton report={printable} />
      </div>

      <div className="rounded-2xl bg-white p-4 shadow-sm">
        <div className="max-w-xs">
          <Field label="조회 월">
            <Input type="month" value={month} max={currentMonth} onChange={(event) => changeMonth(event.target.value)} />
          </Field>
        </div>
      </div>

      {receipts === null && <div className="rounded-2xl bg-white p-4 text-sm shadow-sm">
        <p role="alert" className="text-red-700">보고서용 입금 내역을 불러오지 못했습니다.</p>
        <Button className="mt-2" variant="secondary" onClick={() => { setReceiptResult(undefined); setReceiptRetry((value) => value + 1); }}>다시 시도</Button>
      </div>}

      {!report ? (
        <div className="rounded-2xl bg-white p-8 text-center text-sm text-gray-500 shadow-sm">
          {selectedPayments === null ? (
            <>
              <p role="alert" className="font-medium text-red-600">수납 기록을 불러오지 못했습니다.</p>
              <Button className="mt-3" variant="secondary" onClick={reloadHistory}>
                다시 시도
              </Button>
            </>
          ) : <p role="status">수납 기록을 불러오는 중입니다.</p>}
        </div>
      ) : (
        <>
          <dl className="grid gap-3 sm:grid-cols-3" aria-label="월별 수납 합계">
            <div data-tone="blue" className="tinted-card rounded-2xl p-4 shadow-sm">
              <dt className="flex items-center gap-2 text-sm text-gray-600"><Wallet className="h-4 w-4 text-blue-600" />예상 수납액</dt>
              <dd className="mt-2 text-xl font-bold text-gray-900">{formatKRW(report.totals.expected)}</dd>
            </div>
            <div data-tone="mint" className="tinted-card rounded-2xl p-4 shadow-sm">
              <dt className="flex items-center gap-2 text-sm text-gray-600"><CircleCheck className="h-4 w-4 text-green-600" />실제 수납액</dt>
              <dd className="mt-2 text-xl font-bold text-green-700">{formatKRW(report.totals.received)}</dd>
            </div>
            <div data-tone="gold" className="tinted-card rounded-2xl p-4 shadow-sm">
              <dt className="flex items-center gap-2 text-sm text-gray-600"><Receipt className="h-4 w-4 text-amber-600" />미수금</dt>
              <dd className="mt-2 text-xl font-bold text-amber-700">{formatKRW(report.totals.balance)}</dd>
            </div>
          </dl>
          <p className="text-xs leading-relaxed text-gray-600">
            {isCurrentMonth ? '이번 달 미수금에는 납부 예정 금액이 포함됩니다.' : '이전 달에는 저장된 납부 기록을 집계합니다.'}{' '}
            완납의 예상액은 저장된 금액을, 그 외 예상액은 현재 계약 금액을 기준으로 표시합니다.
          </p>

          <section data-tone="sky" className="tinted-card overflow-hidden rounded-2xl shadow-sm" aria-labelledby="settlement-list-title">
            <div className="tint-divider flex items-center justify-between border-b px-4 py-3">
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
                    <li key={row.id}>
                      <ContractLink contractId={row.id} label={`${row.tenantName} 계약 상세 보기`}
                        className="w-full !rounded-none px-4 py-3 md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,4fr)] md:items-center md:gap-4">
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
                        <div><dt className="text-xs text-gray-500">최근 입금일</dt><dd>{row.paidAt ? formatDate(row.paidAt) : '—'}</dd></div>
                      </dl>
                      </ContractLink>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
      <ExpensesSection key={month} month={month} today={today} buildingId={buildingId} buildings={buildings} units={units}
        receivedTotal={report?.totals.received ?? null} expenses={expenses} reloadExpenses={reloadExpenses} />
    </div>
  );
}
