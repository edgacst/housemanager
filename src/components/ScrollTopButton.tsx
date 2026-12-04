import { useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';

/**
 * 맨 위로 버튼: 화면을 어느 정도 내리면 오른쪽 아래에 나타나고, 누르면 페이지 맨 위로 올라간다.
 * 휴대폰 관리 화면의 아래 메뉴와 겹치지 않게 작은 화면에서는 조금 위에 둔다. 동작 줄이기 설정이면 바로 이동한다.
 */
export function ScrollTopButton() {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const update = () => setShown(window.scrollY > 400);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);

  function toTop() {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    document.getElementById('content')?.focus({ preventScroll: true });
  }

  return (
    <button type="button" onClick={toTop} aria-label="맨 위로" title="맨 위로" tabIndex={shown ? 0 : -1} aria-hidden={!shown}
      className={`fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-40 grid size-11 place-items-center rounded-full bg-slate-900/85 text-white shadow-lg ring-2 ring-white/70 backdrop-blur transition duration-200 hover:bg-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 sm:bottom-6 sm:right-6 sm:size-12 ${shown ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-3 opacity-0'}`}>
      <ArrowUp size={20} aria-hidden="true" />
    </button>
  );
}
