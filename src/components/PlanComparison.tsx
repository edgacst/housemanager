import { Check } from 'lucide-react';
import { formatStorageMb, subscriptionPlans } from '@/lib/subscriptionPlans';

/** all: 무료 포함 모든 요금제, paid: 스타터 이상, pro: 프로·엔터프라이즈, enterprise: 엔터프라이즈 기본 제공, custom: 엔터프라이즈 협의 */
type Availability = 'all' | 'paid' | 'pro' | 'enterprise' | 'custom';

const featureGroups: { title: string; rows: { label: string; availability: Availability }[] }[] = [
  {
    title: '건물·계약 운영',
    rows: [
      { label: '건물·호실 등록과 공실 확인', availability: 'all' },
      { label: '임차인과 임대차계약 관리', availability: 'all' },
      { label: '계약 갱신 기록', availability: 'all' },
      { label: '계약서 첨부와 버전 관리', availability: 'all' },
      { label: '만료 예정 목록과 갱신 알림', availability: 'paid' },
      { label: '입주·퇴거 체크리스트', availability: 'paid' },
      { label: '세입자 포털과 수리 요청', availability: 'paid' },
      { label: '세입자 1:1 문의', availability: 'paid' },
      { label: '공실 홍보 페이지 (사진·링크 공유)', availability: 'paid' },
    ],
  },
  {
    title: '청구·수납·정산',
    rows: [
      { label: '월세 입금 기록과 미납 확인', availability: 'paid' },
      { label: '월세·관리비 자동 청구', availability: 'paid' },
      { label: '관리비 고지서 (항목표, 면적·사용량 배분)', availability: 'paid' },
      { label: '미납 자동 안내 (회사 명의 이메일·알림)', availability: 'pro' },
      { label: '납부일 전 안내 메일', availability: 'pro' },
      { label: '계약 만료 안내 메일 (갱신 의사 확인)', availability: 'pro' },
      { label: '지출 기록과 보증금 정산', availability: 'paid' },
      { label: '일·월·연 보고서와 엑셀 내보내기', availability: 'paid' },
      { label: '건물별 공실·수납·지출 통계', availability: 'paid' },
      { label: '상가 부가세·간주임대료 분기·반기 자료', availability: 'pro' },
      { label: '주택 임대소득(종합소득세) 자료', availability: 'pro' },
    ],
  },
  {
    title: '직원 협업과 자료 관리',
    rows: [
      { label: '팀원(부계정) 역할 권한', availability: 'paid' },
      { label: '팀원별 담당 건물 지정', availability: 'pro' },
      { label: 'PC 알림', availability: 'paid' },
      { label: '임대 자료 ZIP 백업·복원', availability: 'paid' },
      { label: '건물 자산 관리 (시세·대출·수익률)', availability: 'paid' },
    ],
  },
  {
    title: '기업 맞춤',
    rows: [
      { label: '휴대폰 검침 (검침값·계량기 사진 → 고지서 자동 반영)', availability: 'enterprise' },
      { label: '회사 업무에 맞춘 전용 기능 개발', availability: 'custom' },
      { label: '회사 로고·도메인 전용 화면', availability: 'custom' },
      { label: '회계·은행·전자계약 외부 연동', availability: 'custom' },
      { label: '기존 자료 이전 대행', availability: 'custom' },
      { label: '도입 교육과 전담 담당자', availability: 'custom' },
    ],
  },
];

const capacityRows = [
  { key: 'buildings', label: '관리 건물', unit: '동' },
  { key: 'units', label: '관리 호실', unit: '개' },
  { key: 'members', label: '팀원(부계정)', unit: '명' },
  { key: 'storageMb', label: '저장 공간 (계약서·사진·증빙)', unit: '' },
] as const;

const cell = 'border-b border-[#263b4e] px-3 py-3 text-center text-sm';
const rowLabel = 'sticky left-0 z-10 border-b border-r border-[#263b4e] bg-[#12263a] px-3 py-3 text-left text-sm font-semibold leading-snug text-slate-100 sm:px-5';

function GroupHeading({ children }: { children: string }) {
  return (
    <tr className="bg-[#1b354b] text-left text-xs font-bold text-[#b6e9dd] sm:text-sm">
      <th scope="rowgroup" colSpan={subscriptionPlans.length + 1} className="border-b border-[#2a4358]">
        <span className="sticky left-0 inline-block px-3 py-2.5 sm:px-5">{children}</span>
      </th>
    </tr>
  );
}

function FeatureValue({ availability, planId }: {
  availability: Availability;
  planId: (typeof subscriptionPlans)[number]['id'];
}) {
  if (availability === 'custom' && planId === 'enterprise') {
    return <span className="rounded-md bg-[#30465c] px-2 py-1 text-xs font-bold text-[#e2eaf4]">별도 협의</span>;
  }
  if (availability === 'all' || (availability === 'paid' && planId !== 'free') || (availability === 'pro' && (planId === 'pro' || planId === 'enterprise'))
    || (availability === 'enterprise' && planId === 'enterprise')) {
    return (
      <>
        <span className="sr-only">제공</span>
        <span className="inline-grid size-6 place-items-center rounded-full bg-[#20484a] text-[#a3efda]">
          <Check size={15} strokeWidth={2.6} aria-hidden="true" />
        </span>
      </>
    );
  }
  return <><span className="sr-only">미제공</span><span aria-hidden="true" className="text-slate-400">—</span></>;
}

export function PlanComparison() {
  return (
    <section id="plan-comparison" aria-labelledby="plan-comparison-title" tabIndex={-1}
      className="scroll-mt-4 border-y border-[#25394d] bg-[#0b1b2c] text-white">
      <div className="mx-auto w-full max-w-[78rem] px-5 py-11 sm:px-8 sm:py-14">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <div>
            <h2 id="plan-comparison-title" className="text-3xl font-extrabold tracking-tight sm:text-4xl">기능 비교</h2>
            <p className="mt-3 break-keep text-sm leading-relaxed text-slate-300 sm:text-base">
              요금과 관리 규모, 실제 업무에 필요한 기능을 플랜별로 확인하세요.
            </p>
          </div>
          <p className="flex items-center gap-x-4 text-xs text-slate-200 sm:text-sm">
            <span className="inline-flex items-center gap-1.5"><Check size={15} aria-hidden="true" className="text-[#a3efda]" /> 제공</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="text-slate-400">—</span> 미제공</span>
          </p>
        </div>
        <p id="plan-comparison-scroll-hint" className="mt-4 text-xs text-slate-300 sm:hidden">표를 좌우로 밀어 다른 요금제를 확인할 수 있습니다.</p>
        <div role="region" aria-labelledby="plan-comparison-title" aria-describedby="plan-comparison-scroll-hint" tabIndex={0}
          className="relative mt-3 snap-x snap-mandatory overflow-x-auto scroll-pl-32 rounded-2xl border border-[#34495d] bg-[#0e2033] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#a3efda] sm:mt-6 sm:snap-none">
          <table className="w-[calc(400%_-_24rem)] table-fixed border-separate border-spacing-0 sm:w-full">
            <caption className="sr-only">하우스매니저 요금제별 관리 규모와 기능 비교</caption>
            <colgroup>
              <col className="w-32 sm:w-44 lg:w-[15rem]" />
              {subscriptionPlans.map(({ id }) => <col key={id} />)}
            </colgroup>
            <thead className="bg-[#152a40] text-sm font-bold">
              <tr>
                <th scope="col" className="sticky left-0 z-10 border-b border-r border-[#34495d] bg-[#152a40] px-3 py-4 text-left sm:px-5">비교 항목</th>
                {subscriptionPlans.map(({ id, name }) => (
                  <th scope="col" key={id} className="snap-start border-b border-[#34495d] px-2 py-4 text-center">{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <GroupHeading>요금과 관리 규모</GroupHeading>
              <tr>
                <th scope="row" className={rowLabel}>구독료</th>
                {subscriptionPlans.map((plan) => (
                  <td key={plan.id} className={cell}>
                    <span className="whitespace-nowrap font-bold tabular-nums">{plan.price}</span>
                    {'priceDetail' in plan && <span className="mt-1 block text-xs text-slate-300">{plan.priceDetail}</span>}
                  </td>
                ))}
              </tr>
              {capacityRows.map(({ key, label, unit }) => (
                <tr key={key}>
                  <th scope="row" className={rowLabel}>{label}</th>
                  {subscriptionPlans.map(({ id, capacity }) => (
                    <td key={id} className={cell}>{!capacity ? '별도 협의' : key === 'storageMb' ? formatStorageMb(capacity.storageMb)
                      : key === 'members' && capacity.members === 0 ? '—' : `${capacity[key].toLocaleString('ko-KR')}${unit}`}</td>
                  ))}
                </tr>
              ))}
            </tbody>
            {featureGroups.map(({ title, rows }) => (
              <tbody key={title}>
                <GroupHeading>{title}</GroupHeading>
                {rows.map(({ label, availability }) => (
                  <tr key={label}>
                    <th scope="row" className={`${rowLabel} break-keep`}>{label}</th>
                    {subscriptionPlans.map(({ id }) => (
                      <td key={id} className={cell}><FeatureValue availability={availability} planId={id} /></td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </div>
    </section>
  );
}
