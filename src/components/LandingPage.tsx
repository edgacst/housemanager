import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import {
  ArrowRight, BadgeCheck, BellRing, Building2, Calculator, CalendarClock, Check, CircleCheck, KeyRound, Landmark, Plus,
  ReceiptText, Send, ShieldCheck, Smartphone, Store, UsersRound, Wallet, Wrench, Lock, DatabaseBackup, ServerCog,
} from 'lucide-react';
import { AuthForm } from '@/components/AuthScreen';
import { LandingWorkflow } from '@/components/LandingWorkflow';
import { formatKRW } from '@/lib/format';
import { publicFeatures } from '@/lib/publicFeatures';
import { formatPlanCapacity, subscriptionPlans } from '@/lib/subscriptionPlans';
import { statusBadge, statusText } from '@/lib/statusTones';
import './landingMotion.css';

const container = 'mx-auto w-full max-w-[78rem] px-5 sm:px-8';
const reducedMotion = '(prefers-reduced-motion: reduce)';
const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia(reducedMotion).matches;

const steps = [
  { title: '계정 만들기', description: '개인회원 또는 사업자 회원으로 가입하면 스타터 요금제를 3개월 무료로 체험합니다.' },
  { title: '건물과 호실 등록', description: '주소와 호실 정보를 입력하고 건물별로 정리합니다.' },
  { title: '계약 등록', description: '임차인과 계약을 연결하고 월세와 관리비 납부 현황을 확인합니다.' },
  { title: '고지·안내 자동화', description: '관리비 고지서를 발행하고 납부일 전 안내와 미납 자동 안내를 켜면 세입자 안내가 자동으로 나갑니다.' },
];

interface Slice { label: string; value: number; color: string; text: string }
/** 이번 달 월세 예정액 9,600,000원의 구성 (예시) */
const collectionSlices: Slice[] = [
  { label: '완납', value: 7_200_000, color: '#10b981', text: '720만원' },
  { label: '일부 납부', value: 1_200_000, color: '#f59e0b', text: '120만원' },
  { label: '미납', value: 1_200_000, color: '#f43f5e', text: '120만원' },
];
/** 3개 건물 27개 호실의 상태 (예시) */
const unitSlices: Slice[] = [
  { label: '임대 중', value: 21, color: '#6366f1', text: '21실' },
  { label: '만료 예정', value: 3, color: '#ec4899', text: '3실' },
  { label: '공실', value: 3, color: '#06b6d4', text: '3실' },
];
const previewCollection = { received: 8_400_000, expected: 9_600_000 };
const collectionRate = previewCollection.received / previewCollection.expected;
const occupancyRate = (unitSlices[0].value + unitSlices[1].value) / unitSlices.reduce((sum, slice) => sum + slice.value, 0);

/** 대시보드 미리보기 옆에 번갈아 떠오르는 "지금 일어나는 일" 알림 (예시) */
const liveNotices = [
  { icon: ReceiptText, tone: 'text-amber-300', title: '관리비 고지서 18건 발행', detail: '세입자 포털·PC 알림으로 전달' },
  { icon: CalendarClock, tone: 'text-sky-300', title: '납부일 3일 전 안내 발송', detail: '회사 이름으로 이메일 6건' },
  { icon: Wallet, tone: 'text-emerald-300', title: '가온빌딩 301호 입금 확인', detail: '900,000원 · 완납' },
  { icon: Wrench, tone: 'text-pink-300', title: '수리 요청 접수 · 사진 2장', detail: '누리타워 802호 욕실 수전' },
  { icon: Send, tone: 'text-rose-300', title: '미납 2차 안내 완료', detail: '납부기한 +7일 · 2건' },
];

const highlights = [
  '건물·호실', '계약서 버전 관리', '확정일자·특약', '관리비 고지서', '면적·사용량 배분', '납부일 전 안내', '미납 3단계 자동 안내', '연체 이자',
  '세입자 포털', '세입자 1:1 문의', '수리 사진 접수', '세입자 공지', '공실 홍보 페이지', '계약 만료 안내', '팀원 4가지 역할', '부가세·간주임대료', '주택 임대소득 자료', '엑셀·PDF 보고서', '지출 증빙', '입주·퇴거 체크리스트',
  '보증금 정산', 'PC·휴대폰 알림', 'ZIP 백업·복원',
];

const stats = [
  { value: publicFeatures.length, unit: '가지', label: '핵심 업무 기능' },
  { value: 4, unit: '가지', label: '팀원 역할과 건물별 권한' },
  { value: 3, unit: '단계', label: '미납 자동 안내 일정' },
  { value: 14, unit: '일 전', label: '부터 납부 미리 안내' },
];

const monthFlow = [
  { when: '매월 1일', icon: ReceiptText, title: '청구서·고지서 발행', detail: '자동 청구를 켜 두면 이번 달 청구서가 발행되고, 관리비는 항목별 고지서로 나갑니다.' },
  { when: '납부일 며칠 전', icon: CalendarClock, title: '납부일 전 안내', detail: '금액·납부일·입금 계좌를 회사 이름의 이메일로 미리 알립니다.' },
  { when: '입금되면', icon: Wallet, title: '수납 기록', detail: '입금을 기록하면 세입자 포털과 미납 목록, 정산에 바로 반영됩니다.' },
  { when: '기한 +1·7·30일', icon: Send, title: '미납 자동 안내', detail: '정한 일정에 따라 1·2차·최종 안내를 이메일과 알림으로 보냅니다.' },
  { when: '월말·분기', icon: Calculator, title: '정산·부가세 자료', detail: '월별·연도별 정산과 분기 부가세·간주임대료 자료를 엑셀로 받습니다.' },
];

/** 누가 사용하나요: 사용자 유형별로 실제로 쓰게 될 기능과 추천 요금제 */
const audiences = [
  {
    title: '원룸·다세대를 직접 관리하는 건물주', icon: KeyRound, plan: '스타터', tone: 'from-sky-400/25',
    scene: '월세 날마다 통장 내역을 뒤지고, 관리비는 엑셀로 계산해 문자로 보내고 계셨다면',
    points: [
      '호실별 월세·관리비 입금을 기록하면 미납이 바로 보입니다',
      '전기·수도 사용량, 면적 기준으로 관리비 고지서를 한 번에 발행',
      '세입자는 휴대폰 포털에서 고지서를 보고 사진을 붙여 수리 요청',
      '계약서·확정일자·특약을 호실과 함께 보관하고 만료 전에 확인',
    ],
    link: '/features#fee-notices', action: '관리비 고지서 살펴보기',
  },
  {
    title: '상가·사무실 임대사업자', icon: Store, plan: '프로', tone: 'from-amber-400/25',
    scene: '분기마다 세무사에게 넘길 임대료 자료를 손으로 정리하고 계셨다면',
    points: [
      '과세 계약만 골라 분기·반기 공급가액과 부가세를 자동 계산',
      '보증금 간주임대료까지 계산해 엑셀·PDF로 바로 전달',
      '납부일 전 안내와 미납 1·2차·최종 안내가 회사 이름으로 자동 발송',
      '연체 이자를 참고 금액으로 함께 보여 줍니다',
    ],
    link: '/features#tax', action: '부가세·세무 자료 살펴보기',
  },
  {
    title: '가족·직원과 나눠 관리하는 임대인', icon: UsersRound, plan: '스타터 · 프로', tone: 'from-emerald-400/25',
    scene: '수납은 가족이, 장부는 경리가 따로 보느라 자료가 흩어져 있었다면',
    points: [
      '직원 이메일만 등록하면 가입과 동시에 팀원으로 연결',
      '관리자·수납 담당·경리·조회 전용 4가지 역할로 할 일을 나눔',
      '지출과 영수증·증빙 파일을 함께 기록해 월말 정산이 바로 끝남',
      '내 임대 자료를 ZIP으로 PC에 백업하고 필요할 때 복원',
    ],
    link: '/features#staff-notifications', action: '팀원 권한 살펴보기',
  },
  {
    title: '여러 건물을 맡는 임대관리 업체', icon: Building2, plan: '프로 · 엔터프라이즈', tone: 'from-violet-400/25',
    scene: '건물마다 담당자가 다르고, 검침과 고지서 발행에 며칠씩 걸렸다면',
    points: [
      '팀원마다 담당 건물을 지정해 맡은 건물만 보고 처리',
      '휴대폰으로 호실별 검침값·계량기 사진을 저장하면 고지서에 자동 반영',
      '건물별 공실·수납·지출 통계와 월·연 정산 보고서',
      '회사 로고·전용 기능·외부 연동 등 업무에 맞춘 맞춤 개발',
    ],
    link: '/pricing#plan-enterprise', action: '엔터프라이즈 살펴보기',
  },
];

const frequentlyAsked = [
  { question: '세입자도 회원가입을 해야 하나요?', answer: '임대인이 계약 상세에서 세입자 계정을 발급하고 직접 전달할 수 있습니다. 세입자는 그 계정으로 납부 내역과 고지서, 임대인 공지를 보고 사진을 붙여 수리를 요청합니다.' },
  { question: '직원도 같이 쓸 수 있나요?', answer: '직원은 평소처럼 회원가입하고, 대표가 팀원 관리에서 그 이메일과 역할(관리자·수납 담당·경리·조회 전용), 담당 건물을 등록하면 직원이 로그인할 때 자동으로 팀원이 됩니다. 팀원 화면에는 권한이 있는 메뉴만 보입니다.' },
  { question: '스타터와 프로는 무엇이 다른가요?', answer: '스타터는 건물·계약·고지서·수납·정산 같은 기본 임대관리를 모두 쓸 수 있고, 프로는 여기에 미납 자동 안내와 납부일 전 안내, 상가 부가세·간주임대료 자료, 팀원별 담당 건물 지정이 더해집니다. 규모도 스타터 10동·100호실·팀원 5명, 프로 20동·400호실·팀원 10명으로 다릅니다. 3개월 무료 체험 동안에는 프로 기능까지 모두 써 볼 수 있습니다.' },
  { question: '상가 부가세 신고 자료도 나오나요?', answer: '상가·사무실 계약을 과세로 표시하면 정산의 부가세·분기에서 분기·반기별 공급가액과 세액, 보증금 간주임대료를 계산해 엑셀이나 PDF로 받을 수 있습니다. 신고 참고 자료이니 실제 신고 금액은 세무사와 확인하세요.' },
  { question: '세입자에게 가는 안내는 누구 이름으로 나가나요?', answer: '관리비 고지서, 납부일 전 안내, 미납 안내는 가입할 때 입력한 회사 이름으로 발송되고, 세입자가 답장하면 회사 이메일로 받습니다. 하우스매니저 이름은 표시되지 않습니다.' },
  { question: '휴대폰에서도 쓸 수 있나요?', answer: '별도 설치 없이 휴대폰 브라우저에서 그대로 쓸 수 있고, 홈 화면에 추가하면 앱처럼 열립니다. PC 알림을 켜면 수리 요청·납부 같은 주요 알림을 받을 수 있습니다.' },
  { question: '무료 체험이 끝나면 어떻게 되나요?', answer: '가입하면 스타터 요금제를 3개월 무료로 쓰며(체험 중에는 프로 기능 포함), 결제 정보가 필요 없고 자동으로 결제되지 않습니다. 체험이 끝나면 자동으로 무료 플랜(건물 3동·호실 3개, 건물·계약 화면)으로 바뀌고 등록한 자료는 그대로 남습니다. 수납·고지서 등 전체 기능을 계속 쓰려면 구독을 신청해 주세요.' },
  { question: '구독과 결제는 어떻게 하나요?', answer: '요금 안내에서 이 플랜 구독하기를 누르고 연락처를 남기면 담당자가 결제 방법(계좌이체, 세금계산서)을 안내드립니다. 결제가 확인되면 바로 요금제가 적용됩니다. 결제 후 10일 이내에는 전액 환불됩니다.' },
  { question: '다른 임대관리 서비스나 엑셀에서 옮겨올 수 있나요?', answer: '대시보드의 엑셀 가져오기에서 쓰던 엑셀·CSV 파일을 그대로 올리세요. 양식이 달라도 열 이름(호수·임차인·월차임 등)을 보고 자동으로 짝짓고, 금액(1,000만 원 등)과 날짜 표기도 알아서 정리합니다. 들어가기 전에 미리보기로 오류를 확인하고, 가져온 뒤 24시간 안에는 한 번에 되돌릴 수 있습니다.' },
  { question: '계약서와 수납 자료를 내 PC에 보관할 수 있나요?', answer: '운영 도구에서 내 임대 자료와 계약서 원본을 ZIP으로 저장하고, 필요할 때 백업에서 누락된 기록을 복원할 수 있습니다.' },
];

function PreviewValue({ current, final }: { current: string; final: string }) {
  return (
    <span className="relative inline-block whitespace-nowrap text-right tabular-nums">
      <span className="sr-only">{final}</span>
      <span className="invisible" aria-hidden="true">{final}</span>
      <span className="absolute inset-0" aria-hidden="true">{current}</span>
    </span>
  );
}

/** 0 → 1로 늘어나는 진행값 (화면에 보일 때 시작). 동작 줄이기 설정이면 바로 1. */
function useProgress(duration: number, start: boolean) {
  const [progress, setProgress] = useState(() => (prefersReducedMotion() ? 1 : 0));
  useEffect(() => {
    if (!start || prefersReducedMotion()) { if (start) setProgress(1); return; }
    let startTime: number | undefined;
    let frame: number;
    const step = (now: number) => {
      startTime ??= now;
      const elapsed = Math.min((now - startTime) / duration, 1);
      setProgress(1 - (1 - elapsed) ** 3);
      if (elapsed < 1) frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [duration, start]);
  return progress;
}

/** 컬러 원형(도넛) 그래프: 화면에 들어오면 조각이 차례로 그려진다 */
function DonutCard({ title, slices, progress, center }: { title: string; slices: Slice[]; progress: number; center: ReactNode }) {
  const radius = 40;
  const circle = 2 * Math.PI * radius;
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const gap = 1.6;
  let start = 0;
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-2.5 sm:p-3.5">
      <p className="text-xs font-bold text-slate-700 sm:text-sm">{title}</p>
      <div className="relative mx-auto mt-2 aspect-square w-full max-w-[7.5rem]">
        <svg viewBox="0 0 100 100" className="landing-donut size-full -rotate-90" aria-hidden="true">
          <circle cx="50" cy="50" r={radius} fill="none" stroke="#eef2f7" strokeWidth="13" />
          {slices.map((slice) => {
            const length = (slice.value / total) * circle;
            const offset = start;
            start += length;
            return (
              <circle key={slice.label} cx="50" cy="50" r={radius} fill="none" stroke={slice.color} strokeWidth="13"
                className="landing-donut-slice" style={{ color: slice.color }}
                strokeDasharray={`${Math.max(0, length - gap) * progress} ${circle}`} strokeDashoffset={-offset * progress} />
            );
          })}
        </svg>
        <div className="absolute inset-0 grid place-content-center text-center text-sm font-extrabold leading-tight tracking-tight sm:text-lg">{center}</div>
      </div>
      <ul className="mt-2 space-y-0.5 text-[0.68rem] sm:text-xs">
        {slices.map((slice) => (
          <li key={slice.label} className="flex items-center justify-between gap-1">
            <span className="flex min-w-0 items-center gap-1.5 text-slate-600">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: slice.color }} />
              <span className="truncate">{slice.label}</span>
            </span>
            <span className="shrink-0 font-bold tabular-nums text-slate-800">{slice.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DashboardPreview() {
  const progress = useProgress(1300, true);
  const rate = (value: number) => `${(100 * collectionRate * value).toFixed(1)}%`;
  return (
    <div className="landing-glass relative min-w-0 rounded-[1.7rem] p-2 sm:p-3">
      <figure aria-labelledby="dashboard-preview-title" className="rounded-[1.25rem] border border-white/75 bg-[#f8fafc] text-[#10233a]">
        <figcaption id="dashboard-preview-title" className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3.5 sm:px-5">
          <span className="flex items-center gap-2 text-sm font-extrabold sm:text-base">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#e5f3ef] text-[#14685f]"><Building2 size={18} aria-hidden="true" /></span>
            운영 대시보드
          </span>
          <span className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <span aria-hidden="true" className="landing-live-dot size-2 rounded-full bg-emerald-500" /> 예시 데이터
          </span>
        </figcaption>
        <div className="space-y-3.5 p-3 sm:space-y-4 sm:p-5">
          <div className="grid grid-cols-2 gap-2 sm:gap-3">
            <DonutCard title="이번 달 수납" slices={collectionSlices} progress={progress}
              center={<><PreviewValue current={rate(progress)} final={rate(1)} /><span className="block text-[0.6rem] font-semibold text-slate-500 sm:text-[0.7rem]">수납률</span></>} />
            <DonutCard title="호실 현황 · 3동" slices={unitSlices} progress={progress}
              center={<><PreviewValue current={`${Math.round(27 * progress)}실`} final="27실" /><span className="block text-[0.6rem] font-semibold text-slate-500 sm:text-[0.7rem]">임대율 {(occupancyRate * 100).toFixed(0)}%</span></>} />
          </div>
          <div className="rounded-xl bg-[#10253a] px-3.5 py-3 text-white sm:px-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
              <p className="text-xs font-medium text-slate-200 sm:text-sm">이번 달 월세 수납</p>
              <p className="text-lg font-extrabold sm:text-[1.3rem]">
                <PreviewValue current={formatKRW(Math.round(previewCollection.received * progress))} final={formatKRW(previewCollection.received)} />
              </p>
            </div>
            <div className="mt-2 flex h-2 gap-0.5 overflow-hidden rounded-full bg-white/15" aria-hidden="true">
              {collectionSlices.map((slice) => (
                <span key={slice.label} className="h-full rounded-full"
                  style={{ width: `${(slice.value / previewCollection.expected) * 100 * progress}%`, background: slice.color, boxShadow: `0 0 10px ${slice.color}` }} />
              ))}
            </div>
            <p className="mt-1.5 text-xs text-slate-300">예정액 <PreviewValue current={formatKRW(Math.round(previewCollection.expected * progress))} final={formatKRW(previewCollection.expected)} /></p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 sm:px-4">
            <p className="border-b border-slate-100 pb-2 text-xs font-bold text-slate-700 sm:text-sm">최근 수납</p>
            <ul className="divide-y divide-slate-100 text-xs sm:text-sm">
              <li className="flex items-center justify-between gap-2 py-2">
                <span className="break-keep font-medium">가온빌딩 301호</span>
                <span className={statusBadge('paid')}>완납</span>
              </li>
              <li className="flex items-center justify-between gap-2 pt-2">
                <span className="break-keep font-medium">누리타워 802호</span>
                <span className={statusBadge('partial')}>일부 납부</span>
              </li>
            </ul>
          </div>
        </div>
      </figure>
    </div>
  );
}

/** 미리보기 위에 번갈아 떠오르는 예시 알림 */
function LiveNotice() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (prefersReducedMotion()) return;
    const timer = window.setInterval(() => setIndex((value) => (value + 1) % liveNotices.length), 2800);
    return () => window.clearInterval(timer);
  }, []);
  const notice = liveNotices[index];
  return (
    <div aria-hidden="true" className="landing-notice-slot pointer-events-none absolute -top-[4.25rem] left-0 z-10 w-[min(17.5rem,86%)] sm:-left-8">
      <div key={index} className="landing-notice flex items-center gap-3 rounded-2xl border border-white/20 bg-[#0b2230]/85 px-3.5 py-3 text-white shadow-[0_18px_40px_rgba(0,0,0,0.35)] backdrop-blur-md">
        <span className={`grid size-9 shrink-0 place-items-center rounded-xl bg-white/10 ${notice.tone}`}><notice.icon size={18} /></span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-bold">{notice.title}</span>
          <span className="block truncate text-xs text-slate-300">{notice.detail}</span>
        </span>
      </div>
    </div>
  );
}

/** 제목 둘째 줄의 앞 단어: 오늘도 → 수납도 → 계약도 → 자산도 (세 글자로 맞춰 빈칸이 생기지 않게. 동작 줄이기 설정이면 '오늘도'로 고정) */
const rotatingWords = ['오늘도', '수납도', '계약도', '자산도'] as const;

function RotatingWord() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (prefersReducedMotion()) return;
    const timer = window.setInterval(() => setIndex((value) => (value + 1) % rotatingWords.length), 2400);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <>
      <span className="sr-only">수납도 계약도 자산도</span>
      {/* 모든 단어를 한 칸에 겹쳐 두어 가장 긴 단어 폭을 유지한다 (글자가 바뀌어도 제목이 흔들리지 않게) */}
      <span aria-hidden="true" className="landing-words inline-grid align-bottom">
        {rotatingWords.map((word, i) => (
          <span key={word} data-active={i === index ? '' : undefined} className="landing-word landing-word-gold [grid-area:1/1] text-left">{word}</span>
        ))}
      </span>
    </>
  );
}

/** 마우스를 따라 살짝 기울어지는 3D 카드 (터치 기기와 동작 줄이기 설정에서는 쓰지 않음) */
function TiltStage({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  function move(event: PointerEvent<HTMLDivElement>) {
    const element = ref.current;
    if (!element || event.pointerType !== 'mouse' || prefersReducedMotion()) return;
    const box = element.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    element.style.setProperty('--tilt-x', `${(-y * 7).toFixed(2)}deg`);
    element.style.setProperty('--tilt-y', `${(x * 9).toFixed(2)}deg`);
  }
  function leave() {
    ref.current?.style.setProperty('--tilt-x', '0deg');
    ref.current?.style.setProperty('--tilt-y', '0deg');
  }
  return (
    <div className="landing-tilt-stage" onPointerMove={move} onPointerLeave={leave}>
      <div ref={ref} className="landing-tilt">{children}</div>
    </div>
  );
}

/** 화면에 들어오면 숫자가 올라가는 핵심 수치 띠 */
function StatStrip() {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || !('IntersectionObserver' in window)) { setSeen(true); return; }
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setSeen(true); observer.disconnect(); } }, { threshold: 0.4 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const progress = useProgress(1400, seen);
  return (
    <div ref={ref} className="landing-stats relative border-y border-white/10 bg-[#071820] text-white">
      <dl className={`${container} grid grid-cols-2 gap-y-6 py-8 sm:py-10 lg:grid-cols-4`}>
        {stats.map(({ value, unit, label }) => (
          <div key={label} className="px-1 text-center lg:border-l lg:border-white/10 lg:first:border-l-0">
            <dd className="text-3xl font-extrabold tracking-tight sm:text-4xl">
              <span className="sr-only">{value}</span>
              <span aria-hidden="true" className="landing-gradient-text inline-block min-w-[1.4ch] tabular-nums">{Math.round(value * progress)}</span>
              <span className="ml-1 text-lg font-bold text-[#a5ecd7] sm:text-xl">{unit}</span>
            </dd>
            <dt className="mt-1.5 break-keep text-sm text-slate-300">{label}</dt>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** 끝없이 흐르는 기능 키워드 띠 */
function FeatureMarquee() {
  const row = (hidden: boolean) => (
    <ul aria-hidden={hidden || undefined} className="landing-marquee-row flex shrink-0 items-center gap-3 pr-3">
      {highlights.map((label) => (
        <li key={label} className="flex shrink-0 items-center gap-2 rounded-full border border-[#d5e5df] bg-white px-4 py-2 text-sm font-semibold text-[#21433f] shadow-sm">
          <CircleCheck size={15} aria-hidden="true" className="text-[#26907c]" /> {label}
        </li>
      ))}
    </ul>
  );
  return (
    <section aria-label="하우스매니저 주요 기능 키워드" className="landing-marquee overflow-hidden bg-[#f1f6f3] py-5">
      <div className="landing-marquee-track flex w-max">{row(false)}{row(true)}</div>
    </section>
  );
}

/** 마우스 위치에 빛이 비치는 기능 카드 */
function spotlight(event: PointerEvent<HTMLElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty('--spot-x', `${event.clientX - box.left}px`);
  event.currentTarget.style.setProperty('--spot-y', `${event.clientY - box.top}px`);
}

export function LandingPage({ signedIn }: { signedIn: boolean }) {
  const pageRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const page = pageRef.current;
    if (!page || !('IntersectionObserver' in window) || prefersReducedMotion()) return;
    const items = Array.from(page.querySelectorAll<HTMLElement>('[data-reveal]'));
    const footer = page.parentElement?.querySelector('footer');
    if (footer) items.push(footer);
    const observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        if (target instanceof HTMLElement) target.dataset.revealState = 'visible';
        observer.unobserve(target);
      }
    }, { rootMargin: '0px 0px -6% 0px' });
    for (const item of items) {
      if (item.getBoundingClientRect().top < window.innerHeight * 0.94) continue;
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
      {/* ───────── 첫 화면 ───────── */}
      <section aria-labelledby="landing-title" className="landing-hero relative isolate overflow-clip text-white">
        <img src="/landing-hero-v2.webp" alt="" {...{ fetchpriority: 'high' }}
          className="landing-hero-photo pointer-events-none absolute inset-0 -z-30 h-full w-full object-cover object-[72%_58%] md:object-[right_60%]" />
        <div aria-hidden="true" className="landing-hero-shade pointer-events-none absolute inset-0 -z-20" />
        <div aria-hidden="true" className="landing-aurora pointer-events-none absolute inset-0 -z-10">
          <span className="landing-aurora-blob landing-aurora-a" />
          <span className="landing-aurora-blob landing-aurora-b" />
          <span className="landing-aurora-blob landing-aurora-c" />
          <span className="landing-grid absolute inset-0" />
        </div>
        <div className={`${container} grid min-w-0 items-center gap-12 pb-16 pt-14 sm:py-20 md:grid-cols-[minmax(0,.95fr)_minmax(0,1fr)] md:gap-10 lg:min-h-[42rem] lg:gap-16 lg:py-24`}>
          <div className="min-w-0">
            <p data-intro className="mb-6 inline-flex items-center gap-2.5 rounded-full border border-white/15 bg-white/[.06] px-3.5 py-1.5 text-sm font-semibold text-[#b1ebd9] backdrop-blur">
              <span aria-hidden="true" className="landing-live-dot size-2 rounded-full bg-[#5eead4]" />
              임대인과 건물 관리업체를 위한 임대·자산관리 SaaS
            </p>
            <h1 id="landing-title" className="break-keep text-[clamp(2.6rem,5.8vw,5.25rem)] font-extrabold leading-[1.04] tracking-tighter">
              <span data-intro className="block [--intro-delay:90ms]">임대·자산관리,</span>
              <span data-intro className="block pb-1 [--intro-delay:200ms]"><RotatingWord /> <span className="landing-gradient-text">한눈에.</span></span>
            </h1>
            <p data-intro className="mt-6 max-w-[30rem] break-keep text-base leading-relaxed text-slate-100/90 [--intro-delay:300ms] sm:text-lg">
              공실과 계약, 관리비 고지서, 월세 수납과 미납 안내, 수리 요청, 부가세 자료부터 건물 시세·대출·수익률까지. 임대 운영과 자산 관리를 하우스매니저 한 화면에서 끝내세요.
            </p>
            <div data-intro className="mt-9 flex flex-wrap gap-3 [--intro-delay:400ms]">
              {!signedIn && (
                <a href="/signup" className="landing-action landing-shine relative inline-flex min-h-12 items-center justify-center gap-2 overflow-hidden rounded-xl bg-[#a5ecd7] px-6 text-sm font-extrabold text-[#09242b] shadow-[0_12px_30px_rgba(94,234,212,0.25)] transition-colors hover:bg-[#c9f7e9] sm:text-base">
                  3개월 무료로 시작하기 <ArrowRight size={17} aria-hidden="true" />
                </a>
              )}
              <a href="#workflow" className="landing-action inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-white/30 bg-white/[.06] px-6 text-sm font-bold text-white backdrop-blur transition-colors hover:bg-white/15 sm:text-base">
                업무 화면 살펴보기 <ArrowRight size={17} aria-hidden="true" />
              </a>
            </div>
            <ul data-intro className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-200 [--intro-delay:480ms]">
              {['3개월 무료 체험', '결제 정보 없이 시작', '안내는 우리 회사 이름으로', '암호화 접속·매일 자동 백업'].map((item) => (
                <li key={item} className="flex items-center gap-1.5"><BadgeCheck size={16} aria-hidden="true" className="text-[#7cdbc2]" /> {item}</li>
              ))}
            </ul>
          </div>
          <div data-intro className="relative min-w-0 pt-[4.5rem] [--intro-delay:260ms] md:pt-16">
            <TiltStage>
              <LiveNotice />
              <DashboardPreview />
              {/* 자산 현황 미리보기: 대시보드 왼쪽에서 구름처럼 떠다닌다 */}
              <div aria-hidden="true" className="landing-cloud pointer-events-none absolute -left-10 top-[52%] z-10 hidden w-[12.5rem] rounded-2xl border border-white/30 bg-white/90 p-3.5 text-[#10233a] shadow-[0_22px_45px_rgba(4,30,40,0.35)] backdrop-blur-md sm:block lg:-left-24">
                <span className="flex items-center gap-2 text-xs font-bold text-[#14685f]">
                  <span className="grid size-7 place-items-center rounded-lg bg-[#dff5ef]"><Landmark size={15} /></span> 자산 현황
                </span>
                <span className="mt-2 block text-[0.7rem] text-slate-500">순자산</span>
                <span className="block text-xl font-extrabold tracking-tight">7.75억원</span>
                <span className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-slate-200">
                  <span className="w-[52%] bg-[#2a7de1]" /><span className="w-[34%] bg-[#f07b3f]" /><span className="w-[14%] bg-[#1fb89a]" />
                </span>
                <span className="mt-1.5 flex justify-between text-[0.65rem] font-semibold text-slate-600"><span>시세 15억</span><span>수익률 5.2%</span></span>
              </div>
              <div aria-hidden="true" className="landing-float pointer-events-none absolute -bottom-5 -right-2 hidden items-center gap-2 rounded-2xl border border-white/20 bg-white/90 px-3.5 py-2.5 text-[#10233a] shadow-xl sm:flex sm:-right-6">
                <Calculator size={17} className="text-[#14685f]" />
                <span className="text-xs font-bold">3분기 부가세 자료 준비 완료</span>
              </div>
            </TiltStage>
          </div>
        </div>
      </section>

      <StatStrip />
      <SecuritySection />
      <FeatureMarquee />

      <LandingWorkflow />

      {/* ───────── 모든 기능 ───────── */}
      <section id="features" aria-labelledby="features-heading" className="relative scroll-mt-6 overflow-clip bg-[#fbfcfa]">
        <div aria-hidden="true" className="landing-soft-glow pointer-events-none absolute -right-40 -top-40 size-[34rem] rounded-full" />
        <div className={`${container} relative py-16 sm:py-24`}>
          <div data-reveal className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
            <div>
              <p className="landing-kicker">하나로 끝내는 임대관리</p>
              <h2 id="features-heading" className="landing-section-title mt-2">임대 운영에 필요한 모든 기능</h2>
              <p className="mt-4 max-w-[38rem] break-keep leading-relaxed text-slate-600">건물·계약부터 고지서, 수납, 자동 안내, 수리, 정산과 세무 자료까지 하나의 흐름으로 이어집니다.</p>
            </div>
            <a href="/features" className="landing-inline-link inline-flex min-h-10 items-center gap-2 font-extrabold text-[#14685f] hover:underline">
              전체 기능 자세히 보기 <ArrowRight size={17} aria-hidden="true" />
            </a>
          </div>
          <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {publicFeatures.map(({ id, tone, icon: Icon, title, summary }, index) => (
              <li key={id} data-reveal style={{ '--reveal-delay': `${(index % 3) * 70}ms` } as CSSProperties}>
                <a href={`/features#${id}`} data-tone={tone} onPointerMove={spotlight}
                  className="landing-feature-card landing-spotlight tinted-card group relative block h-full overflow-hidden rounded-2xl p-5 sm:p-6">
                  <div className="relative flex items-center justify-between">
                    <span className="tint-icon landing-icon-pop grid size-11 shrink-0 place-items-center rounded-xl"><Icon size={21} aria-hidden="true" /></span>
                    <ArrowRight size={17} aria-hidden="true" className="tint-accent motion-safe:transition-transform motion-safe:group-hover:translate-x-1" />
                  </div>
                  <h3 className="relative mt-4 break-keep text-lg font-extrabold tracking-tight">{title}</h3>
                  <p className="relative mt-2 break-keep text-sm leading-relaxed text-slate-600">{summary}</p>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ───────── 자동으로 돌아가는 한 달 ───────── */}
      <section aria-labelledby="flow-heading" className="landing-flow relative overflow-clip bg-[#0b2029] text-white">
        <div aria-hidden="true" className="landing-aurora pointer-events-none absolute inset-0">
          <span className="landing-aurora-blob landing-aurora-b opacity-60" />
        </div>
        <div className={`${container} relative py-16 sm:py-24`}>
          <div data-reveal className="max-w-2xl">
            <p className="landing-kicker text-[#7cdbc2]">자동화</p>
            <h2 id="flow-heading" className="landing-section-title mt-2">한 번 설정하면, 한 달이 자동으로.</h2>
            <p className="mt-4 break-keep leading-relaxed text-slate-300">청구부터 안내, 정산까지 반복되는 월간 업무를 하우스매니저가 이어서 처리합니다.</p>
          </div>
          <div data-reveal className="landing-timeline relative mt-12">
            <div aria-hidden="true" className="landing-timeline-track absolute left-[1.35rem] top-0 h-full w-px bg-white/10 lg:left-0 lg:top-[1.35rem] lg:h-px lg:w-full">
              <span className="landing-timeline-line absolute inset-0 bg-gradient-to-b from-[#5eead4] via-[#7dd3fc] to-[#a5ecd7] lg:bg-gradient-to-r" />
            </div>
            <ol className="relative grid gap-7 lg:grid-cols-5 lg:gap-5">
              {monthFlow.map(({ when, icon: Icon, title, detail }, index) => (
                <li key={title} className="landing-timeline-step flex gap-4 lg:flex-col lg:gap-0" style={{ '--step': index } as CSSProperties}>
                  <span className="landing-step-dot relative z-10 grid size-11 shrink-0 place-items-center rounded-2xl border border-white/15 bg-[#10303b] text-[#a5ecd7] shadow-[0_0_0_6px_#0b2029]">
                    <Icon size={19} aria-hidden="true" />
                  </span>
                  <div className="lg:mt-5">
                    <p className="text-xs font-bold tracking-wide text-[#7cdbc2]">{when}</p>
                    <h3 className="mt-1 break-keep text-lg font-extrabold">{title}</h3>
                    <p className="mt-1.5 break-keep text-sm leading-relaxed text-slate-300">{detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* ───────── 차별점 3가지 ───────── */}
      <section aria-labelledby="differ-heading" className="bg-[#fbfcfa]">
        <div className={`${container} py-16 sm:py-24`}>
          <div data-reveal className="max-w-2xl">
            <p className="landing-kicker">하우스매니저를 쓰는 이유</p>
            <h2 id="differ-heading" className="landing-section-title mt-2">팀과 세입자, 세무까지 한 번에.</h2>
          </div>
          <div className="mt-10 grid gap-4 lg:grid-cols-3">
            <article data-reveal className="landing-bento rounded-3xl border border-[#d9e7e1] bg-white p-6">
              <span className="grid size-11 place-items-center rounded-xl bg-[#e5f3ef] text-[#14685f]"><ShieldCheck size={21} aria-hidden="true" /></span>
              <h3 className="mt-4 text-xl font-extrabold tracking-tight">역할별 팀원 권한</h3>
              <p className="mt-2 break-keep text-sm leading-relaxed text-slate-600">직원 이메일만 등록하면 가입과 동시에 팀원이 됩니다. 담당 건물과 할 수 있는 일을 정확히 나눕니다.</p>
              <ul className="mt-5 space-y-2 text-sm">
                {[['관리자', '건물·계약·수납·지출'], ['수납 담당', '입금·고지서'], ['경리', '지출·정산'], ['조회 전용', '보기만']].map(([role, scope], index) => (
                  <li key={role} className="landing-chip-in flex items-center justify-between rounded-xl bg-[#f4f8f6] px-3 py-2" style={{ '--chip': index } as CSSProperties}>
                    <span className="font-bold text-[#123c36]">{role}</span><span className="text-slate-500">{scope}</span>
                  </li>
                ))}
              </ul>
            </article>
            <article data-reveal style={{ '--reveal-delay': '80ms' } as CSSProperties} className="landing-bento rounded-3xl border border-[#d9e7e1] bg-gradient-to-b from-white to-[#f3f8ff] p-6">
              <span className="grid size-11 place-items-center rounded-xl bg-[#e6f0fd] text-[#1d4f91]"><Smartphone size={21} aria-hidden="true" /></span>
              <h3 className="mt-4 text-xl font-extrabold tracking-tight">세입자 포털</h3>
              <p className="mt-2 break-keep text-sm leading-relaxed text-slate-600">세입자는 휴대폰으로 납부 내역과 고지서, 공지를 보고 사진을 붙여 수리를 요청합니다.</p>
              <div className="mx-auto mt-5 max-w-[15rem] rounded-[1.6rem] border-[5px] border-[#10233a] bg-white p-3 shadow-xl">
                <div className="rounded-xl bg-[#f1f7ff] px-3 py-2 text-xs"><p className="font-bold text-[#1d4f91]">임대인 공지</p><p className="mt-0.5 text-slate-600">12월 10일 오전 단수 안내</p></div>
                <div className="mt-2 rounded-xl border border-slate-100 px-3 py-2 text-xs"><p className="font-bold">12월분 납부</p><p className="mt-0.5 flex justify-between text-slate-600"><span>550,000원</span><span className={`font-semibold ${statusText('paid')}`}>완납</span></p></div>
                <div className="mt-2 rounded-xl border border-slate-100 px-3 py-2 text-xs"><p className="flex items-center gap-1 font-bold"><Wrench size={12} aria-hidden="true" /> 수리 요청 · 사진 2장</p><p className={`mt-0.5 font-semibold ${statusText('repair_in_progress')}`}>처리 중</p></div>
              </div>
            </article>
            <article data-reveal style={{ '--reveal-delay': '160ms' } as CSSProperties} className="landing-bento rounded-3xl border border-[#d9e7e1] bg-white p-6">
              <span className="grid size-11 place-items-center rounded-xl bg-[#eef0f4] text-[#334155]"><Calculator size={21} aria-hidden="true" /></span>
              <h3 className="mt-4 text-xl font-extrabold tracking-tight">상가 부가세·간주임대료</h3>
              <p className="mt-2 break-keep text-sm leading-relaxed text-slate-600">과세 계약만 골라 분기·반기별 공급가액과 세액, 보증금 간주임대료를 계산해 엑셀로 넘깁니다.</p>
              <dl className="mt-5 divide-y divide-slate-100 rounded-2xl border border-slate-100 text-sm">
                {[['공급가액', '3,300,000원'], ['부가세', '330,000원'], ['간주임대료', '234,410원']].map(([label, value]) => (
                  <div key={label} className="flex justify-between px-4 py-2.5"><dt className="text-slate-500">{label}</dt><dd className="font-extrabold tabular-nums text-[#10233a]">{value}</dd></div>
                ))}
              </dl>
              <p className="mt-2 text-xs text-slate-400">예시 금액 · 신고 참고용</p>
            </article>
          </div>
        </div>
      </section>

      {/* ───────── 누가 사용하나요 ───────── */}
      <section aria-labelledby="audience-heading" className="bg-[#0e282e] text-white">
        <div className={`${container} py-16 sm:py-24`}>
          <div data-reveal className="max-w-2xl">
            <p className="landing-kicker text-[#7cdbc2]">이런 분께 맞습니다</p>
            <h2 id="audience-heading" className="landing-section-title mt-2">누가 사용하나요?</h2>
            <p className="mt-4 break-keep leading-relaxed text-[#c2dad5]">원룸 한 동을 직접 관리하는 건물주부터 여러 건물을 맡는 관리 업체까지, 상황에 맞는 기능과 요금제를 확인해 보세요.</p>
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-2">
            {audiences.map(({ title, icon: Icon, plan, tone, scene, points, link, action }, index) => (
              <article data-reveal key={title} style={{ '--reveal-delay': `${(index % 2) * 90}ms` } as CSSProperties}
                className={`landing-audience relative flex flex-col overflow-hidden rounded-2xl border border-white/15 bg-gradient-to-br ${tone} to-white/[.03] p-5 sm:p-6`}>
                <div className="flex items-start justify-between gap-3">
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/10 text-[#a5ecd7]"><Icon size={22} aria-hidden="true" /></span>
                  <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-xs font-bold text-white">추천 · {plan}</span>
                </div>
                <h3 className="mt-4 break-keep text-xl font-extrabold">{title}</h3>
                <p className="mt-2 break-keep text-sm leading-relaxed text-[#c2dad5]">{scene}</p>
                <ul className="mt-4 flex-1 space-y-2 border-t border-white/10 pt-4 text-sm">
                  {points.map((point) => (
                    <li key={point} className="flex items-start gap-2 break-keep leading-relaxed text-[#e3efeb]">
                      <Check size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-[#7cdbc2]" /> {point}
                    </li>
                  ))}
                </ul>
                <a href={link} className="landing-inline-link mt-5 inline-flex min-h-10 items-center gap-2 text-sm font-bold text-[#a5ecd7]">
                  {action} <ArrowRight size={16} aria-hidden="true" />
                </a>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ───────── 요금제 ───────── */}
      <section id="pricing" aria-labelledby="pricing-heading" className="scroll-mt-6 bg-[#f5f5f0]">
        <div className={`${container} py-16 sm:py-24`}>
          <div data-reveal className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
            <div>
              <p className="landing-kicker">요금 안내</p>
              <h2 id="pricing-heading" className="landing-section-title mt-2">임대 규모에 맞는 요금제</h2>
              <p className="mt-4 break-keep leading-relaxed text-slate-600">기본 임대관리는 스타터로, 자동 안내와 세무 자료까지 맡기려면 프로를 고르세요. 체험 기간에는 프로 기능까지 모두 써 볼 수 있습니다.</p>
            </div>
            <a href="/pricing#plan-comparison" className="landing-inline-link inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#bbd9d3] bg-white px-4 text-sm font-extrabold text-[#14685f] hover:bg-[#edf6f3]">
              요금제 기능 비교 <ArrowRight size={17} aria-hidden="true" />
            </a>
          </div>
          <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {subscriptionPlans.map((plan, index) => (
              <li key={plan.id} data-reveal style={{ '--reveal-delay': `${index * 70}ms` } as CSSProperties}>
                <a href={`/pricing#plan-${plan.id}`} data-tone={plan.tone} onPointerMove={spotlight}
                  className="landing-plan-card landing-spotlight tinted-card group relative block h-full overflow-hidden rounded-2xl p-5 sm:p-6">
                  <div className="relative flex items-center justify-between gap-2">
                    <span className="tint-icon grid size-9 shrink-0 place-items-center rounded-lg"><plan.icon size={19} aria-hidden="true" /></span>
                    <ArrowRight size={17} aria-hidden="true" className="tint-accent motion-safe:transition-transform motion-safe:group-hover:translate-x-1" />
                  </div>
                  <h3 className="relative mt-4 text-lg font-extrabold tracking-tight">{plan.name}</h3>
                  <p className="relative mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-2xl font-extrabold tracking-tight">{plan.price}</span>
                    {'priceDetail' in plan && <span className="text-xs font-medium text-slate-600">{plan.priceDetail}</span>}
                  </p>
                  <p className="tint-accent relative mt-2 break-keep text-sm font-semibold">
                    {formatPlanCapacity(plan.capacity)}
                    {'trial' in plan && <span className="text-blue-600"> · {plan.trial}</span>}
                  </p>
                  <p className="tint-divider relative mt-4 break-keep border-t pt-3 text-sm leading-5 text-slate-700">
                    {plan.includes}
                  </p>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ───────── 자주 묻는 질문 ───────── */}
      <section aria-labelledby="faq-heading" className={`${container} grid gap-7 py-16 sm:py-24 lg:grid-cols-[.8fr_1.45fr] lg:gap-14`}>
        <div data-reveal>
          <p className="landing-kicker">자주 묻는 질문</p>
          <h2 id="faq-heading" className="landing-section-title mt-2">자주 묻는 질문</h2>
          <p className="mt-4 max-w-xs break-keep text-sm leading-relaxed text-slate-600">더 궁금한 점은 요금 안내의 문의하기로 남겨 주세요.</p>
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

      {/* ───────── 시작하기 ───────── */}
      <section id="getting-started" aria-labelledby="start-heading" className="landing-cta relative scroll-mt-6 overflow-clip bg-[#102938] text-white">
        <div aria-hidden="true" className="landing-aurora pointer-events-none absolute inset-0">
          <span className="landing-aurora-blob landing-aurora-a opacity-50" />
          <span className="landing-aurora-blob landing-aurora-c opacity-50" />
        </div>
        <div data-reveal className={`${container} relative grid items-center gap-9 py-16 sm:py-20 ${signedIn ? '' : 'md:grid-cols-[minmax(0,1.1fr)_minmax(0,.9fr)] lg:gap-20'}`}>
          <div>
            <p className="landing-kicker text-[#7cdbc2]">시작하기</p>
            <h2 id="start-heading" className="landing-section-title mt-2">건물 한 동부터 시작하세요.</h2>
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
              <h2 id="landing-login-title" className="mb-4 flex items-center gap-2 text-xl font-extrabold tracking-tight"><BellRing size={19} aria-hidden="true" className="text-[#14685f]" /> 하우스매니저 로그인</h2>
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

/** 보안 안내: 실제로 적용한 조치만 사실대로 적는다 (등급·인증 표현은 쓰지 않는다). */
const securityItems = [
  { icon: Lock, title: '모든 접속 암호화', text: '사이트와 앱의 모든 통신은 HTTPS로 암호화되고, 암호화되지 않은 주소로 들어와도 자동으로 암호화 접속으로 바뀝니다. 비밀번호는 복원할 수 없는 방식으로 저장합니다.' },
  { icon: ShieldCheck, title: '회원별 자료 완전 분리', text: '데이터베이스의 모든 표에 행 단위 보안을 적용해, 로그인한 회원은 자기 회사 자료만 보고 고칠 수 있습니다. 팀원은 대표가 허락한 건물과 권한만 씁니다.' },
  { icon: DatabaseBackup, title: '매일 자동 백업', text: '서버 전체를 매일 자동으로 백업해 서버 밖에 보관합니다. 장애가 나도 자료를 되살릴 수 있습니다. 회원은 언제든 내 자료를 파일로 내려받을 수도 있습니다.' },
  { icon: ServerCog, title: '서버 접근 통제', text: '데이터베이스는 외부에서 접속할 수 없고, 서버 관리 접속은 등록된 보안 키로만 허용합니다. 반복 공격은 자동으로 차단하고 보안 업데이트는 자동으로 설치합니다.' },
];

function SecuritySection() {
  return (
    <section aria-labelledby="security-heading" className="border-y border-[#cfe7df] bg-[#effaf6]">
      <div className={`${container} py-12 sm:py-16`}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="landing-security-blink inline-flex items-center gap-1.5 rounded-full bg-red-600 px-3.5 py-1.5 text-sm font-extrabold text-white shadow-[0_0_0_4px_rgba(220,38,38,0.18)]">
              <ShieldCheck size={16} aria-hidden="true" /> 보안 안내
            </p>
            <h2 id="security-heading" className="landing-section-title mt-3 break-keep">소중한 임대 자료, 안전하게 지킵니다.</h2>
          </div>
          <p className="max-w-md break-keep text-sm leading-relaxed text-slate-600">계약서, 연락처, 입금 내역처럼 민감한 자료를 다루는 만큼 아래 보안 조치를 기본으로 적용하고 있습니다. <span className="whitespace-nowrap text-slate-500">(2026년 12월 점검)</span></p>
        </div>
        <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {securityItems.map(({ icon: Icon, title, text }) => (
            <li key={title} className="rounded-2xl border border-[#cfe7df] bg-white p-5 shadow-sm">
              <span className="grid size-11 place-items-center rounded-xl bg-[#dff5ef] text-[#14685f]"><Icon size={22} aria-hidden="true" /></span>
              <h3 className="mt-4 font-extrabold text-[#10233a]">{title}</h3>
              <p className="mt-1.5 break-keep text-sm leading-relaxed text-slate-600">{text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
