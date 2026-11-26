import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import { AuthForm } from '@/components/AuthScreen';
import { MarketingLayout } from '@/components/MarketingLayout';
import { Button } from '@/components/forms';
import { signOutWithDevicePush } from '@/lib/devicePush';
import { portalPaths } from '@/lib/portalEntry';
import { publicFeatures } from '@/lib/publicFeatures';

const featuredTools = publicFeatures.slice(0, 4);

const steps = [
  { title: '계정 만들기', description: '개인회원 또는 사업자 회원으로 가입합니다.' },
  { title: '건물과 호실 등록', description: '관리할 건물과 호실 정보를 입력합니다.' },
  { title: '계약 등록', description: '임차인과 계약 정보를 등록하고 월세 납부 현황을 확인합니다.' },
];

const container = 'mx-auto w-full max-w-[78rem] px-5 sm:px-8';
const primaryLink = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-[#79ebde] px-5 font-semibold text-[#09242b] transition-colors hover:bg-[#a0f3e9]';
const outlineLink = 'inline-flex min-h-12 items-center justify-center rounded-lg border border-white/35 px-5 font-semibold text-white transition-colors hover:bg-white/15';

export function LandingPage({ user }: { user: User | null }) {
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const signedIn = user !== null;
  const metadata = user?.user_metadata;
  const emailId = user?.app_metadata.managed_tenant === true ? undefined : user?.email?.split('@')[0];
  const displayName = [metadata?.full_name, metadata?.display_name, metadata?.name, metadata?.company_name, emailId]
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0)?.trim() ?? '회원';

  async function signOut() {
    setSigningOut(true);
    setSignOutError('');
    try {
      const { error } = await signOutWithDevicePush();
      if (error) throw error;
    } catch {
      setSignOutError('로그아웃하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <MarketingLayout page="home" signedIn={signedIn}>
      <main id="content" tabIndex={-1}>
        <div className="relative isolate overflow-hidden bg-[#07182d] pt-28 text-white md:pt-20">
          <img src="/landing-hero.webp" alt="" fetchPriority="high"
            className="pointer-events-none absolute inset-y-0 right-0 -z-20 h-full w-full object-cover object-[67%_65%] md:w-[78%] md:object-[right_70%]" />
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(90deg,#07182d_0%,rgba(7,24,45,0.92)_26%,rgba(7,24,45,0.57)_61%,rgba(7,24,45,0.12)_100%)]" />
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-b from-[#07182d]/55 to-transparent md:from-[#07182d]/25" />

          <div className={`${container} grid items-center gap-7 pb-12 pt-9 md:min-h-[30rem] md:grid-cols-[minmax(0,1fr)_19rem] md:gap-8 md:py-14 lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-12 xl:gap-16`}>
            <div className="min-w-0">
              <h1 className="break-keep text-[clamp(2.55rem,5.05vw,4.5rem)] font-extrabold leading-[1.12] tracking-tighter">
                임대관리의 모든 흐름을<br className="hidden sm:block" /> <span className="text-[#8cf1e6]">한곳에서.</span>
              </h1>
              <p className="mt-5 max-w-md break-keep text-base leading-relaxed text-slate-100 sm:mt-6 sm:text-lg">
                건물과 계약을 등록하고, 월세 수납부터 월별 정산까지 한 화면에서 관리하세요.
              </p>
              <div className="mt-8 flex flex-wrap gap-3 sm:mt-9">
                {!signedIn && <a href="/signup" className={primaryLink}>임대관리 시작하기 <ArrowRight size={18} aria-hidden="true" /></a>}
                <a href="/features" className={outlineLink}>기능 살펴보기</a>
              </div>
            </div>

            <section id="landing-login" aria-labelledby="landing-login-title" tabIndex={-1}
              className="w-full scroll-mt-5 rounded-2xl border border-slate-200 bg-white p-5 text-[#10233a] shadow-2xl sm:p-6">
              <h2 id="landing-login-title" className="mb-4 break-words text-xl font-extrabold tracking-tight">
                {signedIn ? `${displayName}님 로그인 되었습니다` : '하우스매니저 로그인'}
              </h2>
              {signedIn ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap gap-2">
                    <a href={portalPaths.landlord} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700">내 화면 열기 <ArrowRight size={16} aria-hidden="true" /></a>
                    <Button type="button" variant="ghost" onClick={() => void signOut()} disabled={signingOut}>로그아웃</Button>
                  </div>
                  {signOutError && <p role="alert" className="text-sm text-red-700">{signOutError}</p>}
                </div>
              ) : (
                <AuthForm role="landlord" showModeSwitch={false} onAuthenticated={() => window.location.assign(portalPaths.landlord)} />
              )}
            </section>
          </div>
        </div>

        <section id="features" aria-labelledby="features-heading" className={`${container} scroll-mt-6 py-14 sm:py-16 md:py-[4.5rem]`}>
          <h2 id="features-heading" className="text-center text-3xl font-extrabold tracking-tight sm:text-4xl">임대 운영에 필요한 기능</h2>
          <ul className="mt-8 grid gap-4 sm:mt-10 sm:grid-cols-2 lg:grid-cols-4">
            {featuredTools.map(({ id, icon: Icon, title, summary }) => (
              <li key={id}>
                <a href={`/features#${id}`} className="group block h-full rounded-2xl border border-[#dce6eb] bg-[#f8fbfc] p-5 transition-colors hover:border-[#4a8f8a] hover:bg-[#f0f9f8] sm:p-6">
                  <div className="mb-4 flex items-center justify-between">
                    <span className="grid size-11 place-items-center rounded-xl bg-[#e0f5f2] text-[#14655f]">
                      <Icon size={22} aria-hidden="true" />
                    </span>
                    <ArrowRight size={18} aria-hidden="true" className="text-[#14655f] transition-transform group-hover:translate-x-0.5" />
                  </div>
                  <h3 className="text-lg font-bold tracking-tight">{title}</h3>
                  <p className="mt-2 break-keep text-sm leading-relaxed text-slate-600 sm:text-[0.95rem]">{summary}</p>
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section id="getting-started" aria-labelledby="start-heading" className="scroll-mt-6 border-y border-[#dce6eb] bg-[#eef6f7]">
          <div className={`${container} grid gap-8 py-12 md:grid-cols-[1fr_1.2fr] md:gap-14 md:py-16`}>
            <div>
              <h2 id="start-heading" className="text-3xl font-extrabold tracking-tight sm:text-4xl">시작하는 방법</h2>
              <a href="/features#usage" className="mt-6 inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-[#10344a] px-5 font-semibold text-white transition-colors hover:bg-[#18536b]">
                사용 순서 보기 <ArrowRight size={18} aria-hidden="true" />
              </a>
            </div>
            <ol className="divide-y divide-[#cbdce2] [&>li:first-child]:pt-0 [&>li:last-child]:pb-0">
              {steps.map(({ title, description }, index) => (
                <li key={title} className="flex gap-4 py-4">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white text-sm font-bold text-[#14655f]">{index + 1}</span>
                  <div>
                    <h3 className="font-bold">{title}</h3>
                    <p className="mt-1 break-keep text-sm leading-relaxed text-slate-600">{description}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>

    </MarketingLayout>
  );
}
