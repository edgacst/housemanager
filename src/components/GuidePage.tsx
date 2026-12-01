import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight, BellRing, BookOpen, Building2, Calculator, FileSignature, Pause, Play, ReceiptText, Smartphone, UsersRound, Wallet,
  type LucideIcon,
} from 'lucide-react';

const container = 'mx-auto w-full max-w-[78rem] px-5 sm:px-8';

interface Chapter {
  id: string;
  icon: LucideIcon;
  title: string;
  summary: string;
  steps: string[];
  tip?: string;
  /** 휴대폰 화면으로 녹화한 장면 */
  phone?: boolean;
}

/** 영상은 scripts/record-guide.mjs로 실제 화면을 녹화해 public/guide/<id>.mp4 로 만든다. */
const chapters: Chapter[] = [
  {
    id: 'buildings', icon: Building2, title: '건물과 호실 등록',
    summary: '관리하는 건물을 등록하고, 건물마다 호실(호수·층·전용면적)을 추가합니다.',
    steps: ['위 메뉴에서 건물을 누릅니다.', '건물 등록을 누르고 건물명·주소·건물 유형을 입력해 저장합니다.', '건물 카드의 호실 추가로 호수·층수·전용면적을 입력합니다.', '여러 호실이면 "더 추가할까요?"에서 예를 눌러 이어서 등록합니다.'],
    tip: '전용면적을 입력해 두면 관리비를 면적 비율로 나눌 수 있습니다.',
  },
  {
    id: 'contracts', icon: FileSignature, title: '임대차 계약 등록',
    summary: '호실과 세입자를 연결하면 매달 청구와 수납 현황이 자동으로 이어집니다.',
    steps: ['계약 메뉴에서 새 계약을 누릅니다.', '호실을 고르고 세입자 이름·연락처·이메일을 입력합니다.', '보증금·월세·관리비, 계약 기간과 매월 납부일을 입력합니다.', '저장하면 계약 목록과 대시보드에 바로 나타납니다.'],
    tip: '이메일을 입력해 두면 고지서·납부일 전 안내·미납 안내가 세입자에게 메일로 갑니다. 상가는 부가세를 과세로 고르세요.',
  },
  {
    id: 'payments', icon: Wallet, title: '월세 입금 기록',
    summary: '통장에 들어온 금액을 기록하면 미납 목록과 정산에 바로 반영됩니다.',
    steps: ['미납 메뉴에서 월별 미납 또는 누적 미납을 봅니다.', '입금된 세입자를 펼쳐 납부 처리를 누릅니다.', '실제 입금 금액과 입금일을 입력하고 입금 추가를 누릅니다.'],
    tip: '나눠서 들어온 입금은 건마다 따로 기록합니다. 남은 금액은 자동으로 계산됩니다.',
  },
  {
    id: 'fee-notices', icon: ReceiptText, title: '관리비 고지서 발행',
    summary: '건물별 관리비 항목표를 한 번 만들어 두면 매달 여러 호실 고지서를 한 표에서 발행합니다.',
    steps: ['대시보드에서 관리비 고지서를 엽니다.', '건물을 고르고 항목 추가로 관리비 항목표를 만듭니다 (고정·균등·면적·사용량 배분).', '건물 전체 요금과 호실별 검침값을 입력하면 사용량대로 나눠 계산됩니다.', '확인 후 발행하면 세입자 포털과 알림으로 전달됩니다.'],
    tip: '엔터프라이즈 요금제는 휴대폰 검침으로 저장한 값이 이 표에 자동으로 채워집니다.',
  },
  {
    id: 'reminders', icon: BellRing, title: '미납 자동 안내 설정',
    summary: '납부기한이 지나면 정한 일정에 따라 세입자에게 회사 이름으로 안내가 나갑니다. (프로)',
    steps: ['대시보드에서 미납 자동 안내를 엽니다.', '세입자에게 보일 보낸사람 이름과 답장 받을 이메일을 확인합니다.', '기한 후 며칠째에 1·2차·최종 안내를 보낼지 정합니다.', '납부일 전 안내와 연체 이자도 같은 화면에서 설정합니다.'],
    tip: '밤 9시부터 아침 8시까지는 보내지 않고, 입금이 확인되면 다음 안내는 보내지 않습니다.',
  },
  {
    id: 'tenant-portal', icon: Smartphone, title: '세입자 포털 (휴대폰)', phone: true,
    summary: '세입자는 휴대폰으로 납부 내역과 고지서, 임대인 공지를 보고 사진을 붙여 수리를 요청합니다.',
    steps: ['계약 상세에서 세입자 계정을 발급해 전달합니다.', '세입자는 /tenant 주소로 로그인해 납부 내역과 고지서를 확인합니다.', '임대인 공지는 제목을 눌러 펼쳐 봅니다.', '수리 요청에 제목·내용과 사진을 붙여 등록하면 임대인 화면에 바로 접수됩니다.'],
  },
  {
    id: 'team', icon: UsersRound, title: '팀원 등록과 역할',
    summary: '직원 이메일만 등록하면 직원이 로그인할 때 자동으로 팀원이 됩니다.',
    steps: ['대시보드에서 팀원 관리를 엽니다.', '직원이 가입한(또는 가입할) 이메일을 입력합니다.', '역할을 고릅니다: 관리자·수납 담당·경리·조회 전용.', '추가하면 직원 화면에는 역할에 맞는 메뉴만 보입니다.'],
    tip: '프로 요금제에서는 팀원마다 담당 건물을 정할 수 있습니다.',
  },
  {
    id: 'settlements', icon: Calculator, title: '정산과 보고서',
    summary: '월별·연도별 수납과 지출, 상가 부가세·간주임대료 자료를 한 화면에서 봅니다.',
    steps: ['정산 메뉴에서 일자별·월별·연도별을 고릅니다.', '건물을 골라 건물별로도 볼 수 있습니다.', '부가세·분기에서 과세 계약의 공급가액·세액과 간주임대료를 확인합니다. (프로)', '엑셀·PDF로 내려받아 세무사에게 전달합니다.'],
  },
];

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** GIF처럼 화면에 보이면 저절로 반복 재생되는 녹화 영상. 누르면 멈추고 다시 누르면 재생한다. */
function GuideVideo({ chapter }: { chapter: Chapter }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [userPaused, setUserPaused] = useState(() => reducedMotion());

  useEffect(() => {
    const element = video.current;
    if (!element || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !userPaused) void element.play().catch(() => undefined);
      else element.pause();
    }, { threshold: 0.35 });
    observer.observe(element);
    return () => observer.disconnect();
  }, [userPaused]);

  function toggle() {
    const element = video.current;
    if (!element) return;
    if (element.paused) { setUserPaused(false); void element.play().catch(() => undefined); }
    else { setUserPaused(true); element.pause(); }
  }

  return (
    <div className={`relative mx-auto overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 shadow-[0_18px_50px_rgba(16,35,58,0.14)] ${chapter.phone ? 'max-w-[20rem]' : 'w-full'}`}>
      <div className="flex items-center gap-1.5 border-b border-slate-200 bg-white px-3 py-2" aria-hidden="true">
        <span className="size-2.5 rounded-full bg-rose-400" /><span className="size-2.5 rounded-full bg-amber-400" /><span className="size-2.5 rounded-full bg-emerald-400" />
        <span className="ml-2 truncate text-xs text-slate-400">housemanager · {chapter.title}</span>
      </div>
      <video ref={video} className="block h-auto w-full" src={`/guide/${chapter.id}.mp4`} poster={`/guide/${chapter.id}.webp`}
        muted loop playsInline preload="none" aria-label={`${chapter.title} 따라하기 화면 녹화`}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      <button type="button" onClick={toggle}
        className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-full bg-slate-900/80 px-3 py-1.5 text-xs font-bold text-white backdrop-blur hover:bg-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#26907c]">
        {playing ? <><Pause size={13} aria-hidden="true" /> 멈춤</> : <><Play size={13} aria-hidden="true" /> 재생</>}
      </button>
    </div>
  );
}

export function GuidePage({ signedIn }: { signedIn: boolean }) {
  return (
    <main id="content" tabIndex={-1} className="bg-[#fbfcfa]">
      <section className="bg-[#0f2a33] text-white">
        <div className={`${container} py-12 sm:py-16`}>
          <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm font-semibold text-[#a5ecd7]">
            <BookOpen size={15} aria-hidden="true" /> 사용설명서
          </p>
          <h1 className="mt-4 break-keep text-4xl font-extrabold tracking-tight sm:text-5xl">화면을 보며 따라 하세요</h1>
          <p className="mt-4 max-w-2xl break-keep leading-relaxed text-slate-200">
            실제 하우스매니저 화면을 녹화했습니다. 각 장의 화면이 저절로 움직이며 어디를 누르고 무엇을 입력하는지 보여 줍니다. 처음이라면 1장부터 차례로 따라 해 보세요.
          </p>
          <nav aria-label="사용설명서 목차" className="mt-8 flex flex-wrap gap-2">
            {chapters.map((chapter, index) => (
              <a key={chapter.id} href={`#guide-${chapter.id}`}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3.5 text-sm font-semibold text-white hover:bg-white/15">
                <span className="text-[#7cdbc2]">{index + 1}</span> {chapter.title}
              </a>
            ))}
          </nav>
        </div>
      </section>

      <div className={`${container} space-y-16 py-14 sm:space-y-24 sm:py-20`}>
        {chapters.map((chapter, index) => (
          <section key={chapter.id} id={`guide-${chapter.id}`} aria-labelledby={`guide-${chapter.id}-title`}
            className="grid scroll-mt-6 items-start gap-8 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1.35fr)] lg:gap-12">
            <div className="lg:sticky lg:top-8">
              <p className="flex items-center gap-2 text-sm font-extrabold text-[#26907c]">
                <span className="grid size-9 place-items-center rounded-xl bg-[#e5f3ef] text-[#14685f]"><chapter.icon size={18} aria-hidden="true" /></span>
                {index + 1}장
              </p>
              <h2 id={`guide-${chapter.id}-title`} className="mt-3 break-keep text-2xl font-extrabold tracking-tight text-[#10233a] sm:text-3xl">{chapter.title}</h2>
              <p className="mt-3 break-keep leading-relaxed text-slate-600">{chapter.summary}</p>
              <ol className="mt-5 space-y-3">
                {chapter.steps.map((step, stepIndex) => (
                  <li key={step} className="flex gap-3 break-keep text-sm leading-relaxed text-slate-700">
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#10233a] text-xs font-bold text-white" aria-hidden="true">{stepIndex + 1}</span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
              {chapter.tip && <p className="mt-5 break-keep rounded-xl bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-900"><strong>팁 </strong>{chapter.tip}</p>}
            </div>
            <GuideVideo chapter={chapter} />
          </section>
        ))}
      </div>

      <section className="bg-[#0f2a33] text-white">
        <div className={`${container} flex flex-wrap items-center justify-between gap-6 py-12`}>
          <div>
            <h2 className="text-2xl font-extrabold tracking-tight">직접 해 보세요</h2>
            <p className="mt-2 break-keep text-slate-200">가입하면 스타터 요금제를 3개월 무료로 쓰고, 체험 중에는 프로 기능도 모두 써 볼 수 있습니다.</p>
          </div>
          <a href={signedIn ? '/app' : '/signup'} className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#a5ecd7] px-6 font-extrabold text-[#09242b] hover:bg-[#c9f7e9]">
            {signedIn ? '관리 화면으로' : '3개월 무료로 시작하기'} <ArrowRight size={17} aria-hidden="true" />
          </a>
        </div>
      </section>
    </main>
  );
}
