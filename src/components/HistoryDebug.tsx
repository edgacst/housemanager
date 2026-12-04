import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

/*
 * 임시 진단: 휴대폰 앱에서 뒤로 가기가 왜 앱을 닫는지 보려고 방문 기록 변화를 화면에 남긴다.
 * 운영 관리자에게만 보이며, 앱이 닫혀도 다시 열면 직전 기록이 보이도록 localStorage에 둔다.
 * 원인을 찾으면 지운다.
 */
const key = 'hm-history-debug';
const time = () => new Date().toLocaleTimeString('ko-KR', { hour12: false });

function read(): string[] {
  try { return JSON.parse(localStorage.getItem(key) ?? '[]') as string[]; } catch { return []; }
}
let uploadTimer: number | undefined;
/** 기록을 서버로 보낸다 (운영 관리자만 받아 준다). 연달아 바뀌면 1초 뒤 한 번만 */
function upload() {
  window.clearTimeout(uploadTimer);
  uploadTimer = window.setTimeout(() => {
    void supabase.rpc('site_admin_debug_log', { p_lines: read(), p_user_agent: navigator.userAgent }).then(() => undefined, () => undefined);
  }, 1000);
}
function write(line: string) {
  const lines = [...read(), `${time()} ${line}`].slice(-40);
  try { localStorage.setItem(key, JSON.stringify(lines)); } catch { /* 저장 공간이 없으면 무시 */ }
  window.dispatchEvent(new Event('hm-history-debug'));
  upload();
}

let installed = false;
function install() {
  if (installed) return;
  installed = true;
  write(`--- 시작 len=${history.length} mode=${matchMedia('(display-mode: standalone)').matches ? 'standalone' : matchMedia('(display-mode: minimal-ui)').matches ? 'minimal' : 'browser'} build=${document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]')?.src.split('/').pop() ?? 'dev'}`);
  const push = history.pushState.bind(history);
  const replace = history.replaceState.bind(history);
  history.pushState = (state, unused, url) => {
    const active = navigator.userActivation?.isActive;
    push(state, unused, url);
    write(`push ${JSON.stringify(state)} act=${active} len=${history.length}`);
  };
  history.replaceState = (state, unused, url) => {
    replace(state, unused, url);
    write(`replace ${JSON.stringify(state)}`);
  };
  const nav = (window as unknown as { navigation?: { entries(): unknown[]; currentEntry?: { index: number }; addEventListener(type: string, cb: (event: { navigationType: string; canIntercept: boolean; userInitiated?: boolean }) => void): void } }).navigation;
  if (nav) {
    write(`navigation entries=${nav.entries().length} index=${nav.currentEntry?.index}`);
    nav.addEventListener('navigate', (event) => write(`navigate ${event.navigationType} user=${event.userInitiated} entries=${nav.entries().length} index=${nav.currentEntry?.index}`));
  }
  addEventListener('popstate', (event) => write(`POP ${JSON.stringify(event.state)} len=${history.length}`));
  addEventListener('pagehide', () => write('pagehide (닫힘/이동)'));
  document.addEventListener('visibilitychange', () => write(`visibility ${document.visibilityState}`));
  addEventListener('pointerup', (event) => write(`tap ${event.pointerType} act=${navigator.userActivation?.isActive}`), true);
}

export function HistoryDebug() {
  const [lines, setLines] = useState<string[]>(read);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    install();
    const update = () => setLines(read());
    update();
    window.addEventListener('hm-history-debug', update);
    return () => window.removeEventListener('hm-history-debug', update);
  }, []);

  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} className="fixed left-2 top-[calc(4rem+env(safe-area-inset-top))] z-[90] rounded bg-black/70 px-2 py-1 text-[10px] text-white sm:hidden">진단</button>;
  }
  return (
    <div className="fixed inset-x-2 top-[calc(4rem+env(safe-area-inset-top))] z-[90] max-h-[40vh] overflow-hidden rounded-lg bg-black/75 pointer-events-none p-2 font-mono text-[10px] leading-snug text-lime-200 sm:hidden">
      <div className="mb-1 flex gap-2">
        <b className="flex-1 text-white">뒤로가기 진단 (관리자만 보임)</b>
        <button type="button" className="pointer-events-auto rounded bg-white/20 px-2 text-white" onClick={() => { localStorage.removeItem(key); setLines([]); }}>지우기</button>
        <button type="button" className="pointer-events-auto rounded bg-white/20 px-2 text-white" onClick={() => setOpen(false)}>접기</button>
      </div>
      {lines.slice().reverse().map((line, index) => <div key={index} className="break-all">{line}</div>)}
    </div>
  );
}
