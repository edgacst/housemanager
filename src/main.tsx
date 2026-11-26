import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/app-worker.js').catch((error: unknown) => {
      console.warn('웹 앱 서비스 워커를 등록하지 못했습니다.', error);
    });
  }, { once: true });
}
