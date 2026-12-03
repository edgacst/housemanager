import { useRef, useState } from 'react';
import { ArrowDown, ArrowRight, Check } from 'lucide-react';
import { PlanComparison } from '@/components/PlanComparison';
import { PlanInquiryDialog } from '@/components/PlanInquiryDialog';
import { SubscribeDialog } from '@/components/SubscribeDialog';
import { formatPlanCapacity, subscriptionPlans, type PaidSubscriptionPlan } from '@/lib/subscriptionPlans';

const container = 'mx-auto w-full max-w-[78rem] px-5 sm:px-8';
const planAction = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-sm font-bold transition-colors';

export function PricingPage({ signedIn }: { signedIn: boolean }) {
  const [inquiryPlan, setInquiryPlan] = useState<PaidSubscriptionPlan | null>(null);
  const [subscribePlan, setSubscribePlan] = useState<PaidSubscriptionPlan | null>(null);
  const inquiryButton = useRef<HTMLButtonElement | null>(null);

  function closeInquiry() {
    setInquiryPlan(null);
    inquiryButton.current?.focus();
  }

  function closeSubscribe() {
    setSubscribePlan(null);
    inquiryButton.current?.focus();
  }

  return (
    <main id="content" tabIndex={-1}>
      <div className="bg-gradient-to-br from-[#07182d] via-[#0e2b44] to-[#15546a] text-white">
        <div className={`${container} py-11 sm:py-14`}>
          <h1 className="break-keep text-4xl font-extrabold tracking-tight sm:text-5xl">하우스매니저 요금제</h1>
          <p className="mt-4 max-w-xl break-keep text-base leading-relaxed text-slate-100 sm:text-lg">
            무료로 건물·계약 관리를 시작하고, 필요한 업무 기능에 맞춰 플랜을 비교하세요.
          </p>
          <a href="#plan-comparison" className="mt-5 inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/30 bg-white/5 px-3.5 text-sm font-bold text-white hover:bg-white/15">
            기능 비교 보기 <ArrowDown size={16} aria-hidden="true" />
          </a>
        </div>
      </div>

      <section aria-label="구독 요금제 비교" className={`${container} py-10 sm:py-12 lg:py-14`}>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {subscriptionPlans.map((plan) => {
            const { id, name, tone, icon: Icon, audience, capacity, price, benefits } = plan;
            return (
              <article key={id} id={`plan-${id}`} aria-labelledby={`plan-${id}-title`} data-tone={tone}
                className="tinted-card flex scroll-mt-5 flex-col rounded-2xl p-5 target:ring-2 target:ring-[#188577] target:ring-offset-2 sm:p-6 lg:p-5 xl:p-6">
                <span className="tint-icon mb-4 grid size-11 place-items-center rounded-xl">
                  <Icon size={22} aria-hidden="true" />
                </span>
                <h2 id={`plan-${id}-title`} className="text-2xl font-extrabold tracking-tight">{name}</h2>
                <p className="mt-2 min-h-10 break-keep text-sm leading-5 text-slate-600">{audience}</p>
                <p className="mt-4 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-xl font-extrabold tracking-tight">{price}</span>
                  {'priceDetail' in plan && <span className="text-xs font-medium text-slate-600">{plan.priceDetail}</span>}
                </p>
                <p className="tint-accent mt-1 text-sm font-bold">
                  {formatPlanCapacity(capacity)}
                  {'trial' in plan && <span className="text-blue-600"> · {plan.trial}</span>}
                </p>
                <ul className="tint-divider mb-6 mt-5 flex-1 space-y-3 border-t pt-5 text-sm leading-5 text-slate-700">
                  {'includes' in plan && <li className="tint-accent font-bold">{plan.includes}</li>}
                  {benefits.map((benefit) => (
                    <li key={benefit} className="flex items-start gap-2 break-keep">
                      <Check size={16} className="tint-accent mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{benefit}</span>
                    </li>
                  ))}
                </ul>
                {'trial' in plan && !signedIn && (
                  <a href="/signup" className={`${planAction} mb-2 bg-[#10344a] text-white hover:bg-[#18536b]`}>
                    3개월 무료로 시작하기 <ArrowRight size={16} aria-hidden="true" />
                  </a>
                )}
                {'contactLabel' in plan ? (
                  <button type="button" className={`${planAction} border border-[#b8d6d4] bg-white text-[#10344a] hover:bg-[#e8f5f3]`}
                    onClick={(event) => { inquiryButton.current = event.currentTarget; setInquiryPlan(plan); }}>
                    {plan.contactLabel} <ArrowRight size={16} aria-hidden="true" />
                  </button>
                ) : !signedIn && (
                  <a href="/signup" className={`${planAction} bg-[#10344a] text-white hover:bg-[#18536b]`}>
                    무료로 시작하기 <ArrowRight size={16} aria-hidden="true" />
                  </a>
                )}
                {(id === 'starter' || id === 'pro') && 'contactLabel' in plan && (signedIn ? (
                  <button type="button" className={`${planAction} mt-2 bg-[#188577] text-white hover:bg-[#126b60]`}
                    onClick={(event) => { inquiryButton.current = event.currentTarget; setSubscribePlan(plan); }}>
                    이 플랜 구독하기 <ArrowRight size={16} aria-hidden="true" />
                  </button>
                ) : (
                  <a href="/signup" className={`${planAction} mt-2 bg-[#188577] text-white hover:bg-[#126b60]`}
                    title="회원가입 후 무료 체험 중에 구독을 신청할 수 있습니다">
                    이 플랜 구독하기 <ArrowRight size={16} aria-hidden="true" />
                  </a>
                ))}
              </article>
            );
          })}
        </div>
      </section>
      <PlanComparison />
      {inquiryPlan && <PlanInquiryDialog plan={inquiryPlan} onClose={closeInquiry} />}
      {subscribePlan && <SubscribeDialog plan={subscribePlan} onClose={closeSubscribe} />}
    </main>
  );
}
