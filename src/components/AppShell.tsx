import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Building2, Home, LogOut, FileText, AlertTriangle, ArrowLeft, Receipt } from 'lucide-react';
import { signOutWithDevicePush } from '@/lib/devicePush';
import { useRenterData } from '@/lib/useRenterData';
import { Dashboard, type DashboardDestination } from '@/components/Dashboard';
import { BuildingsPage } from '@/components/BuildingsPage';
import { ContractsPage } from '@/components/ContractsPage';
import { ExpiringPage, UnpaidPage } from '@/components/UnpaidExpiringPages';
import { SettlementsPage } from '@/components/SettlementsPage';
import { OperationsPage } from '@/components/OperationsPage';
import { ReceiptsPage } from '@/components/ReceiptsPage';
import { ExpensesPage } from '@/components/ExpensesPage';
import { FeeNoticesPage } from '@/components/FeeNoticesPage';
import { ArrearsRemindersPage } from '@/components/ArrearsRemindersPage';
import { RepairHistoryPage } from '@/components/RepairHistoryPage';
import { TenantsPage } from '@/components/TenantsPage';
import { useDashboardData } from '@/lib/dashboard';
import { missingPaymentContracts } from '@/lib/billing';
import { fillMissingPastMonths, generateMonthlyPayments } from '@/lib/payments';
import { todayISO } from '@/lib/format';
import { TeamPage } from '@/components/TeamPage';
import { TenantNoticesPage } from '@/components/TenantNoticesPage';
import { Button } from '@/components/forms';
import { TEAM_ROLE_LABELS, fetchTeamContext, leaveTeam, type TeamContext } from '@/lib/team';
import { TeamAccessContext } from '@/lib/teamAccess';

type Tab = 'dashboard' | DashboardDestination;

const TABS: { key: Tab; label: string; icon: typeof Home }[] = [
  { key: 'dashboard', label: '대시보드', icon: Home },
  { key: 'unpaid', label: '미납', icon: AlertTriangle },
  { key: 'expiring', label: '만료예정', icon: FileText },
  { key: 'buildings', label: '건물', icon: Building2 },
  { key: 'contracts', label: '계약', icon: FileText },
  { key: 'settlements', label: '정산', icon: Receipt },
];

/** 로그인한 계정이 대표인지 팀원인지 먼저 확인한 뒤 화면을 연다. */
export function AppShell({ siteAdmin }: { siteAdmin: boolean }) {
  const [team, setTeam] = useState<TeamContext | null>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchTeamContext().then((context) => { if (!cancelled) setTeam(context); }).catch(() => { if (!cancelled) setTeam(null); });
    return () => { cancelled = true; };
  }, [attempt]);

  if (team === undefined) return <ShellMessage><div className="h-8 w-8 animate-spin rounded-full border-blue-600 border-t-transparent" style={{ borderWidth: 3 }} /></ShellMessage>;
  if (team === null) return (
    <ShellMessage>
      <p role="alert" className="text-sm text-red-700">계정 권한을 불러오지 못했습니다.</p>
      <Button onClick={() => { setTeam(undefined); setAttempt((value) => value + 1); }}>다시 시도</Button>
    </ShellMessage>
  );
  return (
    <TeamAccessContext.Provider value={team}>
      <LandlordApp siteAdmin={siteAdmin} team={team} />
    </TeamAccessContext.Provider>
  );
}

function ShellMessage({ children }: { children: ReactNode }) {
  return <div className="landlord-app flex min-h-screen flex-col items-center justify-center gap-3 bg-gray-50 px-4">{children}</div>;
}

/** 팀원에게 어느 회사의 어떤 역할로 일하는지 보여 주고, 회사에서 나갈 수 있게 한다. */
function TeamMemberBar({ team }: { team: TeamContext }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className="border-b border-blue-100 bg-blue-50">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm text-blue-900 sm:px-6">
        <p><strong>{team.company_name || '회사'}</strong> 팀원 · {team.role ? TEAM_ROLE_LABELS[team.role] : ''}{team.all_buildings ? ' · 모든 건물' : ` · 담당 건물 ${team.building_ids?.length ?? 0}곳`}</p>
        <button type="button" className="text-xs underline" disabled={busy} onClick={async () => {
          if (!confirm(`${team.company_name || '회사'}에서 나갈까요? 나가면 회사 자료에 더 이상 접근할 수 없습니다.`)) return;
          setBusy(true);
          setError('');
          try { await leaveTeam(); window.location.replace('/app'); }
          catch (leaveError) { setError(leaveError instanceof Error ? leaveError.message : '회사에서 나가지 못했습니다.'); setBusy(false); }
        }}>회사에서 나가기</button>
        {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}
      </div>
    </div>
  );
}

function LandlordApp({ siteAdmin, team }: { siteAdmin: boolean; team: TeamContext }) {
  const [today, setToday] = useState(() => todayISO());
  // 이번 달·지난달 납부 기록 자동 생성은 수납 권한이 있는 계정만 한다.
  const canRecord = team.permissions.includes('payments');
  const ym = today.slice(0, 7);
  const { buildings, units, contracts, payments, loading, error, reload } = useRenterData(ym);
  const [tab, setTab] = useState<Tab>('dashboard');
  const dashboardScroll = useRef(0);
  const stats = useDashboardData(contracts, payments, today);

  function navigate(nextTab: Tab) {
    if (nextTab === tab) return;
    if (tab === 'dashboard') dashboardScroll.current = window.scrollY;
    setTab(nextTab);
  }

  useLayoutEffect(() => {
    window.scrollTo({ top: tab === 'dashboard' ? dashboardScroll.current : 0, behavior: 'instant' });
  }, [tab]);

  useEffect(() => {
    const refreshDate = () => setToday(todayISO());
    const timer = window.setInterval(refreshDate, 30_000);
    window.addEventListener('focus', refreshDate);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshDate);
    };
  }, []);

  // 로그인 후 데이터가 로드되면, 이번 달 분 누락된 납부 기록을 자동 생성 (중복 없음)
  const autoGenRef = useRef<string | null>(null);
  useEffect(() => {
    if (!canRecord || loading || error || autoGenRef.current === ym) return;
    if (missingPaymentContracts(contracts, payments, ym).length === 0) return;
    autoGenRef.current = ym;
    let cancelled = false;
    generateMonthlyPayments(contracts, payments, ym)
      .then(() => {
        if (!cancelled) return reload(false);
      })
      .catch(() => {
        if (autoGenRef.current === ym) autoGenRef.current = null;
      });
    return () => { cancelled = true; };
  }, [canRecord, loading, error, contracts, payments, reload, ym]);

  // 앱을 열지 않았던 지난달의 누락 기록은 로그인 후 한 번 서버에서 채운다.
  const pastFillRef = useRef(false);
  useEffect(() => {
    if (!canRecord || loading || error || pastFillRef.current) return;
    pastFillRef.current = true;
    fillMissingPastMonths()
      .then((filled) => { if (filled > 0) return reload(false); })
      .catch(() => { pastFillRef.current = false; });
  }, [canRecord, loading, error, reload]);

  const badges: Partial<Record<Tab, number>> = {
    unpaid: stats.unpaidCount,
    expiring: stats.expiring.length,
  };

  if (loading) {
    return (
      <div className="landlord-app min-h-screen flex items-center justify-center bg-gray-50">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-3 border-blue-600 border-t-transparent" style={{ borderWidth: 3 }} />
          <p className="text-sm text-gray-500">데이터를 불러오는 중...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="landlord-app min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="rounded-2xl bg-white p-6 text-center shadow-sm max-w-sm">
          <p className="text-sm font-semibold text-red-600">데이터를 불러오지 못했습니다</p>
          <p className="mt-1 text-xs text-gray-500">{error}</p>
          <button
            onClick={() => void reload()}
            className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
          >
            다시 시도
          </button>
        </div>
      </div>
    );
  }

  const dashboardBack = (
    <button type="button" className="inline-flex items-center gap-1.5 rounded-md py-1 text-sm font-semibold text-blue-700 hover:underline"
      onClick={() => navigate('dashboard')}><ArrowLeft size={16} aria-hidden="true" /> 대시보드로</button>
  );

  return (
    <div className="landlord-app min-h-screen bg-gray-50 pb-20 sm:pb-0">
      {/* 상단 헤더 (PC) */}
      <header className="sticky top-0 z-40 hidden sm:block border-b border-gray-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 lg:px-6">
          <a href="/" aria-label="하우스매니저 서비스 소개" className="flex shrink-0 items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600">
              <Building2 className="h-4.5 w-4.5 text-white" style={{ width: 18, height: 18 }} />
            </div>
            <span className="whitespace-nowrap text-lg font-bold text-gray-900">하우스매니저</span>
          </a>
          <nav className="flex items-center gap-1">
            {TABS.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                onClick={() => navigate(key)}
                aria-current={tab === key ? 'page' : undefined}
                className={`relative flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-sm font-semibold transition-colors lg:px-3.5 ${
                  tab === key ? 'bg-blue-50 text-blue-700' : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800'
                }`}
              >
                <Icon aria-hidden="true" className="hidden h-4 w-4 md:block" />
                {label}
                {badges[key] ? (
                  <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                    {badges[key]}
                  </span>
                ) : null}
              </button>
            ))}
            <SignOutButton onSignOut={signOutWithDevicePush} />
          </nav>
        </div>
      </header>

      {team.is_member && <div className="sticky top-16 z-30 hidden sm:block"><TeamMemberBar team={team} /></div>}

      {/* 모바일 헤더 */}
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-gray-200 bg-white/95 px-4 backdrop-blur sm:hidden">
        <a href="/" aria-label="하우스매니저 서비스 소개" className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600">
            <Building2 className="h-4 w-4 text-white" />
          </div>
          <span className="text-base font-bold text-gray-900">하우스매니저</span>
        </a>
        <SignOutButton onSignOut={signOutWithDevicePush} />
      </header>

      {team.is_member && <div className="sm:hidden"><TeamMemberBar team={team} /></div>}

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
        {tab === 'dashboard' && (
          <Dashboard
            buildings={buildings}
            contracts={contracts}
            payments={payments}
            units={units}
            today={today}
            siteAdmin={siteAdmin}
            reload={reload}
            onNavigate={navigate}
          />
        )}
        {tab === 'unpaid' && (
          <UnpaidPage buildings={buildings} contracts={contracts} payments={payments} units={units} today={today} reload={reload} />
        )}
        {tab === 'expiring' && <ExpiringPage contracts={contracts} units={units} today={today} reload={() => reload(false)} />}
        {tab === 'buildings' && (
          <BuildingsPage buildings={buildings} units={units} contracts={contracts} today={today} reload={() => reload(false)} />
        )}
        {(tab === 'tenants' || tab === 'monthly-tenants' || tab === 'jeonse-tenants') && (
          <TenantsPage key={tab} buildings={buildings} units={units} contracts={contracts} today={today}
            view={tab} backAction={dashboardBack} />
        )}
        {tab === 'receipts' && <ReceiptsPage buildings={buildings} units={units} contracts={contracts} today={today}
          backAction={dashboardBack} reloadPayments={() => reload(false)} />}
        {tab === 'reminders' && <ArrearsRemindersPage buildings={buildings} units={units} contracts={contracts}
          backAction={dashboardBack} reload={() => reload(false)} />}
        {tab === 'fee-notices' && <FeeNoticesPage buildings={buildings} units={units} contracts={contracts} today={today}
          backAction={dashboardBack} reloadPayments={() => reload(false)} />}
        {tab === 'expenses' &&<ExpensesPage buildings={buildings} units={units} today={today} backAction={dashboardBack} />}
        {tab === 'repairs' && <RepairHistoryPage buildings={buildings} backAction={dashboardBack} onViewExpenses={() => navigate('repair-expenses')} />}
        {tab === 'repair-expenses' && <ExpensesPage buildings={buildings} units={units} today={today} repairOnly backAction={(
          <button type="button" className="inline-flex items-center gap-1.5 rounded-md py-1 text-sm font-semibold text-blue-700 hover:underline"
            onClick={() => navigate('repairs')}><ArrowLeft size={16} aria-hidden="true" /> 수리 내역으로</button>
        )} />}
        {tab === 'contracts' && (
          <ContractsPage contracts={contracts} units={units} buildings={buildings} today={today} reload={reload} />
        )}
        {tab === 'settlements' && (
          <SettlementsPage buildings={buildings} units={units} contracts={contracts} payments={payments} today={today} />
        )}
        {tab === 'team' && !team.is_member && <TeamPage buildings={buildings} backAction={dashboardBack} />}
        {tab === 'tenant-notices' && <TenantNoticesPage buildings={buildings} backAction={dashboardBack} />}
        {tab === 'operations' && (
          <OperationsPage buildings={buildings} units={units} contracts={contracts} payments={payments} today={today} reload={() => reload(false)} />
        )}
      </main>

      {/* 모바일 하단 탭 */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-gray-200 bg-white sm:hidden">
        <div className="grid grid-cols-6">
          {TABS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => navigate(key)}
              aria-current={tab === key ? 'page' : undefined}
              className={`relative flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors ${
                tab === key ? 'text-blue-600' : 'text-gray-400'
              }`}
            >
              <Icon className="h-5 w-5" />
              {label}
              {badges[key] ? (
                <span className="absolute top-1 right-1/2 translate-x-4 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-bold text-white">
                  {badges[key]}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}

function SignOutButton({ onSignOut }: { onSignOut: () => void }) {
  return (
    <button
      onClick={onSignOut}
      className="ml-2 flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-gray-400 hover:bg-gray-50 hover:text-gray-600 transition-colors"
    >
      <LogOut className="h-4 w-4" />
      <span className="hidden md:inline">로그아웃</span>
    </button>
  );
}
