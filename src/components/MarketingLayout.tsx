import { useEffect, useState, type MouseEventHandler, type ReactNode } from 'react';
import { ArrowRight, Building2, Menu, X } from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import { useAuth } from '@/lib/auth';
import { signOutWithDevicePush } from '@/lib/devicePush';
import { portalPaths } from '@/lib/portalEntry';
import { siteOperator } from '@/lib/siteOperator';

const container = 'mx-auto w-full max-w-[78rem] px-5 sm:px-8';
const companyDetails = [
  { label: '상호', value: siteOperator.company },
  { label: '사업자번호', value: siteOperator.businessNumber },
  { label: '대표자', value: siteOperator.representative },
  { label: '대표자 전화', value: siteOperator.phone, href: siteOperator.phoneHref },
  { label: '주소', value: siteOperator.address },
  { label: '이메일', value: siteOperator.email, href: siteOperator.emailHref },
  { label: '통신판매업', value: siteOperator.mailOrderNumber },
];

/** 주 메뉴 (PC는 머리글 가운데, 휴대폰은 삼선 메뉴 안) */
const mainLinks: { href: string; label: string; page?: string }[] = [
  { href: '/features', label: '기능 소개', page: 'features' },
  { href: '/guide', label: '사용설명서', page: 'guide' },
  { href: '/pricing', label: '요금제', page: 'pricing' },
  { href: '/notices', label: '공지사항', page: 'notices' },
  { href: '/links', label: '참고 사이트', page: 'links' },
  { href: portalPaths.tenant, label: '세입자 포털' },
];

export type MarketingPage = 'home' | 'features' | 'guide' | 'pricing' | 'notices' | 'links' | 'privacy' | 'terms';

export function MarketingLayout({ page, children, onLinkClick }: {
  page: MarketingPage;
  children: ReactNode;
  onLinkClick: MouseEventHandler<HTMLDivElement>;
}) {
  const { session } = useAuth();
  const user = session?.user;
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const menuButton = (
    <button type="button" onClick={() => setMenuOpen((value) => !value)} aria-expanded={menuOpen} aria-controls="marketing-menu"
      aria-label={menuOpen ? '메뉴 닫기' : '메뉴 열기'} className="grid size-10 place-items-center rounded-lg text-white hover:bg-white/10 sm:hidden">
      {menuOpen ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
    </button>
  );

  return (
    <div onClick={onLinkClick} className="marketing-site relative bg-white text-[#10233a] [&_a:focus-visible]:outline [&_a:focus-visible]:outline-2 [&_a:focus-visible]:outline-offset-4">
      <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-20 focus:rounded-md focus:bg-white focus:px-4 focus:py-2">본문으로 이동</a>
      <header className="relative z-10 border-b border-white/15 bg-[#123f5f] text-white">
        <div className={`${container} grid grid-cols-[1fr_auto] items-center gap-x-3 max-[359px]:gap-x-2 max-[359px]:px-3 ${user
          ? 'sm:grid-cols-[auto_minmax(0,1fr)] xl:grid-cols-[auto_minmax(0,1fr)_auto] xl:gap-x-7'
          : 'lg:grid-cols-[1fr_auto_1fr] lg:gap-x-7'}`}>
          <a href="/" className="flex min-h-[4.25rem] w-fit items-center gap-2.5 whitespace-nowrap text-lg font-extrabold tracking-tight max-[359px]:gap-2 max-[359px]:text-base sm:text-xl lg:min-h-[5rem]">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#79ebde]/15 text-[#9bf3ea]">
              <Building2 size={21} aria-hidden="true" />
            </span>
            하우스매니저
          </a>
          <nav aria-label="주 메뉴" className={`col-span-2 row-start-2 max-sm:hidden flex min-h-11 items-center justify-between gap-1 border-t border-white/10 text-xs font-semibold text-slate-200 max-[379px]:flex-wrap max-[379px]:justify-center max-[379px]:gap-x-3 max-[379px]:gap-y-1 max-[379px]:py-1.5 sm:gap-5 sm:text-sm lg:gap-8 ${user
            ? 'sm:justify-center xl:col-span-1 xl:col-start-2 xl:row-start-1 xl:border-none'
            : 'sm:justify-start lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:border-none'}`}>
            <a href="/features" aria-current={page === 'features' ? 'page' : undefined}
              className="whitespace-nowrap hover:text-[#9bf3ea] aria-[current=page]:text-[#9bf3ea]">기능 소개</a>
            <a href="/guide" aria-current={page === 'guide' ? 'page' : undefined}
              className="whitespace-nowrap hover:text-[#9bf3ea] aria-[current=page]:text-[#9bf3ea]">사용설명서</a>
            <a href="/pricing" aria-current={page === 'pricing' ? 'page' : undefined}
              className="whitespace-nowrap hover:text-[#9bf3ea] aria-[current=page]:text-[#9bf3ea]">요금제</a>
            <a href="/notices" aria-current={page === 'notices' ? 'page' : undefined}
              className="whitespace-nowrap hover:text-[#9bf3ea] aria-[current=page]:text-[#9bf3ea]">공지사항</a>
            <a href="/links" aria-current={page === 'links' ? 'page' : undefined}
              className="whitespace-nowrap hover:text-[#9bf3ea] aria-[current=page]:text-[#9bf3ea]">참고 사이트</a>
            <a href={portalPaths.tenant} className="whitespace-nowrap hover:text-[#9bf3ea]">세입자 포털</a>
          </nav>
          {user && <div className="col-start-2 row-start-1 justify-self-end sm:hidden">{menuButton}</div>}
          {user ? <MarketingAccount key={user.id} user={user} /> : (
            <div className="col-start-2 row-start-1 flex items-center justify-end gap-2.5 whitespace-nowrap text-sm lg:col-start-3 lg:gap-4">
              <a href={page === 'home' ? '#landing-login' : '/#landing-login'} className="rounded-md px-1.5 py-2 font-semibold hover:text-[#9bf3ea] max-[399px]:hidden">로그인</a>
              <a href="/signup" className="inline-flex min-h-9 items-center justify-center rounded-lg bg-[#79ebde] px-3.5 font-semibold text-[#09242b] transition-colors hover:bg-[#a0f3e9] sm:px-4">회원가입</a>
              {menuButton}
            </div>
          )}
        </div>
        {menuOpen && (
          <nav id="marketing-menu" aria-label="주 메뉴" className="border-t border-white/10 px-5 pb-5 pt-3 sm:hidden">
            <ul className="grid grid-cols-2 gap-2">
              {mainLinks.map((link) => (
                <li key={link.href}>
                  <a href={link.href} onClick={() => setMenuOpen(false)} aria-current={link.page === page ? 'page' : undefined}
                    className="flex min-h-12 items-center rounded-xl bg-white/[0.07] px-4 text-[15px] font-semibold text-slate-100 ring-1 ring-white/10 active:bg-white/15 aria-[current=page]:bg-[#79ebde]/15 aria-[current=page]:text-[#9bf3ea]">
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
            {!user && (
              <a href={page === 'home' ? '#landing-login' : '/#landing-login'} onClick={() => setMenuOpen(false)}
                className="mt-2 flex min-h-12 items-center justify-center rounded-xl border border-white/25 text-[15px] font-semibold text-white active:bg-white/10">로그인</a>
            )}
          </nav>
        )}
      </header>
      {children}
      <footer className="border-t border-slate-200 bg-slate-50 text-sm text-slate-600">
        <div className={`${container} pb-6 pt-8 sm:pt-10`}>
          <div className="grid gap-6 lg:grid-cols-[1fr_1.8fr] lg:gap-10">
            <div>
              <a href="/" className="text-xl font-extrabold tracking-tight text-[#10233a]">하우스매니저</a>
              <p className="mt-2 max-w-sm break-keep leading-relaxed">건물, 호실, 계약, 수납, 지출을 한 곳에서 관리하는 임대관리 웹앱입니다.</p>
              <nav aria-label="포털" className="mt-4 flex flex-wrap gap-x-4 gap-y-2 font-medium">
                <a href={portalPaths.tenant} className="hover:underline">세입자 포털</a>
              </nav>
            </div>
            <dl className="grid content-start gap-x-6 gap-y-2.5 sm:grid-cols-2" aria-label="사업자 정보">
              {companyDetails.map(({ label, value, href }) => (
                <div key={label} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <dt className="font-semibold text-slate-900">{label}</dt>
                  <dd>{href ? <a href={href} className="break-all hover:underline">{value}</a> : value}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-slate-200 pt-5">
            <nav aria-label="개인정보 및 약관" className="flex flex-wrap gap-x-4 gap-y-2 font-semibold text-[#10233a]">
              <a href="/privacy" aria-current={page === 'privacy' ? 'page' : undefined} className="hover:underline aria-[current=page]:underline">개인정보처리방침</a>
              <a href="/terms" aria-current={page === 'terms' ? 'page' : undefined} className="hover:underline aria-[current=page]:underline">이용약관</a>
            </nav>
            <p className="text-xs">© 2026 edgacst. All rights reserved.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}

function MarketingAccount({ user }: { user: User }) {
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const metadata = user.user_metadata;
  const emailId = user.app_metadata.managed_tenant === true ? undefined : user.email?.split('@')[0];
  const displayName = [metadata.full_name, metadata.display_name, metadata.name, metadata.company_name, emailId]
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0)?.trim() ?? '회원';

  async function signOut() {
    setSigningOut(true);
    setSignOutError(false);
    try {
      const { error } = await signOutWithDevicePush();
      if (error) throw error;
    } catch {
      setSignOutError(true);
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="col-span-2 row-start-3 min-w-0 border-t border-white/10 py-2 sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:border-none xl:col-start-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 sm:justify-end xl:flex-nowrap">
        <p title={`${displayName}님 로그인 되었습니다`}
          className="flex min-w-0 max-w-full items-baseline text-xs font-semibold leading-5 text-slate-100 sm:max-w-[16rem] xl:max-w-[13rem]">
          <span className="min-w-0 truncate">{displayName}</span><span className="shrink-0 whitespace-nowrap">님 로그인 되었습니다</span>
        </p>
        <div className="flex max-w-full shrink-0 items-center gap-2 whitespace-nowrap text-xs font-bold sm:text-sm">
          <a href={portalPaths.landlord} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#79ebde] px-3 text-[#09242b] hover:bg-[#a0f3e9]">
            대시보드가기 <ArrowRight size={15} aria-hidden="true" />
          </a>
          <button type="button" onClick={() => void signOut()} disabled={signingOut}
            className="min-h-9 rounded-lg border border-white/30 px-3 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 disabled:opacity-60">
            {signingOut ? '로그아웃 중…' : '로그아웃'}
          </button>
        </div>
      </div>
      {signOutError && <p role="alert" className="mt-1 text-xs text-red-200 sm:text-right">로그아웃하지 못했습니다. 다시 시도해 주세요.</p>}
    </div>
  );
}
