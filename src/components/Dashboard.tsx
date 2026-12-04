import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calculator,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  KeyRound,
  Landmark,
  Megaphone,
  Plus,
  Receipt,
  ReceiptText,
  FileSpreadsheet,
  Gauge,
  MessagesSquare,
  Store,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UsersRound,
  Wallet,
  Wrench,
  type LucideIcon,
  Link2, MessageCircleQuestion,
} from 'lucide-react';
import { fetchAssetRecords, formatWonShort, portfolioTotals, summarizeBuilding, type AssetRecords } from '@/lib/assets';
import { useTeamAccess } from '@/lib/teamAccess';
import { useFreePlan } from '@/lib/planAccess';
import { DonutChart, type DonutSegment } from '@/components/DonutChart';
import { DONUT_COLORS } from '@/lib/chartColors';
import { fetchUnreadMessages } from '@/lib/messages';
import type { DeviceNoticeKind } from '@/lib/devicePush';

/** 대표·팀원 화면의 알림 → 이동할 화면 */
const ownerNoticeTarget: Partial<Record<DeviceNoticeKind, DashboardDestination>> = {
  repair_submitted: 'repairs', tenant_message: 'messages', payment: 'receipts', invoice: 'fee-notices',
};
import { formatKRW, formatDate, daysUntil, formatKRWShort } from '@/lib/format';
import { EXPIRY_REMINDER_DAYS, summarizePortfolio, useDashboardData } from '@/lib/dashboard';
import { missingPaymentContracts } from '@/lib/billing';
import { contractTermsAt } from '@/lib/contracts';
import { expenseSummary } from '@/lib/expenses';
import { generateMonthlyPayments } from '@/lib/payments';
import { fetchOwnerReminderSettings } from '@/lib/arrearsReminders';
import { PlanUsageCard } from '@/components/PlanUsageCard';
import { PageLoading } from '@/components/PageLoading';
import { fetchOwnerPlanUsage, type PlanUsage } from '@/lib/accountPlan';
import { currentJeonseLeases, currentMonthlyLeases, groupTenants } from '@/lib/tenants';
import { useMonthlyExpenses } from '@/lib/useMonthlyExpenses';
import { useMonthlyReceipts } from '@/lib/useMonthlyReceipts';
import { useRepairHistory } from '@/lib/useRepairHistory';
import { PaymentModal } from '@/components/PaymentModal';
import { DeviceNotifications } from '@/components/DeviceNotifications';
import { Button } from '@/components/forms';
import type { TenantView } from '@/components/TenantsPage';
import { STATUS_HEX, STATUS_TONES, statusBadge, statusText, type StatusKey } from '@/lib/statusTones';
import type { Building, Contract, Payment, Unit } from '@/lib/types';
import { ContractLink } from '@/components/ContractLink';

export type DashboardDestination = 'buildings' | TenantView | 'receipts' | 'unpaid' | 'contracts' | 'settlements' | 'expiring' | 'operations'
  | 'expenses' | 'repairs' | 'repair-expenses' | 'fee-notices' | 'reminders' | 'team' | 'tenant-notices' | 'meters' | 'listings' | 'messages' | 'import' | 'assets';

interface DashboardProps {
  buildings: Building[];
  contracts: Contract[];
  payments: Payment[];
  units: Unit[];
  today: string;
  siteAdmin: boolean;
  reload: (showLoading?: boolean) => Promise<void>;
  onNavigate: (tab: DashboardDestination) => void;
}

export function Dashboard({ buildings, contracts, payments, units, today, siteAdmin, reload, onNavigate }: DashboardProps) {
  const stats = useDashboardData(contracts, payments, today);
  const { isOwner, can, canCompanyWide } = useTeamAccess();
  // 무료 플랜: 건물·임차인·계약 카드만 보여 준다
  const free = useFreePlan();
  const portfolio = useMemo(() => summarizePortfolio(units, contracts, today), [units, contracts, today]);
  const monthlyLeases = useMemo(() => currentMonthlyLeases(contracts, today), [contracts, today]);
  const monthlyTenantCount = useMemo(() => groupTenants(monthlyLeases, today).length, [monthlyLeases, today]);
  const jeonseLeases = useMemo(() => currentJeonseLeases(contracts, today), [contracts, today]);
  const jeonseTenantCount = useMemo(() => groupTenants(jeonseLeases, today).length, [jeonseLeases, today]);
  const [payTarget, setPayTarget] = useState<{ contract: Contract; ym: string } | null>(null);
  const [generating, setGenerating] = useState(false);
  const [genMessage, setGenMessage] = useState<string | null>(null);
  const [unreadMessages, setUnreadMessages] = useState(0);
  // 요금제·미납 안내 설정은 한 번만 불러오고, 다 받기 전에는 카드를 그리지 않는다 (불러오는 중 화면이 덜 채워진 채 보였다가 밀리지 않게).
  const [planUsage, setPlanUsage] = useState<PlanUsage | null>();
  const [remindersOn, setRemindersOn] = useState<boolean | null>();
  // 자산 현황 카드 (대표만)
  const [assetRecords, setAssetRecords] = useState<AssetRecords | null>();
  useEffect(() => {
    let active = true;
    fetchUnreadMessages().then((count) => { if (active) setUnreadMessages(count); });
    fetchOwnerReminderSettings().then((settings) => { if (active) setRemindersOn(settings.enabled); }, () => { if (active) setRemindersOn(null); });
    if (isOwner) fetchOwnerPlanUsage().then((data) => { if (active) setPlanUsage(data); }, () => { if (active) setPlanUsage(null); });
    else setPlanUsage(null);
    if (isOwner) fetchAssetRecords().then((data) => { if (active) setAssetRecords(data); }, () => { if (active) setAssetRecords(null); });
    else setAssetRecords(null);
    return () => { active = false; };
  }, [isOwner]);

  const { ym } = stats;
  const { expenses } = useMonthlyExpenses(ym);
  const { receipts, reloadReceipts } = useMonthlyReceipts(ym, today);
  const { history: repairHistory } = useRepairHistory();
  const repairCounts = repairHistory?.counts;
  const receiptTotal = receipts?.reduce((sum, receipt) => sum + receipt.amount_paid, 0);
  const paidBills = receipts && new Set(receipts.filter((receipt) => receipt.status === 'paid').map((receipt) => receipt.payment_id)).size;
  const partialBills = receipts && new Set(receipts.filter((receipt) => receipt.status === 'partial').map((receipt) => receipt.payment_id)).size;
  const totalExpenses = expenses ? expenseSummary(expenses, '').total : null;
  const repairExpenses = expenses?.reduce((sum, expense) => sum + (expense.category === 'repair' ? expense.amount : 0), 0);
  const net = totalExpenses === null ? null : stats.paidTotal - totalExpenses;
  const missingCount = missingPaymentContracts(contracts, payments, ym).length;
  const assetTotals = useMemo(() => assetRecords
    ? portfolioTotals(buildings.map((building) => summarizeBuilding(building, assetRecords, contracts, units, null, today)))
    : null, [assetRecords, buildings, contracts, units, today]);
  const ready = planUsage !== undefined && remindersOn !== undefined && assetRecords !== undefined
    && expenses !== undefined && receipts !== undefined && repairHistory !== undefined;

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

  // 수납률 원형 그래프: 예상 수납액을 완납 / 일부 납부(입금분) / 납부 예정 / 미납(기한 지남)으로 나눈다. 수납률과 같은 기준.
  const collectionSegments: DonutSegment[] = [
    { label: '완납', color: STATUS_HEX.paid, value: stats.due.reduce((sum, row) => sum + (row.remaining === 0 ? row.expected : 0), 0) },
    { label: '일부 납부 (입금분)', color: STATUS_HEX.partial, value: stats.due.reduce((sum, row) => sum + (row.remaining > 0 ? row.expected - row.remaining : 0), 0) },
    { label: '납부 예정', color: STATUS_HEX.due, value: stats.due.reduce((sum, row) => sum + (row.overdue ? 0 : row.remaining), 0) },
    { label: '미납 (기한 지남)', color: STATUS_HEX.unpaid, value: stats.due.reduce((sum, row) => sum + (row.overdue ? row.remaining : 0), 0) },
  ];

  // 예상 수납액 카드: 청구 건을 납부 상태별로 센다.
  const fullyPaidBills = stats.due.filter((row) => row.remaining === 0).length;
  const partlyPaidBills = stats.due.filter((row) => row.remaining > 0 && row.remaining < row.expected).length;
  const unpaidBills = stats.due.length - fullyPaidBills - partlyPaidBills;
  const billSegments: DonutSegment[] = [
    { label: '완납', value: fullyPaidBills, color: STATUS_HEX.paid, text: `${fullyPaidBills.toLocaleString('ko-KR')}건` },
    { label: '일부 납부', value: partlyPaidBills, color: STATUS_HEX.partial, text: `${partlyPaidBills.toLocaleString('ko-KR')}건` },
    { label: '아직 안 냄', value: unpaidBills, color: STATUS_HEX.due, text: `${unpaidBills.toLocaleString('ko-KR')}건` },
  ];
  // 실제 수납액 카드: 예상 수납액 중 받은 금액과 남은 금액 (남은 금액은 회색)
  const receivedSegments: DonutSegment[] = [
    { label: '받은 금액', value: Math.max(stats.expectedTotal - stats.remainingTotal, 0), color: STATUS_HEX.paid, text: formatKRWShort(stats.paidTotal) },
    { label: '남은 금액', value: stats.remainingTotal, color: '#cbd5e1', text: formatKRWShort(stats.remainingTotal) },
  ];
  const monthlyRentTotal =monthlyLeases.reduce((sum, contract) => sum + contractTermsAt(contract, today).monthly_rent, 0);
  const monthlyFeeTotal = monthlyLeases.reduce((sum, contract) => sum + contractTermsAt(contract, today).maintenance_fee, 0);
  const formerContracts = portfolio.contractsByPhase.expired + portfolio.contractsByPhase.terminated;

  // 자산 현황 카드: 화면이 넓으면 입금 내역 카드 오른쪽 여백에 따로 떠서 스크롤을 따라오고, 좁으면 카드 묶음 마지막 줄 오른쪽에 놓인다
  const assetCard = (placement: string) => isOwner && !free && assetTotals && (assetTotals.withInfo > 0 ? (
          <SummaryCard
            title="자산 현황"
            valueLabel="순자산"
            value={formatWonShort(assetTotals.netAssets)}
            icon={Landmark}
            tone="teal"
            className={placement}
            onClick={() => onNavigate('assets')}
            chart={{ center: formatWonShort(assetTotals.value), centerLabel: '자산가치', segments: [
              { row: '순자산', value: Math.max(assetTotals.netAssets, 0), text: formatWonShort(assetTotals.netAssets) },
              { row: '대출', value: assetTotals.loanBalance, text: formatWonShort(assetTotals.loanBalance) },
              { row: '임대보증금', value: assetTotals.deposits, text: formatWonShort(assetTotals.deposits) },
            ] }}
            rows={[
              { label: '순자산', value: formatWonShort(assetTotals.netAssets) },
              { label: '대출', value: formatWonShort(assetTotals.loanBalance) },
              { label: '임대보증금', value: formatWonShort(assetTotals.deposits) },
            ]}
          />
        ) : (
          <SummaryCard
            title="자산 현황"
            value="입력 전"
            valueTone="text-gray-500"
            icon={Landmark}
            tone="teal"
            className={placement}
            onClick={() => onNavigate('assets')}
            rows={[
              { label: '매입가·시세·대출', value: '입력하기', tone: 'text-teal-800' },
              { label: '계산', value: '순자산·수익률' },
            ]}
          />
  ));

  const unitById = new Map(units.map((u) => [u.id, u]));
  const rateColor =
    stats.rate >= 90 ? 'text-green-800' : stats.rate >= 60 ? 'text-amber-800' : 'text-red-700';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">대시보드</h1>
          <p className="mt-1 text-sm text-gray-500">{formatDate(today)} 기준</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {/* 휴대폰에서는 이 바로가기들이 위쪽 삼선 메뉴 안에 있다 (알림만 여기 남긴다) */}
          <div className="hidden sm:contents">
          {siteAdmin && <a href="/admin" className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-700"><ShieldCheck size={16} aria-hidden="true" /> 사이트 운영 관리자</a>}
          <a href="/notices" className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100"><Megaphone size={16} aria-hidden="true" /> 공지사항</a>
          <a href="/links" className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100"><Link2 size={16} aria-hidden="true" /> 참고 사이트</a>
          <a href="/qna" className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100"><MessageCircleQuestion size={16} aria-hidden="true" /> 문의게시판</a>
          </div>
          {!free && <>
          <DeviceNotifications onOpen={(kind) => { const target = ownerNoticeTarget[kind]; if (target) onNavigate(target); }} opensSomewhere={(kind) => Boolean(ownerNoticeTarget[kind])} />
          <div className="hidden sm:contents">
          <Button type="button" variant="secondary" onClick={() => onNavigate('reminders')}><Send aria-hidden="true" className="h-4 w-4" /> 미납 자동 안내</Button>
          <Button type="button" variant="secondary" onClick={() => onNavigate('fee-notices')}><ReceiptText aria-hidden="true" className="h-4 w-4" /> 관리비 고지서</Button>
          <Button type="button" variant="secondary" onClick={() => onNavigate('messages')}>
            <MessagesSquare aria-hidden="true" className="h-4 w-4" /> 세입자 문의
            {unreadMessages > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-red-500 px-1.5 text-xs font-bold text-white" aria-label={`안 읽은 문의 ${unreadMessages}건`}>{unreadMessages}</span>}
          </Button>
          <Button type="button" variant="secondary" onClick={() => onNavigate('listings')}><Store aria-hidden="true" className="h-4 w-4" /> 공실 홍보</Button>
          <Button type="button" variant="secondary" onClick={() => onNavigate('meters')}><Gauge aria-hidden="true" className="h-4 w-4" /> 휴대폰 검침</Button>
          <Button type="button" variant="secondary" onClick={() => onNavigate('tenant-notices')}><Megaphone aria-hidden="true" className="h-4 w-4" /> 세입자 공지</Button>
          <Button type="button" variant="secondary" onClick={() => onNavigate('operations')}><Settings2 aria-hidden="true" className="h-4 w-4" /> 운영 도구</Button>
          {(canCompanyWide('manage') || canCompanyWide('payments')) && <Button type="button" variant="secondary" onClick={() => onNavigate('import')}><FileSpreadsheet aria-hidden="true" className="h-4 w-4" /> 엑셀 가져오기</Button>}
          {isOwner && <Button type="button" variant="secondary" onClick={() => onNavigate('team')}><UsersRound aria-hidden="true" className="h-4 w-4" /> 팀원 관리</Button>}
          </div>
          </>}
        </div>
      </div>

      {!ready ? (
        <PageLoading label="대시보드를 불러오는 중" overlay />
      ) : <>
      {remindersOn === false && !free && <ReminderOffNotice unpaidCount={stats.unpaidCount} onSetup={() => onNavigate('reminders')} />}
      <PlanUsageCard today={today} info={planUsage} />

      <div className="relative space-y-5">
      {/* 넓은 화면: 자산 현황 카드를 오른쪽 여백에 따로 두고 스크롤을 따라오게 한다 */}
      {isOwner && !free && assetTotals && (
        <aside aria-label="자산 현황" className="absolute inset-y-0 left-full ml-5 hidden w-44 min-[1440px]:block">
          <div className="sticky top-24">{assetCard('cloud-float w-full')}</div>
        </aside>
      )}
      <section aria-label="임대 운영 현황" className="grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-4 lg:grid-cols-5">
        <SummaryCard
          title="건물·호실"
          value={`${buildings.length.toLocaleString('ko-KR')}동`}
          icon={Building2}
          tone="blue"
          onClick={() => onNavigate('buildings')}
          chart={{ center: percentText(portfolio.occupiedUnits, portfolio.rentableUnits), centerLabel: '임대율', segments: [
            { row: '임대 중', status: 'active', value: portfolio.occupiedUnits, text: `${portfolio.occupiedUnits.toLocaleString('ko-KR')}실` },
            { row: '공실', status: 'vacant', value: portfolio.vacantUnits, text: `${portfolio.vacantUnits.toLocaleString('ko-KR')}실` },
            ...(portfolio.ownerUseUnits ? [{ row: '자가 사용', status: 'owner_use' as const, value: portfolio.ownerUseUnits, text: `${portfolio.ownerUseUnits.toLocaleString('ko-KR')}실` }] : []),
          ] }}
          rows={[
            { label: '전체 호실', value: `${units.length.toLocaleString('ko-KR')}실` },
            { label: '임대 중', value: `${portfolio.occupiedUnits.toLocaleString('ko-KR')}실`, tone: statusText('active') },
            { label: '공실', value: `${portfolio.vacantUnits.toLocaleString('ko-KR')}실`, tone: statusText('vacant') },
            ...(portfolio.ownerUseUnits ? [{ label: '자가 사용', value: `${portfolio.ownerUseUnits.toLocaleString('ko-KR')}실`, tone: statusText('owner_use') }] : []),
          ]}
        />
        <SummaryCard
          title="임차인"
          value={`${portfolio.tenantCount.toLocaleString('ko-KR')}명`}
          icon={UsersRound}
          tone="mint"
          onClick={() => onNavigate('tenants')}
          chart={{ center: percentText(portfolio.tenantsByPhase.current, portfolio.tenantCount), centerLabel: '입주 중', segments: [
            { row: '입주 중', status: 'active', value: portfolio.tenantsByPhase.current, text: `${portfolio.tenantsByPhase.current.toLocaleString('ko-KR')}명` },
            { row: '입주 예정', status: 'scheduled', value: portfolio.tenantsByPhase.scheduled, text: `${portfolio.tenantsByPhase.scheduled.toLocaleString('ko-KR')}명` },
            { row: '이전 임차인', status: 'ended', value: portfolio.tenantsByPhase.previous, text: `${portfolio.tenantsByPhase.previous.toLocaleString('ko-KR')}명` },
          ] }}
          rows={[
            { label: '입주 중', value: `${portfolio.tenantsByPhase.current.toLocaleString('ko-KR')}명`, tone: statusText('active') },
            { label: '입주 예정', value: `${portfolio.tenantsByPhase.scheduled.toLocaleString('ko-KR')}명`, tone: statusText('scheduled') },
            { label: '이전 임차인', value: `${portfolio.tenantsByPhase.previous.toLocaleString('ko-KR')}명`, tone: statusText('ended') },
          ]}
        />
        <SummaryCard
          title="월세 임차인"
          valueLabel="현재"
          value={`${monthlyTenantCount.toLocaleString('ko-KR')}명`}
          icon={KeyRound}
          tone="violet"
          onClick={() => onNavigate('monthly-tenants')}
          chart={{ center: formatKRWShort(monthlyRentTotal + monthlyFeeTotal), centerLabel: '월 청구', segments: [
            { row: '월세 합계', value: monthlyRentTotal, text: formatKRWShort(monthlyRentTotal) },
            { row: '관리비 합계', value: monthlyFeeTotal, text: formatKRWShort(monthlyFeeTotal) },
          ] }}
          rows={[
            { label: '월세 계약', value: `${monthlyLeases.length.toLocaleString('ko-KR')}건` },
            { label: '월세 합계', value: formatKRW(monthlyLeases.reduce((sum, contract) => sum + contractTermsAt(contract, today).monthly_rent, 0)) },
            { label: '관리비 합계', value: formatKRW(monthlyLeases.reduce((sum, contract) => sum + contractTermsAt(contract, today).maintenance_fee, 0)) },
          ]}
        />
        <SummaryCard
          title="전세 임차인"
          valueLabel="현재"
          value={`${jeonseTenantCount.toLocaleString('ko-KR')}명`}
          icon={Landmark}
          tone="gold"
          onClick={() => onNavigate('jeonse-tenants')}
          chart={{ center: percentText(jeonseLeases.length, jeonseLeases.length + monthlyLeases.length), centerLabel: '전세 비중', segments: [
            { row: '전세 계약', value: jeonseLeases.length, text: `${jeonseLeases.length.toLocaleString('ko-KR')}건` },
            { label: '월세 계약', value: monthlyLeases.length, text: `${monthlyLeases.length.toLocaleString('ko-KR')}건` },
          ] }}
          rows={[
            { label: '전세 계약', value: `${jeonseLeases.length.toLocaleString('ko-KR')}건` },
            { label: '보증금 합계', value: formatKRW(jeonseLeases.reduce((sum, contract) => sum + contractTermsAt(contract, today).deposit, 0)) },
            { label: '관리비 합계', value: formatKRW(jeonseLeases.reduce((sum, contract) => sum + contractTermsAt(contract, today).maintenance_fee, 0)) },
          ]}
        />
        {!free && <SummaryCard
          title="입금 내역"
          valueLabel="이번 달"
          value={receipts ? `${receipts.length.toLocaleString('ko-KR')}건` : '—'}
          icon={Banknote}
          tone="sky"
          onClick={() => onNavigate('receipts')}
          chart={{ center: `${((paidBills ?? 0) + (partialBills ?? 0)).toLocaleString('ko-KR')}건`, centerLabel: '청구', segments: [
            { row: '완납 청구', status: 'paid', value: paidBills ?? 0, text: `${(paidBills ?? 0).toLocaleString('ko-KR')}건` },
            { row: '일부 납부 청구', status: 'partial', value: partialBills ?? 0, text: `${(partialBills ?? 0).toLocaleString('ko-KR')}건` },
          ] }}
          rows={[
            { label: '입금 합계', value: receiptTotal === undefined ? (receipts === null ? '조회 실패' : '불러오는 중') : formatKRW(receiptTotal), tone: 'text-cyan-800' },
            { label: '완납 청구', value: paidBills == null ? '—' : `${paidBills.toLocaleString('ko-KR')}건` },
            { label: '일부 납부 청구', value: partialBills == null ? '—' : `${partialBills.toLocaleString('ko-KR')}건` },
          ]}
        />}
        {!free && <SummaryCard
          title="미납 내역"
          valueLabel="이번 달"
          value={`${stats.unpaidCount.toLocaleString('ko-KR')}건`}
          icon={AlertTriangle}
          tone="red"
          onClick={() => onNavigate('unpaid')}
          chart={{ center: formatKRWShort(stats.unpaidAmount), centerLabel: '미납액', segments: [
            { row: '전액 미납', status: 'unpaid', value: stats.unpaidCount - stats.partialUnpaidCount, text: `${(stats.unpaidCount - stats.partialUnpaidCount).toLocaleString('ko-KR')}건` },
            { row: '일부 납부', status: 'partial', value: stats.partialUnpaidCount, text: `${stats.partialUnpaidCount.toLocaleString('ko-KR')}건` },
          ] }}
          rows={[
            { label: '미납 금액', value: formatKRW(stats.unpaidAmount), tone: statusText('unpaid') },
            { label: '전액 미납', value: `${(stats.unpaidCount - stats.partialUnpaidCount).toLocaleString('ko-KR')}건`, tone: statusText('unpaid') },
            { label: '일부 납부', value: `${stats.partialUnpaidCount.toLocaleString('ko-KR')}건`, tone: statusText('partial') },
          ]}
        />}
        <SummaryCard
          title="계약"
          value={`${contracts.length.toLocaleString('ko-KR')}건`}
          icon={FileText}
          tone="indigo"
          onClick={() => onNavigate('contracts')}
          chart={{ center: percentText(portfolio.contractsByPhase.current, contracts.length), centerLabel: '계약 중', segments: [
            { row: '계약 중', status: 'active', value: portfolio.contractsByPhase.current, text: `${portfolio.contractsByPhase.current.toLocaleString('ko-KR')}건` },
            { row: '계약 예정', status: 'scheduled', value: portfolio.contractsByPhase.scheduled, text: `${portfolio.contractsByPhase.scheduled.toLocaleString('ko-KR')}건` },
            { row: '만료·종료', status: 'ended', value: formerContracts, text: `${formerContracts.toLocaleString('ko-KR')}건` },
          ] }}
          rows={[
            { label: '계약 중', value: `${portfolio.contractsByPhase.current.toLocaleString('ko-KR')}건`, tone: statusText('active') },
            { label: '계약 예정', value: `${portfolio.contractsByPhase.scheduled.toLocaleString('ko-KR')}건`, tone: statusText('scheduled') },
            { label: '만료·종료', value: `${(portfolio.contractsByPhase.expired + portfolio.contractsByPhase.terminated).toLocaleString('ko-KR')}건`, tone: statusText('ended') },
          ]}
        />
        {!free && <SummaryCard
          title="이번 달 정산"
          valueLabel="순수익"
          value={net === null ? '—' : formatKRW(net)}
          valueTone={net !== null && net < 0 ? 'text-red-700' : 'text-emerald-700'}
          icon={Calculator}
          tone="teal"
          onClick={() => onNavigate('settlements')}
          chart={{ center: percentText(Math.max(net ?? 0, 0), stats.paidTotal), centerLabel: '수익률', segments: [
            { row: '지출 합계', value: Math.min(totalExpenses ?? 0, stats.paidTotal || (totalExpenses ?? 0)), text: formatKRWShort(totalExpenses ?? 0) },
            { label: '남은 수익', value: Math.max(net ?? 0, 0), text: formatKRWShort(Math.max(net ?? 0, 0)) },
          ] }}
          rows={[
            { label: '당월분 수납', value: formatKRW(stats.paidTotal) },
            { label: '지출 합계', value: totalExpenses === null ? (expenses === null ? '조회 실패' : '불러오는 중') : formatKRW(totalExpenses) },
            { label: '지출 기록', value: expenses ? `${expenses.length.toLocaleString('ko-KR')}건` : '—' },
          ]}
        />}
        {!free && <SummaryCard
          title="지출 내역"
          valueLabel="이번 달"
          value={totalExpenses === null ? '—' : formatKRW(totalExpenses)}
          icon={ReceiptText}
          tone="pink"
          onClick={() => onNavigate('expenses')}
          chart={{ center: formatKRWShort(totalExpenses ?? 0), centerLabel: '지출', segments: [
            { row: '수리비', value: repairExpenses ?? 0, text: formatKRWShort(repairExpenses ?? 0) },
            { row: '그 밖의 지출', value: Math.max((totalExpenses ?? 0) - (repairExpenses ?? 0), 0), text: formatKRWShort(Math.max((totalExpenses ?? 0) - (repairExpenses ?? 0), 0)) },
          ] }}
          rows={[
            { label: '지출 기록', value: formatCount(expenses?.length) },
            { label: '수리비', value: repairExpenses === undefined ? '—' : formatKRW(repairExpenses) },
            { label: '그 밖의 지출', value: totalExpenses === null || repairExpenses === undefined ? '—' : formatKRW(totalExpenses - repairExpenses) },
          ]}
        />}
        {!free && <SummaryCard
          title="수리 내역"
          valueLabel="미완료"
          value={formatCount(repairCounts && repairCounts.submitted + repairCounts.in_progress)}
          icon={Wrench}
          tone="orange"
          onClick={() => onNavigate('repairs')}
          chart={{ center: `${((repairCounts?.submitted ?? 0) + (repairCounts?.in_progress ?? 0) + (repairCounts?.completed ?? 0)).toLocaleString('ko-KR')}건`, centerLabel: '전체', segments: [
            { row: '접수', status: 'repair_submitted', value: repairCounts?.submitted ?? 0, text: formatCount(repairCounts?.submitted) },
            { row: '처리 중', status: 'repair_in_progress', value: repairCounts?.in_progress ?? 0, text: formatCount(repairCounts?.in_progress) },
            { row: '누적 완료', status: 'repair_completed', value: repairCounts?.completed ?? 0, text: formatCount(repairCounts?.completed) },
          ] }}
          rows={[
            { label: '접수', value: formatCount(repairCounts?.submitted), tone: statusText('repair_submitted') },
            { label: '처리 중', value: formatCount(repairCounts?.in_progress), tone: statusText('repair_in_progress') },
            { label: '누적 완료', value: formatCount(repairCounts?.completed), tone: statusText('repair_completed') },
          ]}
        />}
        {assetCard('cloud-float col-start-2 md:col-start-4 lg:col-start-5 min-[1440px]:hidden')}
      </section>

      {!free && <>
      {/* 수납 요약 카드 */}
      <section aria-labelledby="collection-summary-heading">
        <h2 id="collection-summary-heading" className="mb-2.5 text-base font-bold text-gray-900">{ym.replace('-', '년 ')}월분 수납 현황</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <div data-tone="blue" className="tinted-card col-span-2 rounded-2xl p-4 text-blue-950 shadow-sm md:col-span-1">
            <div className="flex items-center gap-2 text-blue-800">
              <TrendingUp className="h-4 w-4" />
              <span className="text-xs font-medium">수납률</span>
            </div>
            <div className="mt-2 flex items-center gap-4">
              <DonutChart segments={collectionSegments} size={112}
                label={`수납률 ${stats.rate}%. ${collectionSegments.map((segment) => `${segment.label} ${formatKRW(segment.value)}`).join(', ')}`}
                center={<><span className="text-2xl font-bold tracking-tight">{stats.rate}%</span><span className="text-[0.65rem] text-blue-800">수납률</span></>} />
              <ul className="min-w-0 flex-1 space-y-1 text-xs">
                {collectionSegments.map((segment) => (
                  <li key={segment.label} className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 text-gray-700">
                      <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: segment.color }} />
                      <span className="truncate">{segment.label}</span>
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums text-gray-900">{formatKRWShort(segment.value)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <p className="mt-2 text-xs text-blue-800">
              실제 {formatKRWShort(stats.paidTotal)} / 예상 {formatKRWShort(stats.expectedTotal)}
            </p>
          </div>
          <div data-tone="violet" className="tinted-card col-span-2 min-w-0 rounded-2xl p-4 shadow-sm md:col-span-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-gray-600">
                  <Wallet className="h-4 w-4 shrink-0" />
                  <span className="text-xs font-medium">예상 수납액</span>
                </div>
                <p className="mt-2 break-all text-xl font-bold text-gray-900">{formatKRW(stats.expectedTotal)}</p>
                <p className="mt-1 text-xs text-gray-500">납부 현황 {stats.due.length}건</p>
              </div>
              <DonutChart segments={billSegments} size={84} thickness={15}
                label={`청구 ${stats.due.length}건. ${billSegments.map((segment) => `${segment.label} ${segment.text}`).join(', ')}`}
                center={<><span className="text-sm font-bold tabular-nums text-gray-900">{stats.due.length}건</span><span className="text-[0.6rem] text-gray-500">청구</span></>} />
            </div>
            <DonutLegend segments={billSegments} />
          </div>
          <div data-tone="mint" className="tinted-card col-span-2 min-w-0 rounded-2xl p-4 shadow-sm md:col-span-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-gray-600">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span className="text-xs font-medium">실제 수납액</span>
                </div>
                <p className={`mt-2 break-all text-xl font-bold ${rateColor}`}>{formatKRW(stats.paidTotal)}</p>
                <p className="mt-1 text-xs text-gray-500">남은 수납액 {formatKRWShort(stats.remainingTotal)}</p>
              </div>
              <DonutChart segments={receivedSegments} size={84} thickness={15}
                label={`예상 수납액 중 받은 금액 ${formatKRW(stats.paidTotal)}, 남은 금액 ${formatKRW(stats.remainingTotal)}`}
                center={<><span className="text-sm font-bold tabular-nums text-gray-900">{formatKRWShort(stats.paidTotal)}</span><span className="text-[0.6rem] text-gray-500">받은 금액</span></>} />
            </div>
            <DonutLegend segments={receivedSegments} />
          </div>
        </div>
      </section>

      </>}
      {/* 빠른 액션 */}
      <div className="grid grid-cols-2 gap-3">
        {!free && <button
          onClick={() => onNavigate('unpaid')}
          className="flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 transition-colors"
        >
          <Receipt className="h-4 w-4" />
          미납 목록 보기
        </button>}
        <button
          onClick={() => onNavigate('contracts')}
          className="flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-semibold text-blue-700 border border-blue-200 hover:bg-blue-50 transition-colors"
        >
          <Plus className="h-4 w-4" />
          새 계약 등록
        </button>
      </div>

      {!free && <>
      {/* 이번 달 납부 기록 자동 생성 */}
      {(missingCount > 0 || genMessage) && (
        <div data-tone="indigo" className="tinted-card rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-gray-900">이번 달 납부 기록 생성</p>
              <p className="mt-0.5 text-xs text-gray-600">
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
      <div data-tone="sky" className="tinted-card overflow-hidden rounded-2xl shadow-sm">
        <div className="tint-divider flex items-center justify-between border-b px-4 py-3">
          <h2 className="text-sm font-bold text-gray-900">이번 달 납부 현황</h2>
          <span className="tint-accent text-xs font-semibold">{stats.due.length}건</span>
        </div>
        {stats.due.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-gray-600">
            이번 달 납부 대상 계약이 없습니다.
          </div>
        ) : (
          <ul className="divide-y divide-slate-200/70">
            {stats.due.map(({ contract, payment, expected, paid, remaining, dueDate, overdue }) => {
              const unit = unitById.get(contract.unit_id);
              const settled = remaining === 0;
              const paidLabel = payment?.status === 'partial' ? '일부 납부' : '완납';
              const state = settled ? 'paid' : paid > 0 ? 'partial' : overdue ? 'unpaid' : 'due';
              return (
                <li key={contract.id} className="px-4 py-3 flex items-center gap-3">
                  <ContractLink contractId={contract.id} label={`${contract.tenant_name} 계약 상세 보기`} className="-m-1.5 flex flex-1 items-center gap-3 p-1.5">
                  <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${STATUS_TONES[state].soft}`}>
                    {settled ? (
                      <CheckCircle2 className={`h-5 w-5 ${statusText('paid')}`} />
                    ) : overdue ? (
                      <AlertTriangle className={`h-5 w-5 ${statusText(state)}`} />
                    ) : (
                      <Clock className={`h-5 w-5 ${statusText(state)}`} />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-gray-900">
                      {contract.tenant_name}
                      <span className="ml-1.5 text-xs font-normal text-gray-600">
                        {unit ? `${unit.room_number}호` : ''}
                      </span>
                    </p>
                    <p className="text-xs text-gray-600">
                      {settled
                        ? payment?.paid_at ? <><span className={`font-semibold ${statusText('paid')}`}>{paidLabel}</span> · {formatDate(payment.paid_at)}</> : '남은 수납액 없음'
                        : paid > 0
                          ? <><span className={`font-semibold ${statusText('partial')}`}>일부 납부</span> {formatKRW(paid)} / {formatKRW(expected)}</>
                          : <><span className={`font-semibold ${statusText(state)}`}>{overdue ? '미납' : '납부 예정'}</span> · {formatDate(dueDate)} · {formatKRW(expected)}</>}
                    </p>
                  </div>
                  </ContractLink>
                  {(!settled || paid > 0) && (
                    <button
                      onClick={() => setPayTarget({ contract, ym: stats.ym })}
                      className="shrink-0 rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
                    >
                      {settled || !can('payments') ? '입금 관리' : '납부 처리'}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* 계약 만료 임박 */}
      <div data-tone="gold" className="tinted-card overflow-hidden rounded-2xl shadow-sm">
        <button
          onClick={() => onNavigate('expiring')}
          className="tint-divider flex w-full items-center justify-between border-b px-4 py-3 hover:bg-amber-100/60"
        >
          <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-amber-800" />
            {EXPIRY_REMINDER_DAYS}일 이내 계약 만료
          </h2>
          <span className="text-xs font-semibold text-amber-800">{stats.expiring.length}건</span>
        </button>
        {stats.expiring.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-gray-600">
            임박한 계약 만료가 없습니다
          </div>
        ) : (
          <ul className="divide-y divide-amber-200/50">
            {stats.expiring.slice(0, 5).map((contract) => {
              const unit = unitById.get(contract.unit_id);
              const d = daysUntil(contract.end_date, today);
              return (
                <li key={contract.id} className="px-2.5 py-1.5">
                  <ContractLink contractId={contract.id} label={`${contract.tenant_name} 계약 상세 보기`} className="flex w-full items-center gap-3 px-1.5 py-1.5">
                  <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${STATUS_TONES.expiring.soft}`}>
                    <CalendarClock className={`h-5 w-5 ${statusText('expiring')}`} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-gray-900">
                      {contract.tenant_name}
                      <span className="ml-1.5 text-xs font-normal text-gray-600">
                        {unit ? `${unit.room_number}호` : ''}
                      </span>
                    </p>
                    <p className="text-xs text-gray-600">만료일 {formatDate(contract.end_date)}</p>
                  </div>
                  <span className={statusBadge('expiring')}>
                    {d === 0 ? '오늘 만료' : `D-${d}`}
                  </span>
                  </ContractLink>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      </>}
      </div>
      </>}

      {payTarget && (
        <PaymentModal
          open
          contractId={payTarget.contract.id}
          tenantName={payTarget.contract.tenant_name}
          ym={payTarget.ym}
          onClose={() => setPayTarget(null)}
          onSaved={() => { reloadReceipts(); void reload(false); }}
        />
      )}
    </div>
  );
}

interface SummaryCardProps {
  className?: string;
  title: string;
  value: string;
  valueLabel?: string;
  valueTone?: string;
  icon: LucideIcon;
  tone: 'blue' | 'mint' | 'violet' | 'gold' | 'sky' | 'red' | 'indigo' | 'teal' | 'pink' | 'orange';
  rows: { label: string; value: string; tone?: string }[];
  /** 원형 그래프: 조각은 DONUT_COLORS 순서로 칠한다. row = 같은 색 점을 붙일 목록 줄 이름 */
  chart?: { center: string; centerLabel: string; segments: { row?: string; label?: string; status?: StatusKey; value: number; text: string }[] };
  onClick: () => void;
}

/** 원형 그래프 아래 범례: 색 점 + 항목 이름 + 값 (색만으로 구분하지 않게 글자를 함께 보여 준다) */
function DonutLegend({ segments }: { segments: DonutSegment[] }) {
  return (
    <ul className="tint-divider mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t pt-2.5 text-xs">
      {segments.map((segment) => (
        <li key={segment.label} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: segment.color }} />
          <span className="text-gray-600">{segment.label}</span>
          <span className="font-semibold tabular-nums text-gray-900">{segment.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** 비율 표시: 분모가 0이면 0% */
function percentText(part: number, whole: number) {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : '0%';
}

function formatCount(count: number | undefined) {
  return count === undefined ? '—' : `${count.toLocaleString('ko-KR')}건`;
}

function SummaryCard({ title, value, valueLabel, valueTone = 'text-gray-900', icon: Icon, tone, rows, chart, onClick, className = '' }: SummaryCardProps) {
  // 목록 줄과 연결된 조각만 색을 칠하고(DONUT_COLORS 순서), 목록에 없는 '나머지' 조각은 회색으로 둔다.
  let colorIndex = 0;
  const segments: DonutSegment[] = (chart?.segments ?? []).map((segment) => ({
    label: segment.row ?? segment.label ?? '', value: Math.max(segment.value, 0), text: segment.text,
    color: segment.status ? STATUS_HEX[segment.status] : segment.row ? DONUT_COLORS[colorIndex++ % DONUT_COLORS.length] : '#cbd5e1',
  }));
  const colorOf = new Map(segments.map((segment) => [segment.label, segment.color]));
  return (
    <button
      type="button"
      onClick={onClick}
      data-tone={tone}
      className={`tinted-card group flex min-w-0 flex-col rounded-2xl p-3 text-left shadow-sm transition hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 sm:p-4 ${className}`}
    >
      <span className="flex w-full items-start justify-between gap-2">
        <span className="tint-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"><Icon aria-hidden="true" className="h-5 w-5" /></span>
        {chart ? (
          <DonutChart size={66} thickness={15} segments={segments}
            label={`${title} ${chart.centerLabel} ${chart.center}. ${segments.map((segment) => `${segment.label} ${segment.text}`).join(', ')}`}
            center={<><span className="text-[0.7rem] font-bold leading-tight tabular-nums text-gray-900">{chart.center}</span><span className="text-[0.55rem] leading-tight text-gray-500">{chart.centerLabel}</span></>} />
        ) : <ChevronRight aria-hidden="true" className="tint-accent h-4 w-4 transition-transform group-hover:translate-x-0.5" />}
      </span>
      <span className="mt-1.5 flex w-full flex-wrap items-baseline justify-between gap-x-1.5 text-sm font-medium text-gray-600">
        <span className="inline-flex items-center gap-0.5">{title}{chart && <ChevronRight aria-hidden="true" className="tint-accent h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />}</span>
        {valueLabel && <span className="text-xs text-gray-600">{valueLabel}</span>}
      </span>
      <span className={`mt-0.5 break-all text-2xl font-bold tracking-tight tabular-nums ${valueTone}`}>{value}</span>
      <span className="tint-divider mt-3 flex w-full flex-1 flex-col gap-1.5 border-t pt-2.5 text-xs">
        {rows.map((row) => (
          <span key={row.label} className="flex items-baseline justify-between gap-1.5">
            <span className="flex shrink-0 items-center gap-1.5 text-gray-600">
              {colorOf.has(row.label) && <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: colorOf.get(row.label) }} />}
              {row.label}
            </span>
            <span className={`min-w-0 break-all text-right font-semibold tabular-nums ${row.tone ?? 'text-gray-900'}`}>{row.value}</span>
          </span>
        ))}
      </span>
    </button>
  );
}

/** 미납이 있는데 자동 안내가 꺼져 있으면 설정 안내를 보여 준다. */
function ReminderOffNotice({ unpaidCount, onSetup }: { unpaidCount: number; onSetup: () => void }) {
  if (unpaidCount === 0) return null;
  return (
    <div data-tone="indigo" className="tinted-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 shadow-sm">
      <p className="text-sm text-gray-800">
        <strong>미납 {unpaidCount.toLocaleString('ko-KR')}건</strong>이 있습니다. 미납 자동 안내를 켜면 납부기한이 지난 세입자에게 이메일과 알림으로 자동 안내합니다.
      </p>
      <Button type="button" onClick={onSetup}><Send aria-hidden="true" className="h-4 w-4" /> 자동 안내 설정하기</Button>
    </div>
  );
}
