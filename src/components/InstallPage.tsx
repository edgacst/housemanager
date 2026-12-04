import { useState } from 'react';
import { ArrowDownToLine, BellRing, CheckCircle2, ExternalLink, MoreVertical, Share, Smartphone, SquarePlus, Undo2, Zap } from 'lucide-react';
import { detectInstallPlatform, openOutsideKakao, useInstallPrompt, type InstallPlatform } from '@/lib/appInstall';

const steps: Record<'android' | 'samsung' | 'ios' | 'desktop', { title: string; items: { icon: typeof Share; text: string }[] }> = {
  android: {
    title: '안드로이드 (크롬)',
    items: [
      { icon: Smartphone, text: '크롬에서 houserent365.com 을 엽니다.' },
      { icon: MoreVertical, text: '오른쪽 위 ⋮ 메뉴를 누릅니다.' },
      { icon: ArrowDownToLine, text: '‘앱 설치’ 또는 ‘홈 화면에 추가’ → ‘설치’를 누릅니다.' },
      { icon: CheckCircle2, text: '홈 화면의 하우스매니저 아이콘으로 엽니다.' },
    ],
  },
  samsung: {
    title: '갤럭시 (삼성 인터넷)',
    items: [
      { icon: Smartphone, text: '삼성 인터넷에서 houserent365.com 을 엽니다.' },
      { icon: MoreVertical, text: '아래쪽 ≡ 메뉴를 누릅니다.' },
      { icon: SquarePlus, text: '‘현재 페이지 추가’ → ‘홈 화면’을 누릅니다.' },
      { icon: CheckCircle2, text: '알림까지 쓰려면 크롬으로 설치하는 것을 권장합니다.' },
    ],
  },
  ios: {
    title: '아이폰 (사파리)',
    items: [
      { icon: Smartphone, text: '사파리에서 houserent365.com 을 엽니다.' },
      { icon: Share, text: '아래쪽 공유 버튼(네모에 위쪽 화살표)을 누릅니다.' },
      { icon: SquarePlus, text: '‘홈 화면에 추가’ → 오른쪽 위 ‘추가’를 누릅니다.' },
      { icon: CheckCircle2, text: '홈 화면 아이콘으로 열어야 알림을 켤 수 있습니다 (iOS 16.4 이상).' },
    ],
  },
  desktop: {
    title: 'PC (크롬·엣지)',
    items: [
      { icon: Smartphone, text: '크롬이나 엣지에서 houserent365.com 을 엽니다.' },
      { icon: ArrowDownToLine, text: '주소창 오른쪽의 설치 아이콘(모니터에 화살표)을 누릅니다.' },
      { icon: CheckCircle2, text: '바탕화면·작업 표시줄에서 프로그램처럼 엽니다.' },
    ],
  },
};

const benefits = [
  { icon: Zap, title: '아이콘 한 번에 실행', text: '주소를 입력하거나 즐겨찾기를 찾을 필요 없이 바로 엽니다.' },
  { icon: BellRing, title: '휴대폰 알림', text: '세입자 문의, 수리 요청, 미납 안내 결과를 알림으로 받습니다.' },
  { icon: Undo2, title: '앱처럼 편한 화면', text: '주소창 없이 전체 화면으로, 뒤로 가기도 앱처럼 동작합니다.' },
  { icon: CheckCircle2, title: '항상 최신 버전', text: '스토어 업데이트 없이 새 기능이 바로 반영됩니다. 용량도 거의 차지하지 않습니다.' },
];

function platformKey(platform: InstallPlatform): keyof typeof steps {
  if (platform === 'ios' || platform === 'ios-other') return 'ios';
  if (platform === 'samsung') return 'samsung';
  if (platform === 'desktop') return 'desktop';
  return 'android';
}

/** 앱 설치 안내 (/install): 기기를 알아보고 맞는 방법을 먼저 보여 준다. */
export function InstallPage() {
  const [platform] = useState(detectInstallPlatform);
  const { available, install } = useInstallPrompt();
  const [result, setResult] = useState('');
  const first = platformKey(platform);
  const order = [first, ...(['android', 'ios', 'samsung', 'desktop'] as const).filter((key) => key !== first)];

  async function installNow() {
    const accepted = await install();
    setResult(accepted ? '설치했습니다. 홈 화면의 하우스매니저 아이콘으로 열어 주세요.' : '설치를 취소했습니다. 언제든 다시 누를 수 있습니다.');
  }

  return (
    <main id="content" tabIndex={-1}>
      <div className="bg-gradient-to-br from-[#07182d] via-[#0e2b44] to-[#15546a] text-white">
        <div className="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
          <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl">휴대폰 앱 설치</h1>
          <p className="mt-3 break-keep text-slate-100">스토어에서 내려받을 필요 없이, 사이트에서 바로 휴대폰 홈 화면에 설치합니다. 1분이면 됩니다.</p>

          <div className="mt-6 max-w-xl rounded-2xl bg-white/10 p-4 ring-1 ring-white/20 sm:p-5">
            {platform === 'installed' && <p className="flex items-center gap-2 font-semibold"><CheckCircle2 size={20} aria-hidden="true" className="text-[#79ebde]" /> 이미 앱으로 실행 중입니다.</p>}
            {platform === 'kakao' && <>
              <p className="break-keep font-semibold">카카오톡 안에서는 설치할 수 없습니다.</p>
              <p className="mt-1 break-keep text-sm text-slate-200">아래 버튼으로 크롬(아이폰은 사파리)에서 다시 연 뒤 설치해 주세요.</p>
              <button type="button" onClick={() => openOutsideKakao()} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#79ebde] px-4 font-bold text-[#09242b]">
                <ExternalLink size={17} aria-hidden="true" /> 다른 브라우저로 열기</button>
            </>}
            {platform === 'inapp' && <>
              <p className="break-keep font-semibold">지금은 다른 앱 안의 브라우저로 보고 계십니다.</p>
              <p className="mt-1 break-keep text-sm text-slate-200">메뉴의 ‘다른 브라우저로 열기’로 크롬(아이폰은 사파리)에서 연 뒤 설치해야 알림과 뒤로 가기가 제대로 동작합니다.</p>
            </>}
            {platform === 'ios-other' && <p className="break-keep text-sm">아이폰은 <b>사파리</b>에서만 홈 화면에 설치할 수 있습니다. 사파리로 houserent365.com 을 열어 주세요.</p>}
            {(platform === 'android' || platform === 'samsung' || platform === 'desktop') && (available ? <>
              <p className="break-keep font-semibold">이 기기에 바로 설치할 수 있습니다.</p>
              <button type="button" onClick={() => void installNow()} className="mt-3 inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#79ebde] px-5 text-base font-bold text-[#09242b] hover:bg-[#a0f3e9]">
                <ArrowDownToLine size={19} aria-hidden="true" /> 하우스매니저 앱 설치</button>
            </> : <p className="break-keep text-sm">아래 <b>{steps[first].title}</b> 순서대로 설치해 주세요. 이미 설치했다면 홈 화면 아이콘으로 열면 됩니다.</p>)}
            {platform === 'ios' && <p className="break-keep text-sm">아래 <b>아이폰 (사파리)</b> 순서대로 홈 화면에 추가해 주세요.</p>}
            {result && <p role="status" className="mt-2 text-sm text-[#bff7f0]">{result}</p>}
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-5xl space-y-10 px-5 py-8 sm:px-8 sm:py-12">
        <section aria-labelledby="install-steps">
          <h2 id="install-steps" className="text-xl font-bold tracking-tight text-[#10233a] sm:text-2xl">설치 방법</h2>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {order.map((key, index) => (
              <section key={key} data-tone={index === 0 ? 'mint' : 'sky'} className="tinted-card rounded-2xl p-5" aria-label={steps[key].title}>
                <h3 className="flex items-center gap-2 font-bold text-[#10233a]">
                  {steps[key].title}{index === 0 && <span className="rounded-full bg-[#14655f] px-2 py-0.5 text-xs font-bold text-white">내 기기</span>}
                </h3>
                <ol className="mt-3 space-y-2.5">
                  {steps[key].items.map((item, step) => (
                    <li key={step} className="flex gap-3 text-sm leading-relaxed text-slate-700">
                      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-white text-xs font-bold text-[#14655f] ring-1 ring-slate-200">{step + 1}</span>
                      <span className="break-keep pt-0.5">{item.text}</span>
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
        </section>

        <section aria-labelledby="install-benefits">
          <h2 id="install-benefits" className="text-xl font-bold tracking-tight text-[#10233a] sm:text-2xl">앱으로 설치하면</h2>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {benefits.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-3 rounded-2xl border border-slate-200 bg-white p-4">
                <Icon size={22} aria-hidden="true" className="mt-0.5 shrink-0 text-[#14655f]" />
                <span><b className="text-[#10233a]">{title}</b><span className="mt-0.5 block break-keep text-sm text-slate-600">{text}</span></span>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="install-after" className="rounded-2xl bg-slate-50 p-5">
          <h2 id="install-after" className="font-bold text-[#10233a]">설치한 뒤 알림 켜기</h2>
          <p className="mt-2 break-keep text-sm leading-relaxed text-slate-700">
            앱을 열고 로그인한 뒤 대시보드의 <b>알림</b> 버튼 → <b>알림 켜기</b>를 누르고, 휴대폰이 묻는 알림 권한을 <b>허용</b>해 주세요.
            세입자는 세입자 포털(houserent365.com/tenant)에서 같은 방법으로 설치할 수 있습니다.
          </p>
          <p className="mt-2 break-keep text-xs text-slate-500">카카오톡·네이버·밴드 앱 안에서 연 화면이나 다른 회사가 만든 앱으로 감싼 화면에서는 알림이 오지 않고 뒤로 가기가 앱을 닫을 수 있습니다.</p>
        </section>
      </div>
    </main>
  );
}
