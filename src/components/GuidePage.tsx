import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight, BellRing, BookOpen, FileSpreadsheet, Building2, Calculator, CreditCard, DatabaseBackup, DoorOpen, FileSignature, FileText, Gauge, KeyRound,
  Maximize2, Megaphone, Pause, Play, ReceiptText, RefreshCw, Smartphone, UserPlus, UsersRound, Wallet, Wrench, X, type LucideIcon,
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
  /** 요금제 표시 (프로·엔터프라이즈 기능) */
  plan?: string;
}

interface Part { title: string; chapters: Chapter[] }

/** 영상은 scripts/record-guide.mjs로 실제 화면을 녹화해 public/guide/<id>.mp4 로 만든다. */
const parts: Part[] = [
  {
    title: '시작하기',
    chapters: [
      {
        id: 'signup', icon: UserPlus, title: '회원가입',
        summary: '개인회원 또는 사업자 회원으로 가입하면 스타터 요금제를 3개월 무료로 쓰고, 체험 중에는 프로 기능도 쓸 수 있습니다.',
        steps: ['오른쪽 위 회원가입을 누릅니다.', '회원 유형(개인회원·사업자 회원)을 고릅니다.', '이메일·비밀번호·전화번호를 입력합니다. 사업자 회원은 회사명과 사업자등록번호도 입력합니다.', '회원가입을 누르고 메일로 온 인증 링크를 열면 로그인할 수 있습니다.'],
        tip: '고지서와 안내 메일은 가입할 때 입력한 회사 이름으로 나갑니다.',
      },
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
        tip: '이메일을 입력해 두면 고지서와 안내가 세입자에게 메일로 갑니다. 상가는 부가세를 과세로 고르세요.',
      },
      {
        id: 'contract-files', icon: FileText, title: '계약서 파일 첨부와 공유',
        summary: '계약서 PDF나 사진을 계약에 보관하고, 원하면 세입자 포털에 공유합니다.',
        steps: ['계약 메뉴에서 계약을 엽니다.', '계약서 파일을 펼치고 PDF나 사진을 고릅니다.', '첨부 저장을 누르면 계약서 버전으로 보관됩니다.', '세입자에게 공유를 누르면 세입자가 포털에서 내려받을 수 있습니다.'],
        tip: '새 계약서를 올리면 버전이 늘어나고 예전 파일도 그대로 남습니다.',
      },
      {
        id: 'tenant-account', icon: KeyRound, title: '세입자 계정 발급',
        summary: '세입자가 따로 가입하지 않아도 임대인이 계정을 만들어 전달할 수 있습니다.',
        steps: ['계약 메뉴에서 세입자 계약을 엽니다.', '세입자 계정 발급 탭을 누릅니다.', '세입자 계정 자동 발급을 누르면 아이디와 비밀번호가 만들어집니다.', '로그인 정보 복사로 문자·카카오톡에 붙여 전달합니다.'],
        tip: '비밀번호를 잊었다고 하면 같은 화면에서 새 비밀번호를 다시 발급합니다.',
      },
    ],
  },
  {
    title: '다른 서비스에서 옮겨오기',
    chapters: [
      {
        id: 'import', icon: FileSpreadsheet, title: '엑셀로 건물·호실·계약 가져오기',
        summary: '쓰던 임대관리 서비스나 엑셀에서 내려받은 파일을 그대로 올려 건물·호실·계약을 한 번에 등록합니다. 양식이 달라도 괜찮습니다.',
        steps: [
          '대시보드에서 엑셀 가져오기를 엽니다.',
          '엑셀(.xlsx)이나 CSV 파일을 올립니다. 위쪽에 회사명·날짜 줄이 있어도 제목 줄을 알아서 찾습니다.',
          '열 이름(호수·임차인·월차임·만기일…)을 보고 자동으로 짝짓습니다. 틀린 열만 고치세요.',
          '미리보기에서 금액(1,000만·55만)과 날짜를 정리해 보여 주고, 오류 줄(날짜가 거꾸로, 같은 호실·기간 중복 등)은 빼고 가져옵니다.',
          '가져오기를 누르면 한 번에 등록됩니다. 세입자 칸이 빈 줄은 공실 호실로만 등록됩니다.',
        ],
        tip: '한 번에 3,000줄까지 올릴 수 있고 요금제의 건물·호실 한도는 지켜집니다. 잘못 올렸으면 24시간 안에 되돌리기로 한 번에 지울 수 있습니다. 같은 양식을 자주 쓰면 내 양식으로 저장하거나 공식 양식으로 등록을 요청하세요.',
      },
      {
        id: 'import-payments', icon: Wallet, title: '엑셀로 수납 내역 가져오기',
        summary: '계약을 등록한 뒤, 지난 달들의 입금 기록을 엑셀로 한 번에 옮겨 미납 이력과 정산을 이어 갑니다.',
        steps: [
          '엑셀 가져오기에서 "2. 수납 내역" 탭을 고릅니다.',
          '한 줄에 입금 한 건(납부 월·입금일·입금액)인 표나, 한 줄에 세입자 하나·열마다 1월·2월… 금액이 있는 장부를 올립니다.',
          '건물·호실과 납부 월로 그 달의 계약을 찾아 연결합니다.',
          '서버에서 미리 넣어 보고 청구액보다 많은 입금 같은 문제를 줄마다 알려 줍니다. 오류 줄은 빼고 가져옵니다.',
        ],
        tip: '직접 입금을 기록할 때와 똑같이 처리되어 완납·일부 납부, 미납 목록, 정산, 세입자 포털에 바로 반영됩니다. 한 번에 5,000건까지 올릴 수 있습니다.',
      },
    ],
  },
  {
    title: '매달 하는 일',
    chapters: [
      {
        id: 'fee-notices', icon: ReceiptText, title: '관리비 고지서 발행',
        summary: '건물별 관리비 항목표를 한 번 만들어 두면 매달 여러 호실 고지서를 한 표에서 발행합니다.',
        steps: ['대시보드에서 관리비 고지서를 엽니다.', '건물을 고르고 항목 추가로 관리비 항목표를 만듭니다 (고정·균등·면적·사용량 배분).', '건물 전체 요금과 호실별 검침값을 입력하면 사용량대로 나눠 계산됩니다.', '확인 후 발행하면 세입자 포털과 알림으로 전달됩니다.'],
      },
      {
        id: 'meters', icon: Gauge, title: '휴대폰 검침', phone: true, plan: '엔터프라이즈',
        summary: '호실을 돌며 휴대폰으로 계량기 숫자를 입력하면 바로 저장되고, 고지서 발행에 자동으로 채워집니다.',
        steps: ['대시보드에서 휴대폰 검침을 엽니다.', '건물과 검침 월을 고릅니다.', '호실마다 계량기 숫자를 입력합니다. Enter를 누르면 다음 호실로 넘어갑니다.', '카메라 버튼으로 계량기 사진을 함께 남깁니다.'],
        tip: '지난 검침보다 작은 값을 넣으면 경고가 나옵니다. 사용량도 바로 계산해 보여 줍니다.',
      },
      {
        id: 'payments', icon: Wallet, title: '월세 입금 기록',
        summary: '통장에 들어온 금액을 기록하면 미납 목록과 정산에 바로 반영됩니다.',
        steps: ['미납 메뉴에서 월별 미납 또는 누적 미납을 봅니다.', '입금된 세입자를 펼쳐 납부 처리를 누릅니다.', '실제 입금 금액과 입금일을 입력하고 입금 추가를 누릅니다.'],
        tip: '나눠서 들어온 입금은 건마다 따로 기록합니다. 남은 금액은 자동으로 계산됩니다.',
      },
      {
        id: 'reminders', icon: BellRing, title: '미납 자동 안내 설정', plan: '프로',
        summary: '납부기한이 지나면 정한 일정에 따라 세입자에게 회사 이름으로 안내가 나갑니다.',
        steps: ['대시보드에서 미납 자동 안내를 엽니다.', '세입자에게 보일 보낸사람 이름과 답장 받을 이메일을 확인합니다.', '기한 후 며칠째에 1·2차·최종 안내를 보낼지 정합니다.', '납부일 전 안내와 연체 이자도 같은 화면에서 설정합니다.'],
        tip: '밤 9시부터 아침 8시까지는 보내지 않고, 입금이 확인되면 다음 안내는 보내지 않습니다.',
      },
    ],
  },
  {
    title: '세입자 응대',
    chapters: [
      {
        id: 'tenant-portal', icon: Smartphone, title: '세입자 포털 (세입자 화면)', phone: true,
        summary: '세입자는 휴대폰으로 납부 내역과 고지서, 임대인 공지를 보고 사진을 붙여 수리를 요청합니다.',
        steps: ['세입자는 /tenant 주소로 로그인합니다.', '납부 내역과 고지서를 확인합니다.', '임대인 공지는 제목을 눌러 펼쳐 봅니다.', '수리 요청에 제목·내용과 사진을 붙여 등록합니다.'],
      },
      {
        id: 'tenant-notices', icon: Megaphone, title: '세입자 공지 올리기',
        summary: '단수·소독·공사처럼 세입자가 알아야 할 내용을 건물별로 알립니다.',
        steps: ['대시보드에서 세입자 공지를 엽니다.', '공지를 받을 건물(또는 모든 건물)을 고릅니다.', '제목과 내용을 적고 공지 올리기를 누릅니다.', '세입자 포털에 표시되고, 알림을 켠 세입자에게 알림이 갑니다.'],
      },
      {
        id: 'repairs', icon: Wrench, title: '수리 요청 처리',
        summary: '세입자가 올린 수리 요청을 확인하고 처리 상태를 바꾸면 세입자에게도 보입니다.',
        steps: ['대시보드의 수리 내역에서 접수된 요청을 봅니다.', '계약을 열고 세입자 수리 요청을 펼칩니다.', '처리 상태를 접수 → 처리 중 → 완료로 바꿉니다.'],
        tip: '수리비는 지출로 기록해 두면 정산과 보증금 정산에서 불러올 수 있습니다.',
      },
    ],
  },
  {
    title: '돈 관리',
    chapters: [
      {
        id: 'expenses', icon: CreditCard, title: '지출 기록과 증빙 첨부',
        summary: '수리비·관리비 같은 지출과 영수증을 함께 기록하면 월말 정산이 바로 끝납니다.',
        steps: ['대시보드의 지출 내역을 엽니다.', '지출 등록을 누르고 건물·분류·금액·메모를 입력합니다.', '영수증 사진이나 PDF를 증빙 파일로 붙입니다.', '저장하면 정산과 순수익 계산에 반영됩니다.'],
        tip: '영수증 사진은 자동으로 줄여서 저장되어 저장 공간을 아낍니다.',
      },
      {
        id: 'settlements', icon: Calculator, title: '정산과 보고서',
        summary: '월별·연도별 수납과 지출, 상가 부가세·간주임대료 자료를 한 화면에서 봅니다.',
        steps: ['정산 메뉴에서 일자별·월별·연도별을 고릅니다.', '건물을 골라 건물별로도 볼 수 있습니다.', '부가세·분기에서 과세 계약의 공급가액·세액과 간주임대료를 확인합니다. (프로)', '엑셀·PDF로 내려받아 세무사에게 전달합니다.'],
      },
    ],
  },
  {
    title: '계약 마무리',
    chapters: [
      {
        id: 'renewal', icon: RefreshCw, title: '계약 만료와 갱신',
        summary: '만료가 다가오는 계약을 확인하고, 새 조건으로 갱신하면 이력이 남습니다.',
        steps: ['만료예정 메뉴에서 곧 끝나는 계약을 확인합니다.', '계약을 열고 계약 갱신을 누릅니다.', '새 종료일과 새 보증금·월세·관리비를 입력합니다.', '갱신 저장을 누르면 새 조건으로 청구되고 예전 조건은 갱신 이력에 남습니다.'],
      },
      {
        id: 'move-out', icon: DoorOpen, title: '퇴거와 보증금 정산',
        summary: '퇴거 체크리스트를 확인하고, 미납액·수리비를 공제해 돌려줄 보증금을 계산합니다.',
        steps: ['계약을 열고 입주·퇴거 및 보증금 정산을 펼칩니다.', '퇴거 체크리스트(원상복구·열쇠 회수·최종 검침)를 확인합니다.', '미납액 불러오기와 수리비 선택으로 공제할 금액을 채웁니다.', '돌려줄 보증금을 확인하고 정산서를 인쇄하거나 PDF로 저장합니다.'],
      },
    ],
  },
  {
    title: '운영과 관리',
    chapters: [
      {
        id: 'team', icon: UsersRound, title: '팀원 등록과 역할',
        summary: '직원 이메일만 등록하면 직원이 로그인할 때 자동으로 팀원이 됩니다.',
        steps: ['대시보드에서 팀원 관리를 엽니다.', '직원이 가입한(또는 가입할) 이메일을 입력합니다.', '역할을 고릅니다: 관리자·수납 담당·경리·조회 전용.', '추가하면 직원 화면에는 역할에 맞는 메뉴만 보입니다.'],
        tip: '프로 요금제에서는 팀원마다 담당 건물을 정할 수 있습니다.',
      },
      {
        id: 'backup', icon: DatabaseBackup, title: '백업과 PC 알림',
        summary: '내 임대 자료를 ZIP으로 PC에 보관하고, PC 알림으로 할 일을 바로 받습니다.',
        steps: ['대시보드의 PC 알림을 눌러 이 기기의 알림을 켭니다.', '운영 도구를 엽니다.', '내 백업 다운로드를 누르면 계약서까지 ZIP 파일 하나로 저장됩니다.', '필요할 때 복원하기로 빠진 기록을 되살립니다.'],
      },
      {
        id: 'plans', icon: CreditCard, title: '요금제와 구독 신청',
        summary: '현재 요금제와 사용량을 확인하고, 필요하면 구독을 신청합니다.',
        steps: ['대시보드에서 현재 요금제·사용량·체험 종료일을 확인합니다.', '요금제 페이지에서 플랜을 비교합니다.', '이 플랜 구독하기를 누르고 연락처를 남깁니다.', '담당자가 결제 방법을 안내하고, 결제가 확인되면 요금제가 적용됩니다.'],
        tip: '결제 후 10일 이내에는 전액 환불됩니다.',
      },
    ],
  },
];

const chapters = parts.flatMap((part) => part.chapters);
const chapterNumber = new Map(chapters.map((chapter, index) => [chapter.id, index + 1]));
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 크게 보기: 화면 가득 영상을 띄운다. 재생 막대로 원하는 장면을 찾아볼 수 있고, Esc나 바깥을 누르면 닫힌다. */
function VideoZoom({ chapter, onClose }: { chapter: Chapter; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    close.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="guide-zoom-title" className="fixed inset-0 z-50 flex flex-col bg-slate-950/90 p-3 backdrop-blur-sm sm:p-6"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="mx-auto flex w-full max-w-[90rem] items-center justify-between gap-3 pb-3 text-white">
        <h2 id="guide-zoom-title" className="truncate text-base font-bold sm:text-lg">{chapterNumber.get(chapter.id)}장 · {chapter.title}</h2>
        <button ref={close} type="button" onClick={onClose} aria-label="크게 보기 닫기"
          className="grid size-10 shrink-0 place-items-center rounded-full bg-white/10 hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#7cdbc2]">
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
        <video className="max-h-full max-w-full rounded-xl bg-black shadow-2xl" src={`/guide/${chapter.id}.mp4`} poster={`/guide/${chapter.id}.webp`}
          controls autoPlay={!reducedMotion()} muted loop playsInline aria-label={`${chapter.title} 따라하기 화면 녹화 (크게 보기)`} />
      </div>
      <p className="pt-3 text-center text-xs text-slate-300">재생 막대로 원하는 장면을 찾아볼 수 있습니다 · Esc 또는 바깥을 누르면 닫힙니다</p>
    </div>
  );
}

/** GIF처럼 화면에 보이면 저절로 반복 재생되는 녹화 영상. 영상을 누르면 크게 본다. */
function GuideVideo({ chapter }: { chapter: Chapter }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [userPaused, setUserPaused] = useState(() => reducedMotion());
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    const element = video.current;
    if (!element || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !userPaused && !zoomed) void element.play().catch(() => undefined);
      else element.pause();
    }, { threshold: 0.35 });
    observer.observe(element);
    return () => observer.disconnect();
  }, [userPaused, zoomed]);

  function toggle() {
    const element = video.current;
    if (!element) return;
    if (element.paused) { setUserPaused(false); void element.play().catch(() => undefined); }
    else { setUserPaused(true); element.pause(); }
  }

  const control = 'inline-flex items-center gap-1.5 rounded-full bg-slate-900/80 px-3 py-1.5 text-xs font-bold text-white backdrop-blur hover:bg-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#26907c]';
  return (
    <div className={`relative mx-auto overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 shadow-[0_18px_50px_rgba(16,35,58,0.14)] ${chapter.phone ? 'max-w-[20rem]' : 'w-full'}`}>
      <div className="flex items-center gap-1.5 border-b border-slate-200 bg-white px-3 py-2" aria-hidden="true">
        <span className="size-2.5 rounded-full bg-rose-400" /><span className="size-2.5 rounded-full bg-amber-400" /><span className="size-2.5 rounded-full bg-emerald-400" />
        <span className="ml-2 truncate text-xs text-slate-400">하우스매니저 · {chapter.title}</span>
      </div>
      <button type="button" className="block w-full cursor-zoom-in" onClick={() => { video.current?.pause(); setZoomed(true); }} aria-label={`${chapter.title} 영상 크게 보기`}>
        <video ref={video} className="block h-auto w-full" src={`/guide/${chapter.id}.mp4`} poster={`/guide/${chapter.id}.webp`}
          muted loop playsInline preload="none" aria-hidden="true"
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      </button>
      <div className="absolute bottom-3 right-3 flex gap-2">
        <button type="button" onClick={() => { video.current?.pause(); setZoomed(true); }} className={control}>
          <Maximize2 size={13} aria-hidden="true" /> 크게 보기
        </button>
        <button type="button" onClick={toggle} className={control}>
          {playing ? <><Pause size={13} aria-hidden="true" /> 멈춤</> : <><Play size={13} aria-hidden="true" /> 재생</>}
        </button>
      </div>
      {zoomed && <VideoZoom chapter={chapter} onClose={() => setZoomed(false)} />}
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
            실제 하우스매니저 화면을 녹화했습니다. 각 장의 화면이 저절로 움직이며 어디를 누르고 무엇을 입력하는지 보여 줍니다.
            영상을 누르면 크게 볼 수 있습니다. 처음이라면 1장부터 차례로 따라 해 보세요.
          </p>
          <nav aria-label="사용설명서 목차" className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {parts.map((part) => (
              <div key={part.title}>
                <p className="text-xs font-bold text-[#7cdbc2]">{part.title}</p>
                <ul className="mt-2 space-y-1">
                  {part.chapters.map((chapter) => (
                    <li key={chapter.id}>
                      <a href={`#guide-${chapter.id}`} className="flex min-h-9 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-white hover:bg-white/10">
                        <span className="w-6 text-right tabular-nums text-[#7cdbc2]">{chapterNumber.get(chapter.id)}</span> {chapter.title}
                        {chapter.plan && <span className="rounded bg-white/15 px-1.5 py-0.5 text-[0.65rem] font-bold">{chapter.plan}</span>}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
      </section>

      <div className={`${container} py-14 sm:py-20`}>
        {parts.map((part) => (
          <div key={part.title} className="mb-16 sm:mb-24">
            <h2 className="mb-10 flex items-center gap-3 text-sm font-extrabold text-[#26907c] after:h-px after:flex-1 after:bg-[#d5e5df]">{part.title}</h2>
            <div className="space-y-16 sm:space-y-24">
              {part.chapters.map((chapter) => (
                <section key={chapter.id} id={`guide-${chapter.id}`} aria-labelledby={`guide-${chapter.id}-title`}
                  className="grid scroll-mt-6 items-start gap-8 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1.35fr)] lg:gap-12">
                  <div className="lg:sticky lg:top-8">
                    <p className="flex items-center gap-2 text-sm font-extrabold text-[#26907c]">
                      <span className="grid size-9 place-items-center rounded-xl bg-[#e5f3ef] text-[#14685f]"><chapter.icon size={18} aria-hidden="true" /></span>
                      {chapterNumber.get(chapter.id)}장
                      {chapter.plan && <span className="rounded-md bg-[#10233a] px-2 py-0.5 text-xs font-bold text-white">{chapter.plan}</span>}
                    </p>
                    <h3 id={`guide-${chapter.id}-title`} className="mt-3 break-keep text-2xl font-extrabold tracking-tight text-[#10233a] sm:text-3xl">{chapter.title}</h3>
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
          </div>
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
