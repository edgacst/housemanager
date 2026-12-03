import { useEffect, useState } from 'react';
import { AlertTriangle, Bell, CalendarClock, ChevronDown, ChevronRight, Sparkles } from 'lucide-react';
import { ContractLink } from '@/components/ContractLink';
import { PaymentModal } from '@/components/PaymentModal';
import { PrintReportButton } from '@/components/PrintReport';
import { ReminderModal } from '@/components/ReminderModal';
import { formatBuildingRoom, formatKRW, formatDate, daysUntil } from '@/lib/format';
import { EXPIRY_REMINDER_DAYS, EXPIRY_REMINDER_WINDOWS, isDueSoon } from '@/lib/dashboard';
import { missingPaymentContracts } from '@/lib/billing';
import { contractTermsAt } from '@/lib/contracts';
import { generateMonthlyPayments } from '@/lib/payments';
import { fetchPreviousUnpaidPayments } from '@/lib/renterQueries';
import { cumulativeArrears, monthlyArrears, type ArrearsRow } from '@/lib/settlement';
import { supabase } from '@/lib/supabase';
import { usePaymentMonth } from '@/lib/usePaymentMonth';
import { Button, Field, Input, Select } from '@/components/forms';
import type { Building, Contract, Payment, RenewalStatus, Unit } from '@/lib/types';
import { useTeamAccess } from '@/lib/teamAccess';
import { statusBadge } from '@/lib/statusTones';
import { lateInterest, useLateInterestRate } from '@/lib/tenantNotices';

interface UnpaidPageProps {
  buildings: Building[];
  contracts: Contract[];
  payments: Payment[];
  units: Unit[];
  today: string;
  reload: (showLoading?: boolean) => Promise<void>;
}

const arrearsViews = { monthly: '월별 미납', cumulative: '누적 미납' } as const;
type ArrearsView = keyof typeof arrearsViews;

function monthLabel(month: string) {
  return `${month.replace('-', '년 ')}월`;
}

export function UnpaidPage({ buildings, contracts, payments, units, today, reload }: UnpaidPageProps) {
  const [target, setTarget] = useState<{ contract: Contract; ym: string } | null>(null);
  const [reminder, setReminder] = useState<{ contract: Contract; unit: Unit | null; ym: string; remaining: number } | null>(null);
  const [buildingId, setBuildingId] = useState('');
  const [view, setView] = useState<ArrearsView>('monthly');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [history, setHistory] = useState<{ cutoff: string; version: number; payments: Payment[] | null }>();
  const currentMonth = today.slice(0, 7);
  const cumulative = view === 'cumulative';
  const { month: ym, isCurrentMonth, payments: selectedPayments, changeMonth, reloadHistory } = usePaymentMonth(currentMonth, payments);

  useEffect(() => {
    if (!cumulative) return;
    const controller = new AbortController();
    fetchPreviousUnpaidPayments(currentMonth, controller.signal).then((payments) => {
      if (!controller.signal.aborted) setHistory({ cutoff: currentMonth, version: historyVersion, payments });
    }).catch(() => {
      if (!controller.signal.aborted) setHistory({ cutoff: currentMonth, version: historyVersion, payments: null });
    });
    return () => controller.abort();
  }, [cumulative, currentMonth, historyVersion]);

  const previousPayments = history?.cutoff === currentMonth ? history.payments : undefined;
  const historyPending = cumulative && (history?.cutoff !== currentMonth || history.version !== historyVersion);
  const updating = refreshing || historyPending;
  const loadError = cumulative ? previousPayments === null && !historyPending : selectedPayments === null;
  const missingCount = !cumulative && isCurrentMonth && !buildingId ? missingPaymentContracts(contracts, payments, ym).length : 0;
  const monthly = !cumulative && selectedPayments && !refreshing
    ? monthlyArrears({ units, contracts, payments: selectedPayments, month: ym, today, buildingId })
    : null;
  const accumulated = cumulative && previousPayments
    ? cumulativeArrears({ units, contracts, currentPayments: payments, previousPayments, today, buildingId })
    : null;
  const arrears = accumulated ?? monthly;
  const interestRate = useLateInterestRate();
  const interestTotal = arrears && interestRate > 0
    ? arrears.rows.reduce((sum, row) => sum + lateInterest(row.remaining, row.dueDate, today, interestRate).amount, 0) : 0;
  const buildingNames = new Map(buildings.map((building) => [building.id, building.name]));
  const selectedBuilding = buildingId ? buildingNames.get(buildingId) ?? '선택한 건물' : '전체 건물';

  function location(row: ArrearsRow) {
    return formatBuildingRoom(buildingNames.get(row.unit?.building_id ?? ''), row.unit?.room_number);
  }

  const printable = arrears && !updating ? {
    title: cumulative ? '누적 임대 미납 보고서' : '월별 임대 미납 보고서',
    period: cumulative ? '전체 기간' : monthLabel(ym), building: selectedBuilding, date: formatDate(today),
    summary: [
      { label: cumulative ? '월별 미납 건수' : '미납 건수', amount: `${arrears.rows.length.toLocaleString('ko-KR')}건` },
      { label: '미납 합계', amount: formatKRW(arrears.total) },
    ],
    note: `납부 기한이 지난 전액 미납과 일부 납부 건의 남은 금액을 집계합니다.${cumulative || !isCurrentMonth ? ' 이전 달은 저장된 납부 기록을 기준으로 합니다.' : ''}`,
    tables: [
      ...(accumulated ? [{
        title: '임차인·호실별 미납', columns: ['건물·호실', '임차인', '미납 개월', '미납 합계'], amounts: [3],
        rows: accumulated.groups.map(({ rows, monthCount, total }) => [location(rows[0]), rows[0].contract.tenant_name, `${monthCount}개월`, formatKRW(total)]),
      }] : []),
      {
        title: cumulative ? '월별 미납 내역' : '미납 내역',
        columns: ['건물·호실', '임차인', ...(cumulative ? ['납부 대상 월', '납부 기한'] : ['납부 기한', '상태']), '청구액', '납부액', '미납액'],
        amounts: [4, 5, 6],
        rows: arrears.rows.map((row) => [
          location(row), row.contract.tenant_name,
          ...(cumulative ? [row.month, formatDate(row.dueDate)] : [formatDate(row.dueDate), row.paid > 0 ? '일부 납부' : '전액 미납']),
          formatKRW(row.expected), formatKRW(row.paid), formatKRW(row.remaining),
        ]),
      },
    ],
  } : null;

  async function refreshAfterPayment() {
    if (target && target.ym !== currentMonth) {
      reloadHistory();
      setHistoryVersion((value) => value + 1);
      return;
    }
    setRefreshing(true);
    try {
      await reload(false);
    } finally {
      setRefreshing(false);
    }
  }

  function renderRow(row: ArrearsRow, inGroup = false) {
    return <ArrearsEntry key={`${row.contract.id}-${row.month}`} row={row} location={location(row)} inGroup={inGroup} disabled={updating}
      interest={lateInterest(row.remaining, row.dueDate, today, interestRate)} interestRate={interestRate}
      onPayment={() => setTarget({ contract: row.contract, ym: row.month })}
      onReminder={() => setReminder({ contract: row.contract, unit: row.unit ?? null, ym: row.month, remaining: row.remaining })} />;
  }

  async function handleGenerate() {
    setGenerating(true);
    setGenerateError(null);
    try {
      await generateMonthlyPayments(contracts, payments, ym);
      await reload(false);
    } catch {
      setGenerateError('납부 기록 생성에 실패했습니다. 다시 시도해 주세요.');
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-2xl font-bold text-gray-900">미납 목록</h1>
        <PrintReportButton report={printable} label="미납 보고서 인쇄 / PDF" />
      </div>

      <div data-tone="slate" className="tinted-card grid grid-cols-2 gap-3 rounded-2xl p-4 shadow-sm">
        <div role="group" aria-label="미납 조회 범위" className="col-span-2 flex w-fit flex-wrap gap-1 rounded-lg bg-gray-100 p-1">
          {(Object.keys(arrearsViews) as ArrearsView[]).map((value) => (
            <Button key={value} type="button" variant={view === value ? 'primary' : 'ghost'} aria-pressed={view === value}
              className="border !px-3 !py-2 aria-pressed:border-transparent" onClick={() => setView(value)}>{arrearsViews[value]}</Button>
          ))}
        </div>
        {cumulative ? <dl>
          <dt className="mb-1.5 text-sm font-medium text-gray-700">조회 기준일</dt>
          <dd className="rounded-lg bg-gray-50 px-3.5 py-2.5 text-[15px] text-gray-900">{formatDate(today)}</dd>
        </dl> : <Field label="조회 월">
          <Input type="month" className="min-w-0" value={ym} max={currentMonth} onChange={(event) => changeMonth(event.target.value)} />
        </Field>}
        <Field label="건물">
          <Select className="![appearance:auto]" value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
            <option value="">전체 건물</option>
            {buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}
          </Select>
        </Field>
      </div>

      {arrears && (
        <div data-tone={arrears.total > 0 ? 'red' : 'mint'} className={`tinted-card rounded-2xl p-4 shadow-sm ${arrears.total > 0 ? 'text-red-950' : 'text-emerald-950'}`}>
          <div className="flex items-center gap-2 text-sm font-medium">
            <AlertTriangle aria-hidden="true" className="h-4 w-4" />
            {cumulative ? '누적 미납 합계' : '미납 합계'}
          </div>
          <p className="mt-1.5 text-3xl font-bold">{formatKRW(arrears.total)}</p>
          <p className="mt-1 text-sm">{cumulative ? `미납 내역 ${arrears.rows.length.toLocaleString('ko-KR')}건` : `${arrears.rows.length.toLocaleString('ko-KR')}건 미납`}</p>
          {interestTotal > 0 && <p className="mt-1 text-sm">연체 이자(참고, 연 {interestRate}%) {formatKRW(interestTotal)}</p>}
        </div>
      )}

      {missingCount > 0 && (
        <button
          onClick={handleGenerate}
          disabled={generating}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-white border border-blue-200 px-4 py-3 text-sm font-semibold text-blue-700 hover:bg-blue-50 transition-colors disabled:opacity-50"
        >
          <Sparkles className="h-4 w-4" />
          {generating ? '생성 중...' : `이번 달 납부 기록 ${missingCount}건 생성`}
        </button>
      )}

      {missingCount > 0 && generateError && <p role="alert" className="text-sm text-red-600">{generateError}</p>}
      {accumulated && updating && <p role="status" className="text-sm text-gray-600">미납 합계를 갱신하는 중입니다.</p>}

      {!arrears ? (
        <div className="rounded-2xl bg-white p-8 text-center text-sm text-gray-600 shadow-sm">
          {loadError ? (
            <>
              <p role="alert" className="font-medium text-red-700">미납 목록을 불러오지 못했습니다.</p>
              <Button className="mt-3" variant="secondary" onClick={() => {
                if (cumulative) setHistoryVersion((value) => value + 1);
                else reloadHistory();
              }}>다시 시도</Button>
            </>
          ) : <p role="status">미납 내역을 불러오는 중입니다.</p>}
        </div>
      ) : arrears.rows.length === 0 ? (
        <div data-tone="red" className="tinted-card rounded-2xl p-10 text-center shadow-sm">
          <p className="text-sm text-green-600 font-medium">납부일이 지난 미납 건이 없습니다.</p>
        </div>
      ) : accumulated ? (
        <ul className="space-y-3">
          {accumulated.groups.map((group) => {
            const first = group.rows[0];
            const open = expanded === group.id;
            return (
              <li key={group.id} data-tone="red" className="tinted-card rounded-2xl shadow-sm">
                <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : group.id)}
                  className="flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl p-4 text-left hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
                  <span className="min-w-0 break-words">
                    <span className="block font-bold text-gray-900">{first.contract.tenant_name}</span>
                    <span className="block text-sm text-gray-600">{location(first)}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span>
                      <span className="block text-xs text-gray-600">{group.monthCount}개월 미납</span>
                      <span className="block font-bold text-red-700">{formatKRW(group.total)}</span>
                    </span>
                    <ChevronDown aria-hidden="true" className={`h-4 w-4 text-gray-500 ${open ? 'rotate-180' : ''}`} />
                  </span>
                </button>
                {open && <ul className="divide-y divide-gray-100 border-t border-gray-100">{group.rows.map((row) => renderRow(row, true))}</ul>}
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className="space-y-3">
          {arrears.rows.map((row) => renderRow(row))}
        </ul>
      )}

      {target && (
        <PaymentModal
          open
          contractId={target.contract.id}
          tenantName={target.contract.tenant_name}
          ym={target.ym}
          onClose={() => setTarget(null)}
          onSaved={refreshAfterPayment}
        />
      )}

      {reminder && (
        <ReminderModal
          open
          contract={reminder.contract}
          unit={reminder.unit}
          ym={reminder.ym}
          remaining={reminder.remaining}
          onClose={() => setReminder(null)}
        />
      )}
    </div>
  );
}

function ArrearsEntry({ row, location, inGroup, disabled, onPayment, onReminder, interest, interestRate }: {
  row: ArrearsRow;
  interest: { days: number; amount: number };
  interestRate: number;
  location: string;
  inGroup: boolean;
  disabled: boolean;
  onPayment: () => void;
  onReminder: () => void;
}) {
  const canRecord = useTeamAccess().can('payments');
  return (
    <li data-tone={inGroup ? undefined : row.paid > 0 ? 'gold' : 'red'} className={inGroup ? 'p-4' : 'tinted-card rounded-2xl p-4 shadow-sm'}>
      <ContractLink contractId={row.contract.id} label={`${row.contract.tenant_name} 계약 상세 보기`}
        className="-m-2 flex w-[calc(100%+1rem)] items-start justify-between gap-2 p-2">
        <div className="min-w-0 break-words">
          <p className="font-bold text-gray-900">{inGroup ? monthLabel(row.month) : row.contract.tenant_name}</p>
          <p className="mt-0.5 text-sm text-gray-600">{!inGroup && `${location} · `}납부 기한 {formatDate(row.dueDate)}</p>
        </div>
        <span className="flex shrink-0 items-center gap-1.5">
          <span className={statusBadge(row.paid > 0 ? 'partial' : 'unpaid')}>
            {row.paid > 0 ? '일부 납부' : '전액 미납'}
          </span>
          <ChevronRight aria-hidden="true" className="h-4 w-4 text-gray-400" />
        </span>
      </ContractLink>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs text-gray-600">납부액 {formatKRW(row.paid)} / 청구액 {formatKRW(row.expected)}</p>
          <p className="text-lg font-bold text-red-600">미납 {formatKRW(row.remaining)}</p>
          {interest.amount > 0 && (
            <p className="text-xs text-gray-600" title="납부기한 다음 날부터 오늘까지, 설정한 연 이율로 계산한 참고 금액입니다">
              연체 이자(참고) {formatKRW(interest.amount)} · 연 {interestRate}% · {interest.days}일
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" className="!px-3 !py-2 text-xs" disabled={disabled} onClick={onReminder}>
            <Bell aria-hidden="true" className="h-3.5 w-3.5" /> 납부 안내
          </Button>
          <Button type="button" className="!px-4 !py-2 text-xs" disabled={disabled} onClick={onPayment}>{canRecord ? '납부 처리' : '입금 내역'}</Button>
        </div>
      </div>
    </li>
  );
}

interface ExpiringPageProps {
  contracts: Contract[];
  units: Unit[];
  today: string;
  reload: () => Promise<void>;
}

const renewalLabels: Record<RenewalStatus, string> = {
  pending: '미확인',
  renew: '갱신 예정',
  leave: '퇴거 예정',
};

export function ExpiringPage({ contracts, units, today, reload }: ExpiringPageProps) {
  const canManage = useTeamAccess().can('manage');
  const [windowDays, setWindowDays] = useState<number>(EXPIRY_REMINDER_DAYS);
  const [reminder, setReminder] = useState<Contract | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ id: string; error: boolean; text: string } | null>(null);
  const unitById = new Map(units.map((u) => [u.id, u]));
  const expiring = contracts
    .filter((c) => isDueSoon(c, today, windowDays))
    .sort((a, b) => a.end_date.localeCompare(b.end_date));

  async function updateRenewal(contract: Contract, status: RenewalStatus) {
    setSaving(contract.id);
    setFeedback(null);
    const { data, error } = await supabase.from('contracts').update({ renewal_status: status })
      .eq('id', contract.id).eq('status', 'active').eq('end_date', contract.end_date)
      .eq('renewal_status', contract.renewal_status ?? 'pending').select('id').maybeSingle();
    if (data) await reload();
    setFeedback({ id: contract.id, error: !data, text: data ? '갱신 의향을 저장했습니다.' : error ? '갱신 의향을 저장하지 못했습니다.' : '계약 정보가 변경되었습니다. 목록을 새로고침해 주세요.' });
    setSaving(null);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-bold text-gray-900">계약 만료·갱신</h1>
        <Field label="만료 범위">
          <Select value={windowDays} onChange={(event) => setWindowDays(Number(event.target.value))} className="!w-36">
            {EXPIRY_REMINDER_WINDOWS.map((days) => <option key={days} value={days}>{days}일 이내</option>)}
          </Select>
        </Field>
      </div>

      {expiring.length === 0 ? (
        <div data-tone="gold" className="tinted-card rounded-2xl p-10 text-center shadow-sm">
          <CalendarClock className="mx-auto h-10 w-10 text-gray-300" />
          <p className="mt-3 text-sm text-gray-500">{windowDays}일 이내 만료되는 계약이 없습니다.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {expiring.map((c) => {
            const unit = unitById.get(c.unit_id);
            const d = daysUntil(c.end_date, today);
            const terms = contractTermsAt(c, today);
            return (
              <li key={c.id} data-tone="gold" className="tinted-card rounded-2xl p-4 shadow-sm">
                <ContractLink contractId={c.id} label={`${c.tenant_name} 계약 상세 보기`} className="-m-2 w-[calc(100%+1rem)] p-2">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-bold text-gray-900">{c.tenant_name}</p>
                    <p className="text-xs text-gray-400">{unit ? `${unit.room_number}호` : ''} · {c.tenant_phone}</p>
                  </div>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className={statusBadge('expiring')}>
                      {d === 0 ? '오늘 만료' : `D-${d}`}
                    </span>
                    <ChevronRight aria-hidden="true" className="h-4 w-4 text-gray-400" />
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                  <div className="rounded-xl bg-gray-50 p-3">
                    <p className="text-xs text-gray-400">계약 종료일</p>
                    <p className="font-semibold text-gray-900">{formatDate(c.end_date)}</p>
                  </div>
                  <div className="rounded-xl bg-gray-50 p-3">
                    <p className="text-xs text-gray-400">월 납부액</p>
                    <p className="font-semibold text-gray-900">{formatKRW(terms.monthly_rent + terms.maintenance_fee)}</p>
                  </div>
                </div>
                </ContractLink>
                <div className="mt-3 flex flex-wrap items-end justify-between gap-2">
                  <Field label="갱신 의향">
                    <Select value={c.renewal_status ?? 'pending'} disabled={saving !== null || !canManage} onChange={(event) => updateRenewal(c, event.target.value as RenewalStatus)}>
                      {Object.entries(renewalLabels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
                    </Select>
                  </Field>
                  <Button type="button" variant="secondary" onClick={() => setReminder(c)}><Bell className="h-4 w-4" /> 계약 만료 안내</Button>
                </div>
                {feedback?.id === c.id && <p role={feedback.error ? 'alert' : 'status'} className={`mt-2 text-sm ${feedback.error ? 'text-red-700' : 'text-green-700'}`}>{feedback.text}</p>}
              </li>
            );
          })}
        </ul>
      )}
      {reminder && <ReminderModal open kind="expiry" contract={reminder} unit={unitById.get(reminder.unit_id) ?? null} onClose={() => setReminder(null)} />}
    </div>
  );
}
