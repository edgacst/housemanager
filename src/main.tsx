import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { UpdateBanner } from './components/UpdateBanner';
import './index.css';
import { captureInstallPrompt } from './lib/appInstall';
import { captureSignupSource } from './lib/signupSource';

// 설치 안내 창 신호는 앱이 뜨자마자 한 번만 오므로 화면을 그리기 전에 받아 둔다.
captureInstallPrompt();
captureSignupSource();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <UpdateBanner />
  </StrictMode>
);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/app-worker.js').catch((error: unknown) => {
      console.warn('웹 앱 서비스 워커를 등록하지 못했습니다.', error);
    });
  }, { once: true });
}
