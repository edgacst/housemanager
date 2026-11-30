import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowRight, Check, ListChecks } from 'lucide-react';
import { publicFeatures } from '@/lib/publicFeatures';

const container = 'mx-auto w-full max-w-[78rem] px-5 sm:px-8';
const featureTabs = [...publicFeatures, { id: 'usage', title: '사용 순서', icon: ListChecks }];

function tabFromLocation() {
  const id = window.location.hash.slice(1);
  return featureTabs.find((tab) => tab.id === id)?.id ?? featureTabs[0].id;
}

const setupSteps = [
  { title: '회원가입하고 로그인하기', detail: '개인회원 또는 사업자 회원을 선택하고 이메일, 비밀번호, 전화번호를 입력합니다. 사업자 회원은 회사명과 사업자등록번호도 입력합니다.' },
  { title: '건물과 호실 등록하기', detail: '건물 메뉴에서 건물을 등록하고 건물 상세에서 호실을 추가합니다. 예를 들어 상가 1동을 등록한 뒤 101호와 102호를 추가합니다.' },
  { title: '임차인과 계약 연결하기', detail: '대시보드의 새 계약 등록을 눌러 호실을 고르고 계약 조건을 입력합니다. 계약서가 있다면 계약 상세의 계약서 파일에 첨부합니다.' },
  { title: '매달 수납 확인하기', detail: '대시보드에서 이번 달 납부 대상을 확인하고 실입금액과 납부일을 저장합니다. 입금이 일부만 됐다면 일부납으로 기록하고 남은 금액을 확인합니다.' },
  { title: '지출을 기록하고 월말 정산하기', detail: '정산에서 해당 월과 건물을 선택하고 수리비 등의 지출을 등록합니다. 수납액, 지출 합계, 순수익을 비교해 월별 장부를 확인합니다.' },
  { title: '보고서 출력하기', detail: '미납 보고서는 미납 목록에서 바로 인쇄하거나 PDF로 저장합니다. 수납·지출 보고서는 정산에서 일자별·월별·연도별로 조회한 뒤 출력합니다.' },
  { title: '로컬 백업 보관하기', detail: '로컬 운영 관리자는 사이트 운영 관리자에서 백업 파일을 만들고 파일을 별도 저장장치에 보관합니다.' },
  { title: '필요할 때 세입자 포털 연결하기', detail: '계약 상세에서 세입자 계정을 발급합니다. 전달받은 계정으로 세입자가 납부 기록을 확인하고 수리 요청을 등록할 수 있습니다.' },
];

const exampleAmounts = [
  { label: '이번 달 납부 예정', amount: '450,000원' },
  { label: '실제 수납', amount: '300,000원' },
  { label: '남은 납부액', amount: '150,000원' },
  { label: '지출을 반영한 순수익', amount: '250,000원' },
];

export function FeatureDetailsPage({ signedIn }: { signedIn: boolean }) {
  const [selection, setSelection] = useState(() => ({ activeTab: tabFromLocation(), minHeight: 0 }));
  const { activeTab, minHeight } = selection;
  const panelsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function syncTab() {
      const nextTab = tabFromLocation();
      setSelection((current) => current.activeTab === nextTab ? current : { activeTab: nextTab, minHeight: 0 });
    }
    window.addEventListener('hashchange', syncTab);
    window.addEventListener('popstate', syncTab);
    return () => {
      window.removeEventListener('hashchange', syncTab);
      window.removeEventListener('popstate', syncTab);
    };
  }, []);

  useEffect(() => {
    if (minHeight === 0) return;
    function releaseSpaceAtTop() {
      if (window.scrollY === 0) setSelection((current) => ({ ...current, minHeight: 0 }));
    }
    window.addEventListener('scroll', releaseSpaceAtTop, { passive: true });
    return () => window.removeEventListener('scroll', releaseSpaceAtTop);
  }, [minHeight]);

  function selectTab(id: string) {
    const hash = `#${id}`;
    if (window.location.hash !== hash) window.history.pushState(window.history.state, '', hash);
    if (id === activeTab) return;

    const panels = panelsRef.current;
    const root = document.documentElement;
    const scrollTop = window.scrollY;
    let nextMinHeight = 0;
    if (panels && scrollTop > 0) {
      // Reserve only the space needed to keep the current scroll position when a shorter panel opens.
      const heightOutsidePanels = root.scrollHeight - panels.getBoundingClientRect().height;
      nextMinHeight = Math.max(0, Math.ceil(scrollTop + root.clientHeight - heightOutsidePanels));
    }
    setSelection({ activeTab: id, minHeight: nextMinHeight });
  }

  function moveTab(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;

    const current = featureTabs.findIndex((tab) => tab.id === activeTab);
    const last = featureTabs.length - 1;
    const next = event.key === 'ArrowRight' ? (current === last ? 0 : current + 1)
      : event.key === 'ArrowLeft' ? (current === 0 ? last : current - 1)
      : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
    if (next === null) return;
    event.preventDefault();
    const { id } = featureTabs[next];
    selectTab(id);
    document.getElementById(`feature-tab-${id}`)?.focus({ preventScroll: true });
  }

  return (
    <main id="content" tabIndex={-1} className="feature-details-page">
      <div className="bg-gradient-to-br from-[#07182d] via-[#0e2b44] to-[#15546a] text-white">
        <div className={`${container} py-6 sm:py-10 lg:py-12`}>
          <h1 className="break-keep text-3xl font-extrabold tracking-tight sm:text-5xl">하우스매니저 기능 소개</h1>
          <p className="mt-3 max-w-2xl break-keep text-sm leading-relaxed text-slate-100 sm:mt-4 sm:text-lg">
            기능을 선택해 장점과 사용 방법을 확인하세요.
          </p>
        </div>
      </div>

      <div className="border-b border-[#dce6eb] bg-[#f3f8f9]">
        <div role="tablist" aria-label="기능 소개" onKeyDown={moveTab} className={`${container} grid grid-cols-2 gap-2 py-3 sm:flex sm:flex-wrap sm:py-4`}>
          {featureTabs.map(({ id, title, icon: Icon }) => (
            <button key={id} id={`feature-tab-${id}`} type="button" role="tab"
              aria-selected={activeTab === id} aria-controls={`feature-panel-${id}`} tabIndex={activeTab === id ? 0 : -1}
              onClick={() => selectTab(id)}
              className="inline-flex min-h-10 min-w-0 items-center gap-1.5 rounded-lg border border-[#dce6eb] bg-white px-2 text-left text-[13px] font-semibold leading-4 text-[#244058] hover:border-[#4a8f8a] hover:text-[#14655f] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14655f] aria-selected:border-[#10344a] aria-selected:bg-[#10344a] aria-selected:text-white sm:px-3 sm:text-sm">
              <Icon size={16} aria-hidden="true" className="shrink-0" />
              <span className="break-keep">{title}</span>
            </button>
          ))}
        </div>
      </div>

      <div ref={panelsRef} style={{ minHeight: minHeight || undefined }} className={`${container} pb-12 pt-5 sm:pb-16 sm:pt-7`}>
        {publicFeatures.map(({ id, tone, icon: Icon, title, benefit, actions }) => (
          <section key={id} id={`feature-panel-${id}`} role="tabpanel" aria-labelledby={`feature-tab-${id}`} tabIndex={0}
            hidden={activeTab !== id} data-tone={tone} className="tinted-card rounded-2xl p-5 sm:p-7">
            <div className="grid gap-5 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1fr)] lg:gap-8">
              <div>
                <div className="flex items-center gap-3">
                  <span className="tint-icon grid size-11 shrink-0 place-items-center rounded-xl">
                    <Icon size={22} aria-hidden="true" />
                  </span>
                  <h2 className="break-keep text-2xl font-extrabold tracking-tight">{title}</h2>
                </div>
                <p className="mt-4 break-keep text-[0.96rem] font-medium leading-relaxed text-[#244058]">{benefit}</p>
              </div>
              <div className="tint-divider border-t pt-4 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
                <h3 className="text-sm font-extrabold">사용 방법</h3>
                <ul className="mt-3 space-y-3 text-sm leading-relaxed text-slate-700">
                  {actions.map((action) => (
                    <li key={action} className="flex items-start gap-2 break-keep">
                      <Check size={16} aria-hidden="true" className="tint-accent mt-0.5 shrink-0" />
                      <span>{action}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>
        ))}

        <section id="feature-panel-usage" role="tabpanel" aria-labelledby="feature-tab-usage" tabIndex={0} hidden={activeTab !== 'usage'}
          className="rounded-2xl border border-[#dce6eb] bg-[#eef6f7] p-5 sm:p-7">
          <h2 className="text-2xl font-extrabold tracking-tight">처음 사용하는 순서</h2>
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
            <aside aria-labelledby="example-title" data-tone="teal" className="tinted-card rounded-2xl p-5 text-[#10233a] sm:p-6">
              <h3 id="example-title" className="text-lg font-bold">101호 월말 정산 예시</h3>
              <p className="mt-3 break-keep text-sm leading-relaxed text-slate-700">
                월세 30만 원과 관리비 15만 원으로 계약을 등록했습니다. 30만 원을 일부납으로 기록하고, 같은 달에 지출 5만 원을 이 건물에 등록한 경우입니다.
              </p>
              <dl className="mt-4 divide-y divide-teal-200/70">
                {exampleAmounts.map(({ label, amount }) => (
                  <div key={label} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 text-sm">
                    <dt>{label}</dt>
                    <dd className="tint-accent font-bold tabular-nums">{amount}</dd>
                  </div>
                ))}
              </dl>
            </aside>
          </div>
          {!signedIn && <a href="/signup" className="mt-7 inline-flex min-h-12 items-center gap-2 rounded-lg bg-[#10344a] px-5 font-semibold text-white hover:bg-[#18536b]">
            회원가입 <ArrowRight size={18} aria-hidden="true" />
          </a>}
        </section>
      </div>
    </main>
  );
}
