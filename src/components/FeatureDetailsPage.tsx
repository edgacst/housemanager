import { ArrowDown, ArrowRight, Check } from 'lucide-react';
import { MarketingLayout } from '@/components/MarketingLayout';
import { portalPaths } from '@/lib/portalEntry';
import { publicFeatures } from '@/lib/publicFeatures';

const container = 'mx-auto w-full max-w-[78rem] px-5 sm:px-8';

const setupSteps = [
  { title: '회원가입하고 로그인하기', detail: '개인회원 또는 사업자 회원을 선택하고 이메일, 비밀번호, 전화번호를 입력합니다. 사업자 회원은 회사명과 사업자등록번호도 입력합니다.' },
  { title: '건물과 호실 등록하기', detail: '건물 메뉴에서 건물을 등록하고 건물 상세에서 호실을 추가합니다. 예를 들어 상가 1동을 등록한 뒤 101호와 102호를 추가합니다.' },
  { title: '임차인과 계약 연결하기', detail: '대시보드의 새 계약 등록을 눌러 호실을 고르고 계약 조건을 입력합니다. 계약서가 있다면 계약 상세의 계약서 파일에 첨부합니다.' },
  { title: '매달 수납 확인하기', detail: '대시보드에서 이번 달 납부 대상을 확인하고 실입금액과 납부일을 저장합니다. 입금이 일부만 됐다면 일부납으로 기록하고 남은 금액을 확인합니다.' },
  { title: '지출을 기록하고 월말 정산하기', detail: '정산에서 해당 월과 건물을 선택하고 수리비 등의 지출을 등록합니다. 수납액, 지출 합계, 순수익을 비교해 월별 장부를 확인합니다.' },
  { title: '필요할 때 세입자 포털 연결하기', detail: '계약 상세에서 세입자 계정을 발급합니다. 전달받은 계정으로 세입자가 납부 기록을 확인하고 수리 요청을 등록할 수 있습니다.' },
];

const exampleAmounts = [
  { label: '이번 달 납부 예정', amount: '450,000원' },
  { label: '실제 수납', amount: '300,000원' },
  { label: '남은 납부액', amount: '150,000원' },
  { label: '지출을 반영한 순수익', amount: '250,000원' },
];

export function FeatureDetailsPage({ signedIn }: { signedIn: boolean }) {
  return (
    <MarketingLayout page="features" signedIn={signedIn}>
      <main id="content" tabIndex={-1}>
        <div className="bg-gradient-to-br from-[#07182d] via-[#0e2b44] to-[#15546a] pt-28 text-white md:pt-20">
          <div className={`${container} py-10 sm:py-14 lg:py-16`}>
            <h1 className="break-keep text-4xl font-extrabold tracking-tight sm:text-5xl">하우스매니저 기능 소개</h1>
            <p className="mt-4 max-w-2xl break-keep text-base leading-relaxed text-slate-100 sm:text-lg">
              건물과 계약을 등록하면 대시보드에서 공실, 미납, 만료예정 계약을 한눈에 볼 수 있습니다. 계약 등록부터 월말 정산까지 각 메뉴에서 하는 일을 확인하세요.
            </p>
            <a href="#usage" className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#79ebde] px-4 text-sm font-semibold text-[#09242b] hover:bg-[#a0f3e9]">
              사용 순서 보기 <ArrowDown size={17} aria-hidden="true" />
            </a>
          </div>
        </div>

        <nav aria-label="기능별 바로가기" className="border-b border-[#dce6eb] bg-[#f3f8f9]">
          <ul className={`${container} flex flex-wrap gap-2 py-4`}>
            {publicFeatures.map(({ id, title }) => (
              <li key={id}>
                <a href={`#${id}`} className="inline-flex min-h-10 items-center rounded-lg border border-[#dce6eb] bg-white px-3 text-sm font-semibold hover:border-[#4a8f8a] hover:text-[#14655f]">
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <section aria-labelledby="tools-title" className={`${container} py-10 sm:py-14 lg:py-16`}>
          <h2 id="tools-title" className="mb-6 text-2xl font-extrabold tracking-tight sm:mb-8 sm:text-3xl">기능별 장점과 사용 방법</h2>
          <div className="grid gap-4 md:grid-cols-2 md:gap-5">
            {publicFeatures.map(({ id, icon: Icon, title, benefit, actions }) => (
              <section key={id} id={id} aria-labelledby={`${id}-title`} className="scroll-mt-5 rounded-2xl border border-[#dce6eb] bg-[#f8fbfc] p-5 target:border-[#4a8f8a] sm:p-6">
                <div className="flex items-center gap-3">
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#e0f5f2] text-[#14655f]">
                    <Icon size={22} aria-hidden="true" />
                  </span>
                  <h3 id={`${id}-title`} className="break-keep text-xl font-bold tracking-tight">{title}</h3>
                </div>
                <p className="mt-4 break-keep text-[0.96rem] font-medium leading-relaxed text-[#244058]">{benefit}</p>
                <ul className="mt-4 space-y-3 border-t border-[#dce6eb] pt-4 text-sm leading-relaxed text-slate-700">
                  {actions.map((action) => (
                    <li key={action} className="flex items-start gap-2 break-keep">
                      <Check size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-[#14655f]" />
                      <span>{action}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </section>

        <section id="usage" aria-labelledby="usage-title" className="scroll-mt-5 border-y border-[#dce6eb] bg-[#eef6f7]">
          <div className={`${container} py-10 sm:py-14 lg:py-16`}>
            <h2 id="usage-title" className="text-2xl font-extrabold tracking-tight sm:text-3xl">처음 사용하는 순서</h2>
            <div className="mt-6 grid items-start gap-6 lg:grid-cols-[1.35fr_1fr] lg:gap-10">
              <ol className="divide-y divide-[#cbdee2] rounded-2xl border border-[#dce6eb] bg-white px-4 sm:px-6">
                {setupSteps.map(({ title, detail }, index) => (
                  <li key={title} className="flex gap-3 py-4 sm:gap-4 sm:py-5">
                    <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-[#e0f5f2] text-sm font-bold text-[#14655f]">{index + 1}</span>
                    <div>
                      <h3 className="break-keep font-bold">{title}</h3>
                      <p className="mt-1 break-keep text-sm leading-relaxed text-slate-700">{detail}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <aside aria-labelledby="example-title" className="rounded-2xl bg-[#10344a] p-5 text-white sm:p-6">
                <h3 id="example-title" className="text-lg font-bold">101호 월말 정산 예시</h3>
                <p className="mt-3 break-keep text-sm leading-relaxed text-slate-100">
                  월세 30만 원과 관리비 15만 원으로 계약을 등록했습니다. 30만 원을 일부납으로 기록하고, 같은 달에 지출 5만 원을 이 건물에 등록한 경우입니다.
                </p>
                <dl className="mt-4 divide-y divide-white/20">
                  {exampleAmounts.map(({ label, amount }) => (
                    <div key={label} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 text-sm">
                      <dt>{label}</dt>
                      <dd className="font-bold tabular-nums text-[#a0f3e9]">{amount}</dd>
                    </div>
                  ))}
                </dl>
              </aside>
            </div>
            <a href={signedIn ? portalPaths.landlord : '/signup'} className="mt-7 inline-flex min-h-12 items-center gap-2 rounded-lg bg-[#10344a] px-5 font-semibold text-white hover:bg-[#18536b]">
              {signedIn ? '내 화면 열기' : '회원가입'} <ArrowRight size={18} aria-hidden="true" />
            </a>
          </div>
        </section>
      </main>
    </MarketingLayout>
  );
}
