import { useEffect, useState } from 'react';

/**
 * 휴대폰·PC에 앱으로 설치하기.
 * 크롬·엣지·삼성 인터넷은 설치 가능할 때 beforeinstallprompt를 한 번 보내므로, 앱이 뜨자마자 받아 두었다가
 * 사용자가 [앱 설치]를 누르면 띄운다. 아이폰 사파리는 이 기능이 없어 공유 버튼 안내를 보여 준다.
 */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export function captureInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event as InstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
}

export type InstallPlatform = 'installed' | 'kakao' | 'inapp' | 'ios' | 'ios-other' | 'android' | 'samsung' | 'desktop';

export function detectInstallPlatform(): InstallPlatform {
  const ua = navigator.userAgent;
  if (window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone) return 'installed';
  if (/KAKAOTALK/i.test(ua)) return 'kakao';
  // 네이버·인스타그램·페이스북·밴드·라인 등 다른 앱 안의 브라우저는 설치·알림이 안 된다.
  if (/NAVER\(inapp|Instagram|FBAN|FBAV|BAND\/|Line\/|; wv\)/i.test(ua)) return 'inapp';
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (ios) return /CriOS|FxiOS|EdgiOS|Whale/i.test(ua) ? 'ios-other' : 'ios';
  if (/SamsungBrowser/i.test(ua)) return 'samsung';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

/** 카카오톡 안에서 연 주소를 휴대폰 기본 브라우저(안드로이드는 크롬)로 다시 연다. */
export function openOutsideKakao(path = '/install') {
  const url = `${window.location.origin}${path}`;
  if (/Android/i.test(navigator.userAgent)) {
    window.location.href = `intent://${window.location.host}${path}#Intent;scheme=https;package=com.android.chrome;end`;
  } else {
    window.location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(url)}`;
  }
}

export function useInstallPrompt() {
  const [available, setAvailable] = useState(Boolean(deferred));
  useEffect(() => {
    const update = () => setAvailable(Boolean(deferred));
    listeners.add(update);
    update();
    return () => { listeners.delete(update); };
  }, []);
  async function install() {
    if (!deferred) return false;
    const event = deferred;
    await event.prompt();
    const { outcome } = await event.userChoice;
    deferred = null;
    notify();
    return outcome === 'accepted';
  }
  return { available, install };
}
