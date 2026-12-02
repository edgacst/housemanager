import { useState, type KeyboardEvent } from 'react';
import { statusBadge, type StatusKey } from '@/lib/statusTones';

/** 예시 화면의 상태도 앱과 같은 색 규칙을 쓴다. 금액 같은 값은 기본 모양 */
const stateKey: Record<string, StatusKey> = {
  '임대 중': 'active', '공실': 'vacant', '갱신 예정': 'expiring', '완납': 'paid', '일부 납부': 'partial', '미납': 'unpaid',
  '접수': 'repair_submitted', '처리 중': 'repair_in_progress', '완료': 'repair_completed',
};
import { ArrowRight, Building2, ChartNoAxesCombined, CircleCheck, Wallet, Wrench } from 'lucide-react';

const workflows = [
  {
    id: 'lease', feature: 'contracts', tab: '건물·계약', icon: Building2,
    title: '호실과 계약을 연결해 관리하세요.',
    description: '건물별 공실과 입주 현황을 확인하고, 임차인 정보와 계약서 파일을 호실에 연결합니다.',
    preview: '계약 현황',
    rows: [
      { title: '가온빌딩 301호', detail: '월세 · 계약서 등록', state: '임대 중' },
      { title: '가온빌딩 402호', detail: '계약 만료일 확인', state: '갱신 예정' },
      { title: '누리타워 802호', detail: '호실 정보 등록', state: '공실' },
    ],
  },
  {
    id: 'collection', feature: 'payments', tab: '청구·수납', icon: Wallet,
    title: '청구액과 입금액을 한눈에 확인하세요.',
    description: '건물별 월세·관리비 청구서를 발행하고, 일부 납부와 미납 금액을 계약별로 확인합니다.',
    preview: '이번 달 수납',
    rows: [
      { title: '가온빌딩 301호', detail: '입금액 900,000원', state: '완납' },
      { title: '누리타워 802호', detail: '잔액 350,000원', state: '일부 납부' },
      { title: '가온빌딩 402호', detail: '청구액 780,000원', state: '미납' },
    ],
  },
  {
    id: 'repair', feature: 'tenant-portal', tab: '세입자·수리', icon: Wrench,
    title: '수리 요청과 진행 상태를 확인하세요.',
    description: '세입자는 포털에서 수리를 요청하고 납부 내역을 확인합니다. 임대인은 요청의 진행 상태를 관리합니다.',
    preview: '수리 요청',
    rows: [
      { title: '현관 도어록 점검', detail: '가온빌딩 301호', state: '접수' },
      { title: '욕실 수전 교체', detail: '누리타워 802호', state: '처리 중' },
      { title: '거실 조명 교체', detail: '가온빌딩 402호', state: '완료' },
    ],
  },
  {
    id: 'report', feature: 'settlement', tab: '정산·보고', icon: ChartNoAxesCombined,
    title: '수입과 지출을 건물별로 정리하세요.',
    description: '일자별·월별·연도별 정산을 확인하고, 보고서와 엑셀 자료를 내려받아 보관합니다.',
    preview: '월말 정산',
    rows: [
      { title: '월세·관리비 수납', detail: '입금액 합계', state: '8,400,000원' },
      { title: '수리비 외 지출', detail: '지출액 합계', state: '620,000원' },
      { title: '월 순수익', detail: '수납액 − 지출액', state: '7,780,000원' },
    ],
  },
];

const container = 'mx-auto w-full max-w-[78rem] px-5 sm:px-8';

export function LandingWorkflow() {
  const [active, setActive] = useState(0);

  function moveTab(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? workflows.length - 1
      : step ? (active + step + workflows.length) % workflows.length : null;
    if (index === null) return;
    event.preventDefault();
    setActive(index);
    document.getElementById(`workflow-tab-${workflows[index].id}`)?.focus({ preventScroll: true });
  }

  return (
    <section id="workflow" className="scroll-mt-5 bg-[#f5f5f0]" aria-labelledby="workflow-title">
      <div className={`${container} py-16 sm:py-24`}>
        <div data-reveal className="max-w-2xl">
          <h2 id="workflow-title" className="landing-section-title">계약부터 월말 정산까지</h2>
          <p className="mt-4 break-keep leading-relaxed text-slate-600">업무를 선택하면 건물·호실에 기록이 쌓이는 과정을 화면 예시로 볼 수 있습니다.</p>
        </div>
        <div role="tablist" aria-label="임대 운영 업무" onKeyDown={moveTab}
          data-reveal className="mt-8 grid grid-cols-2 gap-2 rounded-2xl border border-[#dce4df] bg-[#e8eeea] p-2 sm:grid-cols-4">
          {workflows.map(({ id, tab, icon: Icon }, index) => (
            <button id={`workflow-tab-${id}`} key={id} type="button" role="tab" aria-selected={active === index}
              aria-controls={`workflow-panel-${id}`} tabIndex={active === index ? 0 : -1} onClick={() => setActive(index)}
              className="landing-workflow-tab flex min-h-11 items-center justify-center gap-2 rounded-xl px-2 text-sm font-bold text-[#244139] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#268575] sm:text-base">
              <Icon size={18} className="shrink-0" aria-hidden="true" /> {tab}
            </button>
          ))}
        </div>
        <div data-reveal className="mt-3 grid rounded-[1.6rem] border border-[#dce4df] bg-white/90 shadow-[0_20px_55px_rgba(28,51,45,0.08)]">
          {workflows.map(({ id, feature, title, description, preview, rows }, index) => (
            <div id={`workflow-panel-${id}`} key={id} role="tabpanel" aria-labelledby={`workflow-tab-${id}`}
              aria-hidden={active !== index}
              className={`landing-workflow-panel col-start-1 row-start-1 grid min-w-0 items-center gap-6 p-5 sm:p-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-14 lg:p-10 ${active === index ? 'landing-workflow-active' : 'invisible'}`}>
              <div>
                <h3 className="break-keep text-2xl font-extrabold tracking-tight sm:text-3xl">{title}</h3>
                <p className="mt-3 max-w-md break-keep text-sm leading-relaxed text-slate-600 sm:text-base">{description}</p>
                <a href={`/features#${feature}`} className="landing-inline-link mt-5 inline-flex min-h-10 items-center gap-2 font-extrabold text-[#14685f]">
                  사용 방법 보기 <ArrowRight size={16} aria-hidden="true" />
                </a>
              </div>
              <div className="min-w-0 overflow-hidden rounded-xl border border-[#dfe9e4] bg-[#f7faf8]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dfe9e4] px-4 py-3 sm:px-5">
                  <p className="flex items-center gap-2 text-sm font-extrabold"><CircleCheck size={17} className="text-[#187569]" aria-hidden="true" /> {preview}</p>
                  <span className="text-xs text-slate-600">화면 예시</span>
                </div>
                <ul className="divide-y divide-[#e1eae5] px-4 sm:px-5">
                  {rows.map(({ title, detail, state }) => (
                    <li key={title} className="flex min-h-[3.55rem] items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <p className="break-keep text-sm font-bold">{title}</p>
                        <p className="mt-0.5 break-keep text-xs text-slate-600">{detail}</p>
                      </div>
                      <span className={stateKey[state] ? statusBadge(stateKey[state]) : "shrink-0 rounded-md bg-[#e5f2eb] px-2 py-1 text-xs font-bold tabular-nums text-[#1c6356]"}>{state}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
