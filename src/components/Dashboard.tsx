import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  Plus,
  Receipt,
  Settings2,
  Sparkles,
  TrendingUp,
  UsersRound,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { formatKRW, formatDate, daysUntil, formatKRWShort } from '@/lib/format';
import { EXPIRY_REMINDER_DAYS, summarizePortfolio, useDashboardData } from '@/lib/dashboard';
import { missingPaymentContracts } from '@/lib/billing';
import { expenseSummary } from '@/lib/expenses';
import { generateMonthlyPayments } from '@/lib/payments';
import { useMonthlyExpenses } from '@/lib/useMonthlyExpenses';
import { PaymentModal } from '@/components/PaymentModal';
import { DeviceNotifications } from '@/components/DeviceNotifications';
import { Button } from '@/components/forms';
import type { Building, Contract, Payment, Unit } from '@/lib/types';

interface DashboardProps {
  buildings: Building[];
  contracts: Contract[];
  payments: Payment[];
  units: Unit[];
  today: string;
  reload: () => Promise<void>;
  onNavigate: (tab: 'unpaid' | 'expiring' | 'buildings' | 'contracts' | 'settlements' | 'operations') => void;
}

export function Dashboard({ buildings, contracts, payments, units, today, reload, onNavigate }: DashboardProps) {
  const stats = useDashboardData(contracts, payments, today);
  const portfolio = useMemo(() => summarizePortfolio(units, contracts, today), [units, contracts, today]);
  const [payTarget, setPayTarget] = useState<{ contract: Contract; ym: string } | null>(null);
  const [generating, setGenerating] = useState(false);
  const [genMessage, setGenMessage] = useState<string | null>(null);

  const { ym } = stats;
  const { expenses } = useMonthlyExpenses(ym);
  const totalExpenses = expenses ? expenseSummary(expenses, '').total : null;
  const net = totalExpenses === null ? null : stats.paidTotal - totalExpenses;
  const missingCount = missingPaymentContracts(contracts, payments, ym).length;

  async function handleGenerate() {
    setGenerating(true);
    setGenMessage(null);
    try {
      const created = await generateMonthlyPayments(contracts, payments, ym);
      await reload();
      setGenMessage(created > 0 ? `납부 기록 ${created}건이 생성되었습니다.` : null);
    } catch {
      setGenMessage('납부 기록 생성에 실패했습니다. 다시 시도해 주세요.');
    } finally {
      setGenerating(false);
    }
  }

  const unitById = new Map(units.map((u) => [u.id, u]));
  const rateColor =
    stats.rate >= 90 ? 'text-green-600' : stats.rate >= 60 ? 'text-amber-500' : 'text-red-500';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">대시보드</h1>
          <p className="mt-1 text-sm text-gray-500">{formatDate(today)} 기준</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <DeviceNotifications />
          <Button type="button" variant="secondary" onClick={() => onNavigate('operations')}><Settings2 aria-hidden="true" className="h-4 w-4" /> 운영 도구</Button>
        </div>
      </div>

      <section aria-label="임대 운영 현황" className="grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-4 lg:grid-cols-5">
        <SummaryCard
          title="건물·호실"
          value={`${buildings.length.toLocaleString('ko-KR')}동`}
          icon={Building2}
          iconStyle="bg-blue-50 text-blue-700"
          onClick={() => onNavigate('buildings')}
          rows={[
            { label: '전체 호실', value: `${units.length.toLocaleString('ko-KR')}실` },
            { label: '임대 중', value: `${portfolio.occupiedUnits.toLocaleString('ko-KR')}실`, tone: 'text-emerald-700' },
            { label: '공실', value: `${portfolio.vacantUnits.toLocaleString('ko-KR')}실`, tone: 'text-amber-800' },
          ]}
        />
        <SummaryCard
          title="임차인"
          value={`${portfolio.tenantCount.toLocaleString('ko-KR')}명`}
          icon={UsersRound}
          iconStyle="bg-emerald-50 text-emerald-700"
          onClick={() => onNavigate('contracts')}
          rows={[
            { label: '입주 중', value: `${portfolio.tenantsByPhase.current.toLocaleString('ko-KR')}명`, tone: 'text-emerald-700' },
            { label: '입주 예정', value: `${portfolio.tenantsByPhase.scheduled.toLocaleString('ko-KR')}명`, tone: 'text-blue-700' },
            { label: '이전 임차인', value: `${portfolio.tenantsByPhase.previous.toLocaleString('ko-KR')}명` },
          ]}
        />
        <SummaryCard
          title="계약"
          value={`${contracts.length.toLocaleString('ko-KR')}건`}
          icon={FileText}
          iconStyle="bg-indigo-50 text-indigo-700"
          onClick={() => onNavigate('contracts')}
          rows={[
            { label: '계약 중', value: `${portfolio.contractsByPhase.current.toLocaleString('ko-KR')}건`, tone: 'text-emerald-700' },
            { label: '계약 예정', value: `${portfolio.contractsByPhase.scheduled.toLocaleString('ko-KR')}건`, tone: 'text-blue-700' },
            { label: '만료·종료', value: `${(portfolio.contractsByPhase.expired + portfolio.contractsByPhase.terminated).toLocaleString('ko-KR')}건` },
          ]}
        />
        <SummaryCard
          title="이번 달 미납"
          value={`${stats.unpaidCount.toLocaleString('ko-KR')}건`}
          icon={AlertTriangle}
          iconStyle="bg-red-50 text-red-700"
          onClick={() => onNavigate('unpaid')}
          rows={[
            { label: '미납 금액', value: formatKRW(stats.unpaidAmount), tone: 'text-red-700' },
            { label: '전액 미납', value: `${(stats.unpaidCount - stats.partialUnpaidCount).toLocaleString('ko-KR')}건` },
            { label: '일부 납부', value: `${stats.partialUnpaidCount.toLocaleString('ko-KR')}건` },
          ]}
        />
        <SummaryCard
          title="이번 달 정산"
          valueLabel="순수익"
          value={net === null ? '—' : formatKRW(net)}
          valueTone={net !== null && net < 0 ? 'text-red-700' : 'text-emerald-700'}
          icon={Calculator}
          iconStyle="bg-teal-50 text-teal-700"
          className="col-span-2 md:col-span-4 lg:col-span-1"
          onClick={() => onNavigate('settlements')}
          rows={[
            { label: '실제 수납', value: formatKRW(stats.paidTotal) },
            { label: '지출 합계', value: totalExpenses === null ? (expenses === null ? '조회 실패' : '불러오는 중') : formatKRW(totalExpenses) },
            { label: '지출 기록', value: expenses ? `${expenses.length.toLocaleString('ko-KR')}건` : '—' },
          ]}
        />
      </section>

      {/* 수납 요약 카드 */}
      <section aria-labelledby="collection-summary-heading">
        <h2 id="collection-summary-heading" className="mb-2.5 text-base font-bold text-gray-900">{ym.replace('-', '년 ')}월 수납 현황</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <div className="col-span-2 rounded-2xl bg-blue-600 p-4 text-white shadow-sm md:col-span-1">
            <div className="flex items-center gap-2 text-blue-100">
              <TrendingUp className="h-4 w-4" />
              <span className="text-xs font-medium">수납률</span>
            </div>
            <p className="mt-2 text-4xl font-bold tracking-tight">{stats.rate}%</p>
            <div className="mt-3 h-2 rounded-full bg-blue-400/50 overflow-hidden">
              <div
                className="h-full rounded-full bg-white transition-all duration-500"
                style={{ width: `${Math.min(stats.rate, 100)}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-blue-100">
              실제 {formatKRWShort(stats.paidTotal)} / 예상 {formatKRWShort(stats.expectedTotal)}
            </p>
          </div>
          <div className="min-w-0 rounded-2xl bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2 text-gray-600">
              <Wallet className="h-4 w-4 shrink-0" />
              <span className="text-xs font-medium">예상 수납액</span>
            </div>
            <p className="mt-2 break-all text-xl font-bold text-gray-900">{formatKRW(stats.expectedTotal)}</p>
            <p className="mt-1 text-xs text-gray-500">납부 현황 {stats.due.length}건</p>
          </div>
          <div className="min-w-0 rounded-2xl bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2 text-gray-600">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span className="text-xs font-medium">실제 수납액</span>
            </div>
            <p className={`mt-2 break-all text-xl font-bold ${rateColor}`}>{formatKRW(stats.paidTotal)}</p>
            <p className="mt-1 text-xs text-gray-500">남은 수납액 {formatKRWShort(stats.remainingTotal)}</p>
          </div>
        </div>
      </section>

      {/* 빠른 액션 */}
      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={() => onNavigate('unpaid')}
          className="flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 transition-colors"
        >
          <Receipt className="h-4 w-4" />
          미납 처리
        </button>
        <button
          onClick={() => onNavigate('contracts')}
          className="flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-semibold text-blue-700 border border-blue-200 hover:bg-blue-50 transition-colors"
        >
          <Plus className="h-4 w-4" />
          새 계약 등록
        </button>
      </div>

      {/* 이번 달 납부 기록 자동 생성 */}
      {(missingCount > 0 || genMessage) && (
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-gray-900">이번 달 납부 기록 생성</p>
              <p className="mt-0.5 text-xs text-gray-400">
                {genMessage ?? (missingCount > 0
                  ? `진행 중인 계약 ${missingCount}건에 대해 ${ym.replace('-', '년 ')}월 미납 기록을 만듭니다.`
                  : null)}
              </p>
            </div>
            {missingCount > 0 && (
              <Button onClick={handleGenerate} disabled={generating} className="shrink-0 !px-3 !py-2">
                <Sparkles className="h-4 w-4" />
                {generating ? '생성 중...' : `${missingCount}건 생성`}
              </Button>
            )}
          </div>
        </div>
      )}

      {/* 이번 달 납부 현황 리스트 */}
      <div className="rounded-2xl bg-white shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
          <h2 className="text-sm font-bold text-gray-900">이번 달 납부 현황</h2>
          <span className="text-xs text-gray-400">{stats.due.length}건</span>
        </div>
        {stats.due.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-gray-400">
            이번 달 납부 대상 계약이 없습니다.
          </div>
        ) : (
          <ul className="divide-y divide-gray-50">
            {stats.due.map(({ contract, payment, expected, paid, remaining, dueDate, overdue }) => {
              const unit = unitById.get(contract.unit_id);
              const settled = remaining === 0;
              const paidLabel = payment?.status === 'partial' ? '일부납' : '완납';
              return (
                <li key={contract.id} className="px-4 py-3 flex items-center gap-3">
                  <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${settled ? 'bg-green-50' : overdue ? 'bg-red-50' : 'bg-amber-50'}`}>
                    {settled ? (
                      <CheckCircle2 className="h-5 w-5 text-green-500" />
                    ) : overdue ? (
                      <AlertTriangle className="h-5 w-5 text-red-400" />
                    ) : (
                      <Clock className="h-5 w-5 text-amber-500" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-gray-900">
                      {contract.tenant_name}
                      <span className="ml-1.5 text-xs font-normal text-gray-400">
                        {unit ? `${unit.room_number}호` : ''}
                      </span>
                    </p>
                    <p className="text-xs text-gray-400">
                      {settled
                        ? payment?.paid_at ? `${paidLabel} · ${formatDate(payment.paid_at)}` : '남은 수납액 없음'
                        : paid > 0
                          ? `일부납 ${formatKRW(paid)} / ${formatKRW(expected)}`
                          : `${overdue ? '미납' : '납부 예정'} · ${formatDate(dueDate)} · ${formatKRW(expected)}`}
                    </p>
                  </div>
                  {!settled && (
                    <button
                      onClick={() => setPayTarget({ contract, ym: stats.ym })}
                      className="shrink-0 rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
                    >
                      납부 처리
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* 계약 만료 임박 */}
      <div className="rounded-2xl bg-white shadow-sm overflow-hidden">
        <button
          onClick={() => onNavigate('expiring')}
          className="w-full px-4 py-3 border-b border-gray-100 flex items-center justify-between"
        >
          <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-amber-500" />
            {EXPIRY_REMINDER_DAYS}일 이내 계약 만료
          </h2>
          <span className="text-xs font-semibold text-amber-600">{stats.expiring.length}건</span>
        </button>
        {stats.expiring.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-gray-400">
            임박한 계약 만료가 없습니다
          </div>
        ) : (
          <ul className="divide-y divide-gray-50">
            {stats.expiring.slice(0, 5).map((contract) => {
              const unit = unitById.get(contract.unit_id);
              const d = daysUntil(contract.end_date, today);
              return (
                <li key={contract.id} className="px-4 py-3 flex items-center gap-3">
                  <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${d <= 7 ? 'bg-red-50' : 'bg-amber-50'}`}>
                    <CalendarClock className={`h-5 w-5 ${d <= 7 ? 'text-red-500' : 'text-amber-500'}`} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-gray-900">
                      {contract.tenant_name}
                      <span className="ml-1.5 text-xs font-normal text-gray-400">
                        {unit ? `${unit.room_number}호` : ''}
                      </span>
                    </p>
                    <p className="text-xs text-gray-400">만료일 {formatDate(contract.end_date)}</p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${d <= 7 ? 'bg-red-50 text-red-600' : 'bg-amber-50 text-amber-600'}`}>
                    {d === 0 ? '오늘 만료' : `D-${d}`}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {payTarget && (
        <PaymentModal
          open
          contract={payTarget.contract}
          ym={payTarget.ym}
          payment={payments.find((p) => p.contract_id === payTarget.contract.id && p.period_ym === payTarget.ym) ?? null}
          onClose={() => setPayTarget(null)}
          onSaved={reload}
        />
      )}
    </div>
  );
}

interface SummaryCardProps {
  title: string;
  value: string;
  valueLabel?: string;
  valueTone?: string;
  icon: LucideIcon;
  iconStyle: string;
  className?: string;
  rows: { label: string; value: string; tone?: string }[];
  onClick: () => void;
}

function SummaryCard({ title, value, valueLabel, valueTone = 'text-gray-900', icon: Icon, iconStyle, className = '', rows, onClick }: SummaryCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group flex min-w-0 flex-col rounded-2xl border border-gray-200 bg-white p-3 text-left shadow-sm transition hover:border-blue-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 sm:p-4 ${className}`}
    >
      <span className="flex w-full items-center justify-between">
        <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${iconStyle}`}><Icon aria-hidden="true" className="h-5 w-5" /></span>
        <ChevronRight aria-hidden="true" className="h-4 w-4 text-gray-400 transition-colors group-hover:text-blue-700" />
      </span>
      <span className="mt-2.5 flex w-full flex-wrap items-baseline justify-between gap-x-1.5 text-sm font-medium text-gray-600">
        {title}{valueLabel && <span className="text-xs text-gray-500">{valueLabel}</span>}
      </span>
      <span className={`mt-0.5 break-all text-2xl font-bold tracking-tight tabular-nums ${valueTone}`}>{value}</span>
      <span className="mt-3 flex w-full flex-1 flex-col gap-1.5 border-t border-gray-100 pt-2.5 text-xs">
        {rows.map((row) => (
          <span key={row.label} className="flex items-baseline justify-between gap-1.5">
            <span className="shrink-0 text-gray-600">{row.label}</span>
            <span className={`min-w-0 break-all text-right font-semibold tabular-nums ${row.tone ?? 'text-gray-900'}`}>{row.value}</span>
          </span>
        ))}
      </span>
    </button>
  );
}
