import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

const scriptPattern = /<script[^>]+type="module"[^>]+src="([^"]+)"/;

/** 지금 화면을 만든 스크립트 주소 (빌드할 때마다 바뀐다). 개발 서버에서는 null */
function currentScript() {
  const script = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  return script ? new URL(script.src).pathname : null;
}

/**
 * 새 버전 안내: 홈 화면에 설치한 앱은 당겨서 새로고침이 없어 옛 화면이 계속 남을 수 있다.
 * 앱으로 돌아올 때와 10분마다 서버의 최신 화면을 확인하고, 바뀌었으면 아래쪽에 새로고침 버튼을 띄운다.
 */
export function UpdateBanner() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const mine = currentScript();
    if (!mine) return;
    let stopped = false;
    async function check() {
      if (stopped || document.visibilityState !== 'visible') return;
      try {
        const response = await fetch('/', { cache: 'no-store', headers: { Accept: 'text/html' } });
        if (!response.ok) return;
        const latest = scriptPattern.exec(await response.text())?.[1];
        if (latest && latest !== mine && !stopped) setReady(true);
      } catch {
        // 오프라인이면 다음에 다시 확인한다.
      }
    }
    const timer = window.setInterval(() => void check(), 10 * 60_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    void check();
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);

  if (!ready) return null;
  return (
    <div role="status" className="fixed inset-x-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[80] mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-sm text-white shadow-2xl sm:bottom-6 print:hidden">
      <span className="min-w-0 flex-1 break-keep">하우스매니저가 업데이트됐습니다.</span>
      <button type="button" onClick={() => window.location.reload()}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#79ebde] px-3 py-2 font-bold text-[#09242b]">
        <RefreshCw size={15} aria-hidden="true" /> 새로고침
      </button>
    </div>
  );
}
