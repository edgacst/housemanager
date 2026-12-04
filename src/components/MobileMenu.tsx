import { useEffect, useRef } from 'react';
import {
  AlertTriangle, Banknote, BookOpen, Building2, CalendarClock, Crown, UserCog, FileSpreadsheet, FileText, Gauge, Home, Landmark, Link2, LogOut, Megaphone,
  MessageCircleQuestion, MessagesSquare, Receipt, ReceiptText, Send, Settings2, ShieldCheck, Smartphone, Store, UsersRound, Wallet, Wrench, X, type LucideIcon,
} from 'lucide-react';
import type { DashboardDestination } from '@/components/Dashboard';
import { useAuth } from '@/lib/auth';
import { FREE_PLAN_TABS } from '@/lib/planAccess';
import { useTeamAccess } from '@/lib/teamAccess';

export type MenuTab = 'dashboard' | DashboardDestination;

interface Item {
  icon: LucideIcon;
  label: string;
  /** 앱 안 화면 */
  tab?: MenuTab;
  /** 다른 페이지 (공지사항 등) */
  href?: string;
  badge?: number;
}

/** 휴대폰 화면의 삼선 메뉴: 앱의 모든 화면과 바로가기를 한곳에 모은 오른쪽 서랍 */
export function MobileMenu({ open, onClose, tab, onNavigate, badges, freePlan, siteAdmin, onSignOut }: {
  open: boolean;
  onClose: () => void;
  tab: MenuTab;
  onNavigate: (tab: MenuTab) => void;
  badges: Partial<Record<MenuTab, number>>;
  freePlan: boolean;
  siteAdmin: boolean;
  onSignOut: () => void;
}) {
  const { session } = useAuth();
  const { isOwner, canCompanyWide } = useTeamAccess();
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // 열려 있는 동안: 뒤 화면 스크롤 막기, Esc로 닫기, 서랍 안에서만 Tab 이동, 닫으면 원래 버튼으로 초점 돌려주기
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const items = panelRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled])');
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, [open, onClose]);

  // 닫혀 있을 때는 화면 밖 서랍의 버튼에 Tab으로 들어가지 않게 한다
  useEffect(() => { if (panelRef.current) panelRef.current.inert = !open; }, [open]);

  const allowed = (item: Item) => !item.tab || !freePlan || FREE_PLAN_TABS.has(item.tab);
  const sections: { title: string; items: Item[] }[] = [
    { title: '주요 화면', items: [
      { icon: Home, label: '대시보드', tab: 'dashboard' },
      { icon: AlertTriangle, label: '미납', tab: 'unpaid', badge: badges.unpaid },
      { icon: CalendarClock, label: '만료예정', tab: 'expiring', badge: badges.expiring },
      { icon: Building2, label: '건물·호실', tab: 'buildings' },
      { icon: FileText, label: '계약', tab: 'contracts' },
      { icon: UsersRound, label: '임차인', tab: 'tenants' },
      { icon: Receipt, label: '정산', tab: 'settlements' },
    ] },
    { title: '수납·안내', items: [
      { icon: Banknote, label: '입금 내역', tab: 'receipts' },
      { icon: Send, label: '미납 자동 안내', tab: 'reminders' },
      { icon: ReceiptText, label: '관리비 고지서', tab: 'fee-notices' },
      { icon: MessagesSquare, label: '세입자 문의', tab: 'messages' },
      { icon: Megaphone, label: '세입자 공지', tab: 'tenant-notices' },
    ] },
    { title: '건물 관리', items: [
      { icon: Store, label: '공실 홍보', tab: 'listings' },
      { icon: Gauge, label: '휴대폰 검침', tab: 'meters' },
      { icon: Wrench, label: '수리 내역', tab: 'repairs' },
      { icon: Wallet, label: '지출', tab: 'expenses' },
      ...(isOwner ? ([{ icon: Landmark, label: '자산 관리', tab: 'assets' }] as Item[]) : []),
    ] },
    { title: '설정·도구', items: [
      { icon: Settings2, label: '운영 도구', tab: 'operations' },
      ...(canCompanyWide('manage') || canCompanyWide('payments') ? ([{ icon: FileSpreadsheet, label: '엑셀 가져오기', tab: 'import' }] as Item[]) : []),
      ...(isOwner ? ([{ icon: UserCog, label: '팀원 관리', tab: 'team' }] as Item[]) : []),
    ] },
    { title: '바로가기', items: [
      ...(siteAdmin ? ([{ icon: ShieldCheck, label: '사이트 운영 관리자', href: '/admin' }] as Item[]) : []),
      { icon: Megaphone, label: '공지사항', href: '/notices' },
      { icon: MessageCircleQuestion, label: '문의게시판', href: '/qna' },
      { icon: Link2, label: '참고 사이트', href: '/links' },
      { icon: Smartphone, label: '휴대폰 앱 설치', href: '/install' },
      { icon: BookOpen, label: '사용설명서', href: '/guide' },
      { icon: Crown, label: '요금제', href: '/pricing' },
    ] },
  ];
  const groups = sections.map((group) => ({ ...group, items: group.items.filter(allowed) })).filter((group) => group.items.length > 0);

  const email = session?.user.email ?? '';

  return (
    <div className={`fixed inset-0 z-50 sm:hidden ${open ? '' : 'pointer-events-none'}`} aria-hidden={!open}>
      <div onClick={onClose} className={`absolute inset-0 bg-slate-900/40 transition-opacity duration-200 ${open ? 'opacity-100' : 'opacity-0'}`} />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="전체 메뉴"
        className={`absolute inset-y-0 right-0 flex w-[92%] max-w-[22rem] flex-col bg-white shadow-2xl transition-transform duration-300 ease-out ${open ? 'translate-x-0' : 'translate-x-full'}`}>
        <div className="flex items-center justify-between border-b border-gray-100 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <div className="min-w-0">
            <p className="text-base font-bold text-gray-900">전체 메뉴</p>
            {email && <p className="truncate text-xs text-gray-500">{email}</p>}
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="메뉴 닫기"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-gray-500 hover:bg-gray-100">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <nav aria-label="전체 메뉴" className="flex-1 overflow-y-auto overscroll-contain px-3 py-3">
          {freePlan && (
            <a href="/pricing" className="mb-3 block rounded-xl bg-blue-50 px-3.5 py-3 text-sm text-blue-800">
              <span className="font-bold">무료 플랜 이용 중</span>
              <span className="mt-0.5 block text-xs text-blue-700">수납·고지서·자산 관리는 구독하면 열립니다 · 요금제 보기 ›</span>
            </a>
          )}
          {groups.map((group) => (
            <section key={group.title} className="mb-3">
              <h2 className="px-2 pb-1.5 text-[11px] font-bold uppercase tracking-wide text-gray-400">{group.title}</h2>
              <ul className={group.title === '주요 화면' ? 'grid grid-cols-2 gap-1.5' : 'space-y-0.5'}>
                {group.items.map((item) => {
                  const current = item.tab === tab;
                  const Icon = item.icon;
                  const tile = group.title === '주요 화면';
                  const className = tile
                    ? `relative flex w-full items-center gap-1.5 rounded-xl px-2.5 py-3 text-left text-sm font-semibold transition-colors ${current ? 'bg-blue-600 text-white' : 'bg-gray-50 text-gray-800 active:bg-gray-100'}`
                    : `relative flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left text-sm font-medium transition-colors ${current ? 'bg-blue-50 text-blue-700' : 'text-gray-700 active:bg-gray-100'}`;
                  const content = <>
                    <Icon aria-hidden="true" className={`h-[18px] w-[18px] shrink-0 ${tile ? '' : current ? 'text-blue-600' : 'text-gray-400'}`} />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.badge ? <span className="grid h-5 min-w-5 place-items-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold text-white" aria-label={`${item.badge}건`}>{item.badge}</span> : null}
                  </>;
                  return (
                    <li key={item.label}>
                      {item.href
                        ? <a href={item.href} className={className}>{content}</a>
                        : <button type="button" aria-current={current ? 'page' : undefined} className={className}
                          onClick={() => { if (item.tab) onNavigate(item.tab); }}>{content}</button>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </nav>

        <div className="border-t border-gray-100 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button type="button" onClick={() => { onClose(); onSignOut(); }}
            className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-sm font-medium text-gray-600 active:bg-gray-100">
            <LogOut aria-hidden="true" className="h-[18px] w-[18px] text-gray-400" /> 로그아웃
          </button>
        </div>
      </div>
    </div>
  );
}
