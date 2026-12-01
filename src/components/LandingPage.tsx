import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowRight, Building2, DoorClosed, DoorOpen, KeyRound, Plus, UsersRound } from 'lucide-react';
import { AuthForm } from '@/components/AuthScreen';
import { LandingWorkflow } from '@/components/LandingWorkflow';
import { formatKRW } from '@/lib/format';
import { publicFeatures } from '@/lib/publicFeatures';
import { formatPlanCapacity, subscriptionPlans } from '@/lib/subscriptionPlans';
import './landingMotion.css';

const container = 'mx-auto w-full max-w-[78rem] px-5 sm:px-8';
const featuredTools = publicFeatures.slice(0, 6);

const steps = [
  { title: '계정 만들기', description: '개인회원 또는 사업자 회원으로 가입하면 스타터 요금제를 1개월 무료로 체험합니다.' },
  { title: '건물과 호실 등록', description: '주소와 호실 정보를 입력하고 건물별로 정리합니다.' },
  { title: '계약 등록', description: '임차인과 계약을 연결하고 월세와 관리비 납부 현황을 확인합니다.' },
  { title: '고지·안내 자동화', description: '관리비 고지서를 발행하고 미납 자동 안내를 켜면 세입자 안내가 자동으로 나갑니다.' },
];

const previewMetrics = [
  { title: '관리 건물', value: 3, unit: '동', icon: Building2 },
  { title: '임대 중', value: 24, unit: '실', icon: DoorOpen },
  { title: '공실', value: 3, unit: '실', icon: DoorClosed },
];

const previewCollection = { received: 8_400_000, expected: 9_600_000 };
const collectionRate = previewCollection.received / previewCollection.expected;
const reducedMotion = '(prefers-reduced-motion: reduce)';

function PreviewValue({ current, final }: { current: string; final: string }) {
  return (
    <span className="relative inline-block whitespace-nowrap text-right tabular-nums">
      <span className="sr-only">{final}</span>
      <span className="invisible" aria-hidden="true">{final}</span>
      <span className="absolute inset-0" aria-hidden="true">{current}</span>
    </span>
  );
}

function DashboardPreview() {
  const [progress, setProgress] = useState(() => window.matchMedia(reducedMotion).matches ? 1 : 0);

  useEffect(() => {
    const motion = window.matchMedia(reducedMotion);
    if (motion.matches) return;

    let startTime: number | undefined;
    let frameId: number;
    function animate(now: number) {
      startTime ??= now;
      const elapsed = motion.matches ? 1 : Math.min((now - startTime) / 1200, 1);
      setProgress(1 - (1 - elapsed) ** 3);
      if (elapsed < 1) frameId = window.requestAnimationFrame(animate);
    }

    frameId = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(frameId);
  }, []);

  const rate = (progress: number) => `${(100 * collectionRate * progress).toFixed(1)}%`;
  return (
    <div className="relative min-w-0 rounded-[1.7rem] border border-white/25 bg-white/10 p-2 shadow-[0_28px_80px_rgba(0,0,0,0.38)] backdrop-blur sm:p-3">
      <figure aria-labelledby="dashboard-preview-title" className="rounded-[1.25rem] border border-white/75 bg-[#f8fafc] text-[#10233a]">
        <figcaption id="dashboard-preview-title" className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3.5 sm:px-5">
          <span className="flex items-center gap-2 text-sm font-extrabold sm:text-base">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#e5f3ef] text-[#14685f]">
              <Building2 size={18} aria-hidden="true" />
            </span>
            운영 대시보드
          </span>
          <span className="text-xs font-medium text-slate-500">예시 데이터</span>
        </figcaption>
        <div className="space-y-3.5 p-3 sm:space-y-4 sm:p-5">
          <dl className="grid grid-cols-3 gap-2 sm:gap-3">
            {previewMetrics.map(({ title, value, unit, icon: Icon }) => (
              <div key={title} className="min-w-0 rounded-xl border border-slate-200 bg-white px-2.5 py-3 sm:px-3.5">
                <Icon size={16} aria-hidden="true" className="mb-1.5 text-[#18756d]" />
                <dt className="break-keep text-xs font-medium text-slate-600">{title}</dt>
                <dd className="mt-1 text-lg font-extrabold tracking-tight sm:text-2xl">
                  <PreviewValue current={`${Math.round(value * progress)}${unit}`} final={`${value}${unit}`} />
                </dd>
              </div>
            ))}
          </dl>
          <div className="rounded-xl bg-[#10253a] px-3.5 py-3 text-white sm:px-4 sm:py-3.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
              <p className="text-xs font-medium text-slate-200 sm:text-sm">이번 달 월세 수납</p>
              <p className="text-lg font-extrabold sm:text-[1.35rem]">
                <PreviewValue current={formatKRW(Math.round(previewCollection.received * progress))} final={formatKRW(previewCollection.received)} />
              </p>
            </div>
            <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/20" aria-hidden="true">
              <div className="h-full origin-left rounded-full bg-[#91e7d3]" style={{ transform: `scaleX(${collectionRate * progress})` }} />
            </div>
            <div className="mt-2 flex flex-wrap justify-between gap-x-2 text-xs">
              <span className="text-slate-200">
                예정액 <PreviewValue current={formatKRW(Math.round(previewCollection.expected * progress))} final={formatKRW(previewCollection.expected)} />
              </span>
              <span className="font-bold text-[#a9f0df]">수납률 <PreviewValue current={rate(progress)} final={rate(1)} /></span>
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 sm:px-4">
            <p className="border-b border-slate-100 pb-2 text-xs font-bold text-slate-700 sm:text-sm">최근 수납</p>
            <ul className="divide-y divide-slate-100 text-xs sm:text-sm">
              <li className="flex items-center justify-between gap-2 py-2">
                <span className="break-keep font-medium">가온빌딩 301호</span>
                <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">완납</span>
              </li>
              <li className="flex items-center justify-between gap-2 pt-2">
                <span className="break-keep font-medium">누리타워 802호</span>
                <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900">일부 납부</span>
              </li>
            </ul>
          </div>
        </div>
      </figure>
    </div>
  );
}

const audiences = [
  {
    title: '직접 운영하는 건물주',
    icon: KeyRound,
    description: '공실과 계약 만료일을 살펴보고, 월세 입금과 수리 지출을 한 달 장부에 모아보세요.',
    link: '/features#buildings',
    action: '건물 관리 살펴보기',
  },
  {
    title: '임대관리 업체와 운영팀',
    icon: UsersRound,
    description: '직원 이메일을 팀원으로 등록해 역할과 담당 건물을 정하고, 여러 건물의 수납·수리·정산 현황을 함께 관리하세요.',
    link: '/features#staff-notifications',
    action: '팀원 권한 살펴보기',
  },
];

const frequentlyAsked = [
  { question: '세입자도 회원가입을 해야 하나요?', answer: '임대인이 계약 상세에서 세입자 계정을 발급하고 직접 전달할 수 있습니다. 세입자는 그 계정으로 납부 내역을 보고 수리를 요청합니다.' },
  { question: '스타터와 프로는 무엇이 다른가요?', answer: '두 요금제는 같은 기능을 제공합니다. 관리할 건물·호실 수와 팀원(부계정) 수가 다르니(스타터 10동·100호실·팀원 5명, 프로 20동·400호실·팀원 10명) 규모에 맞춰 선택하세요.' },
  { question: '무료 체험이 끝나면 어떻게 되나요?', answer: '가입하면 스타터 요금제를 1개월 무료로 쓰며, 결제 정보가 필요 없고 자동으로 결제되지 않습니다. 체험이 끝나면 등록한 자료 조회와 수납 기록은 계속할 수 있지만 건물·호실·팀원을 새로 추가할 수 없습니다. 계속 쓰려면 구독을 신청해 주세요.' },
  { question: '구독과 결제는 어떻게 하나요?', answer: '요금 안내에서 이 플랜 구독하기를 누르고 연락처를 남기면 담당자가 결제 방법(계좌이체, 세금계산서)을 안내드립니다. 결제가 확인되면 바로 요금제가 적용됩니다. 결제 후 10일 이내에는 전액 환불됩니다.' },
  { question: '세입자에게 가는 안내는 누구 이름으로 나가나요?', answer: '관리비 고지서와 미납 안내는 가입할 때 입력한 회사 이름으로 발송되고, 세입자가 답장하면 회사 이메일로 받습니다. 하우스매니저 이름은 표시되지 않습니다.' },
  { question: '계약서와 수납 자료를 내 PC에 보관할 수 있나요?', answer: '운영 도구에서 내 임대 자료와 계약서 원본을 ZIP으로 저장하고, 필요할 때 백업에서 누락된 기록을 복원할 수 있습니다.' },
];

export function LandingPage({ signedIn }: { signedIn: boolean }) {
  const pageRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const page = pageRef.current;
    if (!page || !('IntersectionObserver' in window) || window.matchMedia(reducedMotion).matches) return;
    const items = Array.from(page.querySelectorAll<HTMLElement>('[data-reveal]'));
    const footer = page.parentElement?.querySelector('footer');
    if (footer) items.push(footer);

    const observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        if (target instanceof HTMLElement) target.dataset.revealState = 'visible';
        observer.unobserve(target);
      }
    }, { rootMargin: '0px 0px -3% 0px' });

    for (const item of items) {
      if (item.getBoundingClientRect().top < window.innerHeight * 0.97) continue;
      item.dataset.revealState = 'pending';
      observer.observe(item);
    }
    return () => {
      observer.disconnect();
      for (const item of items) delete item.dataset.revealState;
    };
  }, []);

  return (
    <main ref={pageRef} id="content" tabIndex={-1} className="landing-page">
      <section aria-labelledby="landing-title" className="landing-hero relative isolate overflow-hidden text-white">
        <img src="/landing-hero-v2.webp" alt="" fetchPriority="high"
          className="landing-hero-photo pointer-events-none absolute inset-0 -z-20 h-full w-full object-cover object-[72%_58%] md:object-[right_60%]" />
        <div aria-hidden="true" className="landing-hero-shade pointer-events-none absolute inset-0 -z-10" />
        <div className={`${container} grid min-w-0 items-center gap-10 pb-14 pt-14 sm:gap-12 sm:py-20 md:grid-cols-[minmax(0,.93fr)_minmax(0,1fr)] md:gap-9 lg:min-h-[39rem] lg:gap-16 lg:py-24`}>
          <div className="min-w-0">
            <p data-intro className="mb-5 flex items-center gap-2.5 text-sm font-semibold text-[#b1ebd9] sm:mb-6">
              <span aria-hidden="true" className="h-px w-6 shrink-0 bg-[#7cdbc2]" />
              임대인과 건물 관리업체를 위한 SaaS
            </p>
            <h1 id="landing-title" data-intro className="break-keep text-[clamp(2.5rem,5.5vw,5rem)] font-extrabold leading-[1.06] tracking-tighter [--intro-delay:80ms]">
              건물·임대관리,<br /><span className="text-[#a5ecd7]">매일 한눈에.</span>
            </h1>
            <p data-intro className="mt-5 max-w-[28rem] break-keep text-base leading-relaxed text-slate-100 [--intro-delay:145ms] sm:mt-6 sm:text-lg">
              공실과 계약, 월세 수납, 수리 요청부터 월말 정산까지. 건물별 운영을 하우스매니저 한 화면에서 관리하세요.
            </p>
            <div data-intro className="mt-8 flex flex-wrap gap-3 [--intro-delay:210ms]">
              {!signedIn && <a href="/signup" className="landing-action inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#a5ecd7] px-5 text-sm font-extrabold text-[#09242b] transition-colors hover:bg-[#c9f7e9] sm:text-base">
                1개월 무료로 시작하기 <ArrowRight size={17} aria-hidden="true" />
              </a>}
              <a href="#workflow" className="landing-action inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-white/40 bg-[#071921]/35 px-5 text-sm font-bold text-white transition-colors hover:bg-white/15 sm:text-base">
                업무 화면 살펴보기 <ArrowRight size={17} aria-hidden="true" />
              </a>
            </div>
          </div>
          <div data-intro className="min-w-0 [--intro-delay:140ms]">
            <DashboardPreview />
          </div>
        </div>
      </section>

      <LandingWorkflow />

      <section id="features" aria-labelledby="features-heading" className="scroll-mt-6 bg-[#fbfcfa]">
        <div className={`${container} py-16 sm:py-24`}>
          <div data-reveal className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
            <div>
              <h2 id="features-heading" className="landing-section-title">운영에 필요한 기능</h2>
              <p className="mt-4 max-w-[37rem] break-keep leading-relaxed text-slate-600">계약서와 수납 기록, 수리 요청을 건물과 호실별로 확인하세요.</p>
            </div>
            <a href="/features" className="landing-inline-link inline-flex min-h-10 items-center gap-2 font-extrabold text-[#14685f] hover:underline">
              전체 기능 보기 <ArrowRight size={17} aria-hidden="true" />
            </a>
          </div>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {featuredTools.map(({ id, tone, icon: Icon, title, summary }, index) => (
              <li key={id} data-reveal style={{ '--reveal-delay': `${(index % 3) * 55}ms` } as CSSProperties}>
                <a href={`/features#${id}`} data-tone={tone} className="landing-feature-card tinted-card group block h-full rounded-2xl p-5 sm:p-6">
                  <div className="flex items-center justify-between">
                    <span className="tint-icon grid size-11 shrink-0 place-items-center rounded-xl">
                      <Icon size={21} aria-hidden="true" />
                    </span>
                    <ArrowRight size={17} aria-hidden="true" className="tint-accent motion-safe:transition-transform motion-safe:group-hover:translate-x-1" />
                  </div>
                  <h3 className="mt-4 break-keep text-lg font-extrabold tracking-tight">{title}</h3>
                  <p className="mt-2 break-keep text-sm leading-relaxed text-slate-600">{summary}</p>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="audience-heading" className="bg-[#0e282e] text-white">
        <div className={`${container} grid gap-8 py-14 sm:py-20 lg:grid-cols-[.85fr_1.5fr] lg:items-start lg:gap-12`}>
          <div data-reveal>
            <h2 id="audience-heading" className="landing-section-title">누가 사용하나요?</h2>
            <p className="mt-4 max-w-sm break-keep leading-relaxed text-[#c2dad5]">한 채를 직접 관리하는 임대인부터 여러 건물을 운영하는 팀까지 사용할 수 있습니다.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
            {audiences.map(({ title, icon: Icon, description, link, action }) => (
              <article data-reveal key={title} className="rounded-2xl border border-white/15 bg-white/5 p-5 sm:p-6">
                <Icon size={24} className="text-[#a5ecd7]" aria-hidden="true" />
                <h3 className="mt-4 break-keep text-xl font-extrabold">{title}</h3>
                <p className="mt-2 break-keep text-sm leading-relaxed text-[#d2e3de]">{description}</p>
                <a href={link} className="landing-inline-link mt-4 inline-flex min-h-10 items-center gap-2 text-sm font-bold text-[#a5ecd7]">
                  {action} <ArrowRight size={16} aria-hidden="true" />
                </a>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section id="pricing" aria-labelledby="pricing-heading" className="scroll-mt-6 bg-[#f5f5f0]">
        <div className={`${container} py-16 sm:py-24`}>
          <div data-reveal className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
            <div>
              <h2 id="pricing-heading" className="landing-section-title">임대 규모에 맞는 요금제</h2>
              <p className="mt-4 break-keep leading-relaxed text-slate-600">관리할 건물과 호실 수에 맞춰 플랜을 선택하세요.</p>
            </div>
            <a href="/pricing#plan-comparison" className="landing-inline-link inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#bbd9d3] bg-white px-4 text-sm font-extrabold text-[#14685f] hover:bg-[#edf6f3]">
              요금제 기능 비교 <ArrowRight size={17} aria-hidden="true" />
            </a>
          </div>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {subscriptionPlans.map((plan, index) => (
              <li key={plan.id} data-reveal style={{ '--reveal-delay': `${index * 55}ms` } as CSSProperties}>
                <a href={`/pricing#plan-${plan.id}`} data-tone={plan.tone} className="landing-plan-card tinted-card group block h-full rounded-2xl p-5 sm:p-6">
                  <div className="flex items-center justify-between gap-2">
                    <span className="tint-icon grid size-9 shrink-0 place-items-center rounded-lg">
                      <plan.icon size={19} aria-hidden="true" />
                    </span>
                    <ArrowRight size={17} aria-hidden="true" className="tint-accent motion-safe:transition-transform motion-safe:group-hover:translate-x-1" />
                  </div>
                  <h3 className="mt-4 text-lg font-extrabold tracking-tight">{plan.name}</h3>
                  <p className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-2xl font-extrabold tracking-tight">{plan.price}</span>
                    {'priceDetail' in plan && <span className="text-xs font-medium text-slate-600">{plan.priceDetail}</span>}
                  </p>
                  <p className="tint-accent mt-2 break-keep text-sm font-semibold">
                    {formatPlanCapacity(plan.capacity)}
                    {'trial' in plan && <span className="text-blue-600"> · {plan.trial}</span>}
                  </p>
                  <p className="tint-divider mt-4 break-keep border-t pt-3 text-sm leading-5 text-slate-700">
                    {'priceDetail' in plan ? plan.includes : plan.benefits[0]}
                  </p>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="faq-heading" className={`${container} grid gap-7 py-16 sm:py-24 lg:grid-cols-[.8fr_1.45fr] lg:gap-14`}>
        <div data-reveal>
          <h2 id="faq-heading" className="landing-section-title">자주 묻는 질문</h2>
        </div>
        <div className="space-y-3">
          {frequentlyAsked.map(({ question, answer }) => (
            <details data-reveal key={question} className="landing-faq rounded-xl border border-[#dce4df] bg-white">
              <summary className="flex cursor-pointer items-center justify-between gap-3 rounded-xl px-4 py-4 font-extrabold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#26907c] sm:px-5">
                <span className="break-keep">{question}</span><Plus size={19} className="shrink-0 text-[#207b6b]" aria-hidden="true" />
              </summary>
              <p className="break-keep border-t border-[#e6ece8] px-4 py-4 text-sm leading-relaxed text-slate-600 sm:px-5">{answer}</p>
            </details>
          ))}
        </div>
      </section>

      <section id="getting-started" aria-labelledby="start-heading" className="scroll-mt-6 bg-[#102938] text-white">
        <div data-reveal className={`${container} grid items-center gap-9 py-16 sm:py-20 ${signedIn ? '' : 'md:grid-cols-[minmax(0,1.1fr)_minmax(0,.9fr)] lg:gap-20'}`}>
          <div>
            <h2 id="start-heading" className="landing-section-title">건물 한 동부터 시작하세요.</h2>
            <ol className="mt-6 max-w-2xl divide-y divide-white/15">
              {steps.map(({ title, description }, index) => (
                <li key={title} className="flex gap-3.5 py-3.5 first:pt-0">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/10 text-sm font-bold text-[#a5ecd7]" aria-hidden="true">{index + 1}</span>
                  <div>
                    <h3 className="font-bold">{title}</h3>
                    <p className="mt-1 break-keep text-sm leading-relaxed text-slate-200">{description}</p>
                  </div>
                </li>
              ))}
            </ol>
            <a href="/features#usage" className="landing-inline-link mt-4 inline-flex min-h-10 items-center gap-2 text-sm font-bold text-[#a5ecd7] hover:underline">
              사용 순서 자세히 보기 <ArrowRight size={16} aria-hidden="true" />
            </a>
          </div>
          {!signedIn && (
            <section id="landing-login" aria-labelledby="landing-login-title" tabIndex={-1}
              className="w-full min-w-0 max-w-md scroll-mt-5 justify-self-start rounded-2xl border border-white/80 bg-white p-5 text-[#10233a] shadow-2xl sm:p-6 md:justify-self-end">
              <h2 id="landing-login-title" className="mb-4 text-xl font-extrabold tracking-tight">하우스매니저 로그인</h2>
              <AuthForm role="landlord" showModeSwitch={false} onAuthenticated={() => {
                const { pathname, search } = window.location;
                window.history.replaceState(window.history.state, '', `${pathname}${search}`);
                window.scrollTo(0, 0);
              }} />
            </section>
          )}
        </div>
      </section>
    </main>
  );
}
