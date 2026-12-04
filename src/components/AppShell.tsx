import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Building2, Home, LogOut, FileText, AlertTriangle, ArrowLeft, Receipt, Menu } from 'lucide-react';
import { MobileMenu } from '@/components/MobileMenu';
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
import { MeterReadingPage } from '@/components/MeterReadingPage';
import { VacancyListingsPage } from '@/components/VacancyListingsPage';
import { MessagesPage } from '@/components/MessagesPage';
import { ImportPage } from '@/components/ImportPage';
import { AssetsPage } from '@/components/AssetsPage';
import { Button } from '@/components/forms';
import {
  TEAM_ROLE_DESCRIPTIONS, TEAM_ROLE_LABELS, declineTeam, fetchPendingTeamInvites, fetchTeamContext, joinTeam, leaveTeam,
  type PendingTeamInvite, type TeamContext,
} from '@/lib/team';
import { TeamAccessContext } from '@/lib/teamAccess';
import { PageLoading } from '@/components/PageLoading';
import { OpenContractProvider } from '@/lib/contractDetail';
import { FREE_PLAN_TABS, FreePlanContext } from '@/lib/planAccess';
import { fetchOwnerPlanUsage } from '@/lib/accountPlan';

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
  // 대표가 이 계정의 이메일을 팀원으로 등록해 두었으면: 한 곳이면 바로 합류하고 환영 안내를, 여러 곳이거나 합류할 수 없으면 선택 화면을 보여 준다.
  const [pending, setPending] = useState<PendingTeamInvite[]>([]);
  const [joined, setJoined] = useState<TeamContext | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const context = await fetchTeamContext();
        if (!context.is_member) {
          const invites = await fetchPendingTeamInvites().catch(() => []);
          if (invites.length === 1 && !invites[0].owns_buildings) {
            try {
              const joinedContext = await joinTeam(invites[0].id);
              if (!cancelled) { setJoined(joinedContext); setTeam(joinedContext); }
              return;
            } catch {
              // 다른 탭이나 동시에 실행된 요청이 먼저 합류시켰을 수 있다. 최신 상태로 다시 확인한다.
              const latest = await fetchTeamContext().catch(() => null);
              if (latest?.is_member) {
                if (!cancelled) { setJoined(latest); setTeam(latest); }
                return;
              }
              // 그래도 팀원이 아니면 선택 화면에서 이유를 보여 준다.
            }
          }
          if (!cancelled) setPending(invites);
        }
        if (!cancelled) setTeam(context);
      } catch {
        if (!cancelled) setTeam(null);
      }
    })();
    return () => { cancelled = true; };
  }, [attempt]);

  if (team === undefined) return <PageLoading />;
  if (team === null) return (
    <ShellMessage>
      <p role="alert" className="text-sm text-red-700">계정 권한을 불러오지 못했습니다.</p>
      <Button onClick={() => { setTeam(undefined); setAttempt((value) => value + 1); }}>다시 시도</Button>
    </ShellMessage>
  );
  if (!team.is_member && pending.length > 0) {
    return <TeamChoice invites={pending} onDone={(context) => { setPending([]); if (context) { setJoined(context); setTeam(context); } }} />;
  }
  return (
    <TeamAccessContext.Provider value={team}>
      {joined && <JoinedNotice team={joined} onClose={() => setJoined(null)} />}
      <LandlordApp siteAdmin={siteAdmin} team={team} />
    </TeamAccessContext.Provider>
  );
}

/** 방금 자동으로 합류한 팀원에게 한 번 보여 주는 안내. 원하지 않으면 바로 나갈 수 있다. */
function JoinedNotice({ team, onClose }: { team: TeamContext; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="joined-title" className="fixed inset-0 z-[60] flex items-center justify-center bg-gray-900/50 px-4">
      <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-6 shadow-xl">
        <h2 id="joined-title" className="text-lg font-bold text-gray-900">{team.company_name || '회사'}의 팀원이 되었습니다</h2>
        {team.role && <p className="text-sm text-gray-700">역할은 <strong>{TEAM_ROLE_LABELS[team.role]}</strong>입니다. {TEAM_ROLE_DESCRIPTIONS[team.role]}.</p>}
        <p className="text-sm text-gray-600">{team.all_buildings ? '회사의 모든 건물' : `회사 건물 중 ${team.building_ids?.length ?? 0}곳`}을 맡습니다. 위쪽에 소속과 역할이 표시되고, 권한이 있는 메뉴만 보입니다.</p>
        <div className="flex flex-col gap-2 pt-1">
          <Button type="button" disabled={busy} onClick={onClose}>시작하기</Button>
          <button type="button" className="text-sm text-gray-500 underline" disabled={busy} onClick={async () => {
            if (!confirm('팀원 합류를 취소할까요? 이 회사 자료에 더 이상 접근할 수 없습니다.')) return;
            setBusy(true);
            try { await leaveTeam(); window.location.replace('/app'); } catch { setBusy(false); }
          }}>내가 등록한 게 아니에요 (합류 취소)</button>
        </div>
      </div>
    </div>
  );
}

/** 여러 회사가 등록했거나, 건물을 가진 계정이라 자동으로 합류할 수 없을 때 고르는 화면 */
function TeamChoice({ invites, onDone }: { invites: PendingTeamInvite[]; onDone: (joined: TeamContext | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [list, setList] = useState(invites);

  async function act(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await task(); } catch (actionError) { setError(actionError instanceof Error ? actionError.message : '처리하지 못했습니다.'); } finally { setBusy(false); }
  }

  return (
    <ShellMessage>
      <main className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-sm">
        <h1 className="text-xl font-bold text-gray-900">팀원 등록 확인</h1>
        <p className="text-sm text-gray-700">아래 회사가 이 이메일을 팀원으로 등록했습니다. 한 계정은 한 회사의 팀원만 될 수 있습니다.</p>
        <ul className="space-y-2">
          {list.map((invite) => (
            <li key={invite.id} className="space-y-2 rounded-xl border border-gray-200 p-3 text-sm">
              <p className="font-semibold text-gray-900">{invite.company_name}</p>
              <p className="text-gray-600">{TEAM_ROLE_LABELS[invite.role]} · {invite.all_buildings ? '모든 건물' : `건물 ${invite.building_count}곳`}</p>
              {invite.owns_buildings && <p className="text-amber-800">이 계정은 직접 건물을 등록해 쓰고 있어 팀원이 될 수 없습니다. 팀원용으로 다른 이메일로 가입해 달라고 대표에게 알려 주세요.</p>}
              <div className="flex gap-2">
                <Button type="button" className="!px-3 !py-2 text-xs" disabled={busy || invite.owns_buildings}
                  onClick={() => void act(async () => onDone(await joinTeam(invite.id)))}>이 회사에 합류</Button>
                <Button type="button" variant="ghost" className="!px-3 !py-2 text-xs" disabled={busy}
                  onClick={() => void act(async () => {
                    await declineTeam(invite.id);
                    const rest = list.filter((item) => item.id !== invite.id);
                    setList(rest);
                    if (rest.length === 0) onDone(null);
                  })}>거절</Button>
              </div>
            </li>
          ))}
        </ul>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
        <button type="button" className="text-sm text-gray-500 underline" disabled={busy} onClick={() => onDone(null)}>나중에 정하고 내 계정으로 계속</button>
      </main>
    </ShellMessage>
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
  // 목록 어디서든 누른 계약의 상세 창 (닫으면 보던 목록 그대로)
  const [openContractId, setOpenContractId] = useState<string | null>(null);
  const stats = useDashboardData(contracts, payments, today);
  // 무료 플랜이면 건물·계약 화면만 (undefined = 확인 중: 자동 청구 생성을 미룬다)
  const [freePlan, setFreePlan] = useState<boolean>();
  useEffect(() => {
    let active = true;
    fetchOwnerPlanUsage().then((plan) => { if (active) setFreePlan(plan.plan === 'free'); }, () => { if (active) setFreePlan(false); });
    return () => { active = false; };
  }, []);
  const tabs = freePlan ? TABS.filter(({ key }) => FREE_PLAN_TABS.has(key)) : TABS;
  const tabAllowed = !freePlan || FREE_PLAN_TABS.has(tab);

  const [menuOpen, setMenuOpen] = useState(false);

  /*
   * 휴대폰 뒤로 가기: 화면 이동·메뉴·계약 상세를 브라우저 방문 기록에 남긴다 (주소는 그대로).
   * 기록 한 칸 = { hmTab, hmMenu?, hmContract? }. 뒤로 가면 popstate에서 그 칸의 상태로 되돌린다.
   */
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const exitGuardArmed = useRef(false);
  const exitHintTimer = useRef<number>();
  const [exitHint, setExitHint] = useState(false);
  const showTab = useCallback((nextTab: Tab) => {
    if (nextTab === tabRef.current) return;
    if (tabRef.current === 'dashboard') dashboardScroll.current = window.scrollY;
    setTab(nextTab);
  }, []);
  useEffect(() => {
    const state = window.history.state as { hmTab?: Tab } | null;
    if (!state?.hmTab) window.history.replaceState({ ...state, hmTab: 'dashboard' }, '');
    else if (state.hmTab !== 'dashboard') window.history.replaceState({ hmTab: 'dashboard' }, '');
    /*
     * 대시보드에서 뒤로 가기를 바로 종료로 쓰지 않도록, 첫 터치 때 대시보드 위에 '종료 대기' 칸을 하나 더 쌓는다.
     * 뒤로 가서 그 칸이 빠지면 "한 번 더 누르면 종료" 안내를 띄우고, 그 상태에서 한 번 더 누르면 앱이 닫힌다.
     * 크롬은 사용자 동작 없이 쌓은 기록 칸을 뒤로 가기에서 건너뛴다. 터치는 손가락을 뗄 때(pointerup·click)
     * 사용자 동작으로 인정되므로 그때, 그리고 실제로 인정된 상태(userActivation.isActive)에서만 쌓는다.
     */
    const armExitGuard = (event: PointerEvent | MouseEvent) => {
      // PC 마우스는 제외: 휴대폰 터치나 홈 화면에 설치한 앱에서만
      const pointerType = 'pointerType' in event ? event.pointerType : '';
      if (pointerType === 'mouse' || (pointerType !== 'touch' && pointerType !== 'pen' && !window.matchMedia('(display-mode: standalone)').matches)) return;
      if (navigator.userActivation && !navigator.userActivation.isActive) return;
      const current = window.history.state as { hmTab?: Tab; hmMenu?: boolean; hmContract?: string; hmGuard?: boolean } | null;
      if (exitGuardArmed.current || current?.hmGuard || current?.hmMenu || current?.hmContract || (current?.hmTab ?? 'dashboard') !== 'dashboard') return;
      exitGuardArmed.current = true;
      window.history.pushState({ hmTab: 'dashboard', hmGuard: true }, '');
    };
    window.addEventListener('pointerup', armExitGuard, { capture: true });
    window.addEventListener('click', armExitGuard, { capture: true });
    const onPop = (event: PopStateEvent) => {
      const next = event.state as { hmTab?: Tab; hmMenu?: boolean; hmContract?: string; hmGuard?: boolean } | null;
      if (exitGuardArmed.current && !next?.hmGuard && !next?.hmMenu && !next?.hmContract && (next?.hmTab ?? 'dashboard') === 'dashboard') {
        // 종료 대기 칸이 빠졌다 = 대시보드에서 뒤로 가기를 한 번 눌렀다
        exitGuardArmed.current = false;
        setExitHint(true);
        window.clearTimeout(exitHintTimer.current);
        exitHintTimer.current = window.setTimeout(() => setExitHint(false), 2500);
      }
      setMenuOpen(Boolean(next?.hmMenu));
      setOpenContractId(next?.hmContract ?? null);
      showTab(next?.hmTab ?? 'dashboard');
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('pointerup', armExitGuard, { capture: true });
      window.removeEventListener('click', armExitGuard, { capture: true });
      window.clearTimeout(exitHintTimer.current);
    };
  }, [showTab]);

  const [feeBuildingId, setFeeBuildingId] = useState<string | undefined>();

  function navigate(nextTab: Tab) {
    const fromMenu = (window.history.state as { hmMenu?: boolean } | null)?.hmMenu;
    setMenuOpen(false);
    setOpenContractId(null);
    if (nextTab === tab) {
      if (fromMenu) window.history.back();
      return;
    }
    // 메뉴에서 고른 화면은 메뉴 기록 칸을 바꿔 쓴다 (뒤로 가면 메뉴가 아니라 이전 화면으로)
    if (fromMenu) window.history.replaceState({ hmTab: nextTab }, '');
    else window.history.pushState({ hmTab: nextTab }, '');
    showTab(nextTab);
  }
  const openMenu = () => {
    window.history.pushState({ hmTab: tab, hmMenu: true }, '');
    setMenuOpen(true);
  };
  const closeMenu = useCallback(() => {
    if ((window.history.state as { hmMenu?: boolean } | null)?.hmMenu) window.history.back();
    else setMenuOpen(false);
  }, []);
  const openContract = useCallback((contractId: string) => {
    window.history.pushState({ hmTab: tabRef.current, hmContract: contractId }, '');
    setOpenContractId(contractId);
  }, []);
  const closeContractDetail = useCallback(() => {
    if ((window.history.state as { hmContract?: string } | null)?.hmContract) window.history.back();
    else setOpenContractId(null);
  }, []);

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
    if (!canRecord || freePlan !== false || loading || error || autoGenRef.current === ym) return;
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
  }, [canRecord, freePlan, loading, error, contracts, payments, reload, ym]);

  // 앱을 열지 않았던 지난달의 누락 기록은 로그인 후 한 번 서버에서 채운다.
  const pastFillRef = useRef(false);
  useEffect(() => {
    if (!canRecord || freePlan !== false || loading || error || pastFillRef.current) return;
    pastFillRef.current = true;
    fillMissingPastMonths()
      .then((filled) => { if (filled > 0) return reload(false); })
      .catch(() => { pastFillRef.current = false; });
  }, [canRecord, freePlan, loading, error, reload]);

  const badges: Partial<Record<Tab, number>> = freePlan ? {} : {
    unpaid: stats.unpaidCount,
    expiring: stats.expiring.length,
  };

  if (loading) return <PageLoading label="데이터를 불러오는 중" />;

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
    <div className="landlord-app min-h-screen bg-gray-50 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:pb-0">
      {/* 상단 헤더 (PC) */}
      <header className="sticky top-[env(safe-area-inset-top)] z-40 hidden sm:block border-b border-gray-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 lg:px-6">
          <a href="/" aria-label="하우스매니저 서비스 소개" className="flex shrink-0 items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600">
              <Building2 className="h-4.5 w-4.5 text-white" style={{ width: 18, height: 18 }} />
            </div>
            <span className="whitespace-nowrap text-lg font-bold text-gray-900">하우스매니저</span>
          </a>
          <nav className="flex items-center gap-1">
            {tabs.map(({ key, label, icon: Icon }) => (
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

      {team.is_member && <div className="sticky top-[calc(4rem+env(safe-area-inset-top))] z-30 hidden sm:block"><TeamMemberBar team={team} /></div>}

      {/* 모바일 헤더 */}
      <header className="sticky top-[env(safe-area-inset-top)] z-40 flex h-14 items-center justify-between border-b border-gray-200 bg-white/95 px-4 backdrop-blur sm:hidden">
        <a href="/" aria-label="하우스매니저 서비스 소개" className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600">
            <Building2 className="h-4 w-4 text-white" />
          </div>
          <span className="text-base font-bold text-gray-900">하우스매니저</span>
        </a>
        <button type="button" onClick={openMenu} aria-label="전체 메뉴 열기" aria-expanded={menuOpen} aria-haspopup="dialog"
          className="relative -mr-2 grid h-11 w-11 place-items-center rounded-xl text-gray-700 active:bg-gray-100">
          <Menu className="h-6 w-6" aria-hidden="true" />
          {(badges.unpaid ?? 0) + (badges.expiring ?? 0) > 0 && <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-white" aria-hidden="true" />}
        </button>
      </header>
      <MobileMenu open={menuOpen} onClose={closeMenu} tab={tab} onNavigate={navigate} badges={badges}
        freePlan={freePlan === true} siteAdmin={siteAdmin} onSignOut={signOutWithDevicePush} />

      {team.is_member && <div className="sm:hidden"><TeamMemberBar team={team} /></div>}

      <FreePlanContext.Provider value={freePlan === true}>
      <OpenContractProvider value={openContract}>
      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
        {!tabAllowed ? <PaidFeatureNotice backAction={dashboardBack} /> : <>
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
          backAction={dashboardBack} reloadPayments={() => reload(false)} initialBuildingId={feeBuildingId} />}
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
        {tab === 'meters' && <MeterReadingPage buildings={buildings} backAction={dashboardBack}
          onEditFeeItems={(id) => { setFeeBuildingId(id); navigate('fee-notices'); }} />}
        {tab === 'listings' && <VacancyListingsPage backAction={dashboardBack} />}
        {tab === 'messages' && <MessagesPage backAction={dashboardBack} />}
        {tab === 'assets' && !team.is_member && <AssetsPage buildings={buildings} units={units} contracts={contracts} today={today} backAction={dashboardBack} />}
        {tab === 'import' && <ImportPage buildings={buildings} units={units} contracts={contracts} reload={() => reload(false)} backAction={dashboardBack} />}
        {tab === 'operations' && (
          <OperationsPage buildings={buildings} units={units} contracts={contracts} payments={payments} today={today} reload={() => reload(false)} />
        )}
        </>}
      </main>
      </OpenContractProvider>
      {openContractId && (
        <ContractsPage key={openContractId} contracts={contracts} units={units} buildings={buildings} today={today} reload={reload}
          detailId={openContractId} onDetailClose={closeContractDetail} />
      )}
      </FreePlanContext.Provider>

      {/* 모바일 하단 탭 */}
      {exitHint && (
        <div role="status" className="fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[75] flex justify-center px-4 sm:hidden">
          <p className="rounded-full bg-slate-900/90 px-4 py-2.5 text-sm font-medium text-white shadow-lg">뒤로 버튼을 한 번 더 누르면 종료됩니다</p>
        </div>
      )}
      <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-gray-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden">
        <div className={`grid ${tabs.length === 6 ? 'grid-cols-6' : 'grid-cols-3'}`}>
          {tabs.map(({ key, label, icon: Icon }) => (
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

/** 무료 플랜에서 스타터 이상 기능을 열었을 때 */
function PaidFeatureNotice({ backAction }: { backAction: ReactNode }) {
  return (
    <div className="space-y-4">
      {backAction}
      <section data-tone="blue" className="tinted-card rounded-2xl p-6 text-center shadow-sm">
        <h1 className="text-lg font-bold text-gray-900">스타터 이상 요금제에서 쓸 수 있는 기능입니다</h1>
        <p className="mx-auto mt-2 max-w-md break-keep text-sm leading-relaxed text-gray-700">
          무료 플랜에서는 건물·호실과 임차인·계약 화면을 쓸 수 있습니다. 수납·미납, 관리비 고지서, 세입자 포털, 정산·보고서, 자산 관리 등은 구독하면 바로 열립니다. 등록한 자료는 그대로 남아 있습니다.
        </p>
        <a href="/pricing" className="mt-4 inline-flex min-h-10 items-center rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700">요금제 보기</a>
      </section>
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
