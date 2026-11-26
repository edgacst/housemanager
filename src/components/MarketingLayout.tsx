import { useEffect, type ReactNode } from 'react';
import { Building2 } from 'lucide-react';
import { portalPaths } from '@/lib/portalEntry';

const container = 'mx-auto w-full max-w-[78rem] px-5 sm:px-8';

export function MarketingLayout({ page, signedIn, children }: { page: 'home' | 'features'; signedIn: boolean; children: ReactNode }) {
  useEffect(() => {
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, []);

  return (
    <div className="relative bg-white text-[#10233a] [&_a:focus-visible]:outline [&_a:focus-visible]:outline-2 [&_a:focus-visible]:outline-offset-4">
      <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-20 focus:rounded-md focus:bg-white focus:px-4 focus:py-2">본문으로 이동</a>
      <header className="absolute inset-x-0 top-0 z-10 border-b border-white/15 text-white">
        <div className={`${container} grid grid-cols-[1fr_auto] items-center gap-x-3 md:grid-cols-[1fr_auto_1fr] md:gap-x-7`}>
          <a href="/" className="flex min-h-[4.25rem] w-fit items-center gap-2.5 whitespace-nowrap text-lg font-extrabold tracking-tight sm:text-xl md:min-h-[5rem]">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#79ebde]/15 text-[#9bf3ea]">
              <Building2 size={21} aria-hidden="true" />
            </span>
            하우스매니저
          </a>
          <nav aria-label="주 메뉴" className="col-span-2 row-start-2 flex min-h-11 items-center gap-5 border-t border-white/10 text-sm font-semibold text-slate-200 sm:gap-8 md:col-span-1 md:col-start-2 md:row-start-1 md:border-none">
            <a href="/features" aria-current={page === 'features' ? 'page' : undefined}
              className="whitespace-nowrap hover:text-[#9bf3ea] aria-[current=page]:text-[#9bf3ea]">기능 소개</a>
            <a href={page === 'features' ? '#usage' : '/features#usage'} className="whitespace-nowrap hover:text-[#9bf3ea]">사용 순서</a>
            <a href={portalPaths.tenant} className="whitespace-nowrap hover:text-[#9bf3ea]">세입자 포털</a>
          </nav>
          {!signedIn && (
            <div className="col-start-2 row-start-1 flex items-center justify-end gap-2.5 whitespace-nowrap text-sm md:col-start-3 md:gap-4">
              <a href={page === 'home' ? '#landing-login' : '/#landing-login'} className="rounded-md px-1.5 py-2 font-semibold hover:text-[#9bf3ea]">로그인</a>
              <a href="/signup" className="inline-flex min-h-9 items-center justify-center rounded-lg bg-[#79ebde] px-3.5 font-semibold text-[#09242b] transition-colors hover:bg-[#a0f3e9] sm:px-4">회원가입</a>
            </div>
          )}
        </div>
      </header>
      {children}
      <footer className={`${container} flex flex-wrap items-center justify-between gap-x-5 gap-y-3 py-6 text-sm`}>
        <a href="/" className="font-bold">하우스매니저</a>
        <nav aria-label="포털" className="flex gap-5 text-slate-600">
          <a href={portalPaths.tenant} className="hover:underline">세입자 포털</a>
          <a href={portalPaths.staff} className="hover:underline">직원 포털</a>
        </nav>
      </footer>
    </div>
  );
}
