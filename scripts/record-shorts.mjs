// 유튜브 숏츠 홍보 영상(1080×1920, 약 40초): 로컬 개발 서버(npm run dev)의 샘플 계정 화면을
// 휴대폰 틀 안에 크게 넣고, 자막·손가락 표시·시작/끝 화면을 덧입혀 녹화한다. (운영 서버에서는 실행하지 않는다)
//   node scripts/record-shorts.mjs            → .housemanager-local/shorts/housemanager-shorts.mp4
// Chrome과 ffmpeg가 필요하다. 배경음악·목소리는 넣지 않는다(유튜브 업로드 화면에서 음악을 고른다).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../', import.meta.url));
const BASE = process.env.HOUSEMANAGER_GUIDE_URL ?? 'http://127.0.0.1:4173';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const FFMPEG = process.env.FFMPEG_PATH ?? 'ffmpeg';
const OUT = join(root, '.housemanager-local', 'shorts');
const SITE = 'houserent365.com';

if (process.env.HOUSEMANAGER_DB_ADMIN_PASSWORD) {
  console.error('운영 서버 설정이 감지되어 멈춥니다. 녹화는 로컬 개발 서버에서만 합니다.');
  process.exit(1);
}

/* 화면 배치: 1080×1920 안에 390×652 앱 화면을 2.1배로 넣는다 */
const W = 1080, H = 1920, S = 2.1, APP_W = 390, APP_H = 652;
const PHONE_LEFT = Math.round((W - APP_W * S) / 2), PHONE_TOP = 410;

const stage = `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<style>
  * { box-sizing: border-box; margin: 0; }
  html, body { width: ${W}px; height: ${H}px; overflow: hidden; }
  body { font-family: 'Pretendard Variable', Pretendard, 'Noto Sans KR', sans-serif; color: #fff;
    background: radial-gradient(1200px 900px at 85% 10%, #1d6f86 0%, transparent 60%), linear-gradient(160deg, #07182d 0%, #0e2b44 55%, #123f5f 100%); }
  #cap { position: absolute; left: 60px; right: 60px; top: 92px; height: 280px; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; }
  #cap .line { font-size: 86px; font-weight: 800; letter-spacing: -2.5px; line-height: 1.18; text-shadow: 0 6px 24px rgba(0,0,0,.35); }
  #cap em { font-style: normal; color: #79ebde; }
  #cap .chip { display: inline-block; margin-bottom: 18px; padding: 8px 22px; border-radius: 999px; background: rgba(121,235,222,.16); color: #9bf3ea; font-size: 34px; font-weight: 700; letter-spacing: -.5px; }
  #cap > * { transition: opacity .35s ease, transform .45s cubic-bezier(.2,.8,.2,1); }
  #cap.out > * { opacity: 0; transform: translateY(26px); }
  #phone { position: absolute; left: ${PHONE_LEFT - 14}px; top: ${PHONE_TOP - 14}px; width: ${APP_W * S + 28}px; height: ${APP_H * S + 28}px;
    border-radius: 64px; padding: 14px; background: #0a1b2c; box-shadow: 0 40px 90px rgba(0,0,0,.55), inset 0 0 0 3px rgba(255,255,255,.12); }
  #screen { width: ${APP_W * S}px; height: ${APP_H * S}px; border-radius: 50px; overflow: hidden; background: #f8fafc; position: relative; }
  #app { width: ${APP_W}px; height: ${APP_H}px; border: 0; transform: scale(${S}); transform-origin: 0 0; display: block; }
  #brand { position: absolute; left: 0; right: 0; bottom: 52px; display: flex; justify-content: center; align-items: center; gap: 16px; font-size: 34px; font-weight: 700; color: #cfe9f2; }
  #brand img { width: 46px; height: 46px; border-radius: 12px; }
  #brand span { opacity: .55; font-weight: 500; }
  #finger { position: absolute; left: 0; top: 0; width: 84px; height: 84px; margin: -42px 0 0 -42px; border-radius: 50%; pointer-events: none; z-index: 20;
    background: rgba(255,255,255,.38); border: 5px solid rgba(255,255,255,.95); box-shadow: 0 8px 26px rgba(0,0,0,.35); opacity: 0;
    transition: transform .55s cubic-bezier(.3,.7,.2,1), opacity .3s; }
  #finger.press { background: rgba(121,235,222,.6); }
  .ripple { position: absolute; width: 84px; height: 84px; margin: -42px 0 0 -42px; border-radius: 50%; border: 6px solid #79ebde; pointer-events: none; z-index: 19; animation: rip .6s ease-out forwards; }
  @keyframes rip { from { transform: scale(.6); opacity: 1; } to { transform: scale(2.2); opacity: 0; } }
  .card { position: absolute; inset: 0; z-index: 30; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; opacity: 0; pointer-events: none; transition: opacity .5s ease;
    background: radial-gradient(1100px 900px at 80% 15%, #1d6f86 0%, transparent 60%), linear-gradient(160deg, #07182d 0%, #0e2b44 55%, #123f5f 100%); }
  .card.on { opacity: 1; }
  .card .big { font-size: 112px; font-weight: 800; letter-spacing: -4px; line-height: 1.15; }
  .card .big em { font-style: normal; color: #79ebde; }
  .card .sub { margin-top: 36px; font-size: 44px; font-weight: 600; color: #cfe9f2; letter-spacing: -1px; }
  .rise { opacity: 0; transform: translateY(40px); transition: opacity .5s ease, transform .6s cubic-bezier(.2,.8,.2,1); }
  .card.on .rise { opacity: 1; transform: none; }
  .card.on .d1 { transition-delay: .25s; } .card.on .d2 { transition-delay: .6s; } .card.on .d3 { transition-delay: 1s; } .card.on .d4 { transition-delay: 1.4s; }
  /* 시작 화면: 엑셀 장부 */
  .sheet { margin-bottom: 70px; width: 760px; border-radius: 24px; overflow: hidden; background: #fff; color: #334155; font-size: 30px; box-shadow: 0 30px 70px rgba(0,0,0,.45); transform: rotate(-3deg); }
  .sheet .bar { background: #1f7a45; color: #fff; font-weight: 700; padding: 14px 24px; text-align: left; font-size: 28px; }
  .sheet table { width: 100%; border-collapse: collapse; }
  .sheet td { border: 2px solid #e2e8f0; padding: 14px 16px; text-align: left; }
  .sheet tr:first-child td { background: #f1f5f9; font-weight: 700; }
  .sheet .q { color: #dc2626; font-weight: 800; }
  /* 끝 화면 */
  .logo { width: 200px; height: 200px; border-radius: 48px; box-shadow: 0 24px 60px rgba(0,0,0,.45); }
  .name { margin-top: 44px; font-size: 104px; font-weight: 800; letter-spacing: -3px; }
  .url { margin-top: 56px; padding: 26px 56px; border-radius: 999px; background: #79ebde; color: #09242b; font-size: 62px; font-weight: 800; letter-spacing: -1px; }
  .free { margin-top: 34px; font-size: 44px; color: #cfe9f2; font-weight: 600; }
</style></head><body>
  <div id="cap" class="out"></div>
  <div id="phone"><div id="screen"><iframe id="app" src="about:blank"></iframe></div></div>
  <div id="brand"><img src="/app-192.png" alt="">하우스매니저 <span>· ${SITE}</span></div>
  <div id="finger"></div>
  <div id="intro" class="card">
    <div class="sheet rise">
      <div class="bar">임대장부_최종_진짜최종.xlsx</div>
      <table>
        <tr><td>호실</td><td>임차인</td><td>12월 월세</td></tr>
        <tr><td>101호</td><td>최○○</td><td>55만 ✔</td></tr>
        <tr><td>102호</td><td>박○○</td><td class="q">입금했나?</td></tr>
        <tr><td>301호</td><td>정○○</td><td class="q">연락해야 함</td></tr>
      </table>
    </div>
    <div class="big rise d1">아직도 월세,</div>
    <div class="big rise d2"><em>엑셀</em>에 적으세요?</div>
  </div>
  <div id="outro" class="card">
    <img class="logo rise" src="/app-512.png" alt="">
    <div class="name rise d1">하우스매니저</div>
    <div class="sub rise d2">건물주를 위한 임대관리 앱</div>
    <div class="url rise d3">${SITE}</div>
    <div class="free rise d4">무료로 시작하세요</div>
  </div>
</body></html>`;

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const context = await browser.newContext({ viewport: { width: W, height: H } });
const page = await context.newPage();
await page.route(`${BASE}/__shorts`, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: stage }));

// 샘플 계정으로 로그인해 둔다 (같은 주소의 iframe이 로그인 상태를 함께 쓴다)
await page.goto(`${BASE}/app`);
await page.fill('input[type=email]', 'owner@housemanager.test');
await page.fill('input[type=password]', 'Sample-1234');
await page.click('button[type=submit]');
await page.waitForSelector('text=입금 내역', { timeout: 30000 });

await page.goto(`${BASE}/__shorts`);
await page.evaluate(() => document.fonts.ready);
await page.evaluate((src) => { document.getElementById('app').src = src; }, `${BASE}/app`);
const frame = await (await page.waitForSelector('#app')).contentFrame();
await frame.waitForSelector('text=입금 내역', { timeout: 30000 });
// 녹화에 방해되는 것 숨기기: 맨 위로 버튼, 떠다니는 카드 움직임
await frame.addStyleTag({ content: 'button[aria-label="맨 위로"]{display:none!important} .cloud-float{animation:none!important}' });
await page.waitForTimeout(1500);

/* ───────── 녹화 도구 ───────── */
const wait = (ms) => page.waitForTimeout(ms);
const frames = [];
const cdp = await context.newCDPSession(page);
cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
  frames.push({ data, t: metadata.timestamp });
  cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
});

async function caption(chip, lines) {
  await page.evaluate(() => document.getElementById('cap').classList.add('out'));
  await wait(350);
  await page.evaluate(([c, ls]) => {
    const cap = document.getElementById('cap');
    cap.innerHTML = (c ? `<div class="chip">${c}</div>` : '') + ls.map((l) => `<div class="line">${l}</div>`).join('');
    void cap.offsetWidth;
    cap.classList.remove('out');
  }, [chip, lines]);
  await wait(500);
}

const card = (id, on) => page.evaluate(([i, o]) => document.getElementById(i).classList.toggle('on', o), [id, on]);
const finger = (x, y, show = true) => page.evaluate(([fx, fy, s]) => {
  const f = document.getElementById('finger');
  f.style.transform = `translate(${fx}px, ${fy}px)`;
  f.style.opacity = s ? '1' : '0';
}, [x, y, show]);

/** iframe 안 요소의 화면 위치(1080×1920 기준) */
async function spot(locator) {
  const r = await locator.evaluate((el) => { const b = el.getBoundingClientRect(); return { x: b.x + Math.min(b.width / 2, 70), y: b.y + b.height / 2 }; });
  return { x: PHONE_LEFT + r.x * S, y: PHONE_TOP + r.y * S };
}

async function tap(locator, after = 900) {
  await locator.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' })).catch(() => {});
  await wait(150);
  const p = await spot(locator);
  await finger(p.x, p.y);
  await wait(650);
  await page.evaluate(([x, y]) => {
    const f = document.getElementById('finger'); f.classList.add('press');
    const r = document.createElement('div'); r.className = 'ripple'; r.style.left = `${x}px`; r.style.top = `${y}px`;
    document.body.appendChild(r); setTimeout(() => { r.remove(); f.classList.remove('press'); }, 650);
  }, [p.x, p.y]);
  await wait(180);
  await locator.click({ force: true });
  await wait(after);
}

async function scroll(by, ms = 1400) {
  await frame.evaluate(([d, t]) => new Promise((done) => {
    const start = window.scrollY, t0 = performance.now();
    const ease = (k) => (k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
    const step = (now) => { const k = Math.min(1, (now - t0) / t); window.scrollTo(0, start + d * ease(k)); if (k < 1) requestAnimationFrame(step); else done(); };
    requestAnimationFrame(step);
  }), [by, ms]);
}

const bottomNav = (name) => frame.locator('nav').last().locator('button', { hasText: name }).first();
const top = () => frame.evaluate(() => window.scrollTo(0, 0));

/* ───────── 장면 ───────── */
await card('intro', true);
await wait(200);
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
await wait(3400);

// 1. 대시보드
await caption('대시보드', ['건물·호실·수납을', '<em>한눈에</em>']);
await card('intro', false);
await wait(900);
await scroll(820, 1800);
await wait(1600);

// 2. 미납
await caption('미납 관리', ['밀린 월세는', '<em>바로 확인</em>하고']);
await tap(bottomNav('미납'), 1200);
await finger(0, 0, false);
await scroll(260, 1000);
await wait(900);
await caption('미납 자동 안내', ['이메일·알림으로', '<em>자동 안내</em>']);
await tap(bottomNav('대시보드'), 600);
await top();
await tap(frame.locator('main button', { hasText: '미납 자동 안내' }), 1100);
await finger(0, 0, false);
await scroll(380, 1300);
await wait(900);

// 3. 관리비 고지서
await caption('관리비 고지서', ['고지서도', '<em>클릭 한 번</em>에']);
await tap(bottomNav('대시보드'), 600);
await top();
await tap(frame.locator('main button', { hasText: '관리비 고지서' }), 1000);
await scroll(430, 1200);
await wait(400);
await tap(frame.locator('main button', { hasText: '고지서 작성' }).first(), 1500);
await finger(0, 0, false);
await scroll(260, 1100);
await wait(1400);

// 4. 계약 만료
await caption('계약 만료 알림', ['계약 만료,', '<em>미리</em> 알려 드려요']);
await tap(bottomNav('만료예정'), 1200);
await finger(0, 0, false);
await scroll(300, 1100);
await wait(1000);

// 5. 자산 현황
await caption('자산 관리', ['내 건물 <em>자산</em>까지', '한 번에']);
await tap(bottomNav('대시보드'), 600);
await top();
await tap(frame.locator('main button', { hasText: '자산 현황' }).last(), 1200);
await finger(0, 0, false);
// 아래로 내리면 샘플 자료의 수익률(마이너스)이 보이므로 위쪽 요약만 보여 준다
await wait(2400);

// 6. 끝 화면
await page.evaluate(() => document.getElementById('cap').classList.add('out'));
await card('outro', true);
await wait(4200);

await cdp.send('Page.stopScreencast');
await browser.close();

/* ───────── 프레임 → mp4 ───────── */
// 프레임은 영문 경로의 임시 폴더에 쓴다 (Windows의 Node 24는 한글·괄호가 든 경로에서 rmSync가 조용히 죽는 일이 있다)
const FRAMES = mkdtempSync(join(tmpdir(), 'hm-shorts-'));
mkdirSync(OUT, { recursive: true });
const list = [];
frames.forEach((f, i) => {
  const name = `f${String(i).padStart(5, '0')}.jpg`;
  writeFileSync(join(FRAMES, name), Buffer.from(f.data, 'base64'));
  const next = frames[i + 1]?.t ?? f.t + 0.5;
  list.push(`file '${name}'`, `duration ${Math.max(0.001, next - f.t).toFixed(4)}`);
});
list.push(`file 'f${String(frames.length - 1).padStart(5, '0')}.jpg'`);
writeFileSync(join(FRAMES, 'list.txt'), list.join('\n'));
const target = join(OUT, 'housemanager-shorts.mp4');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(FRAMES, 'list.txt'),
  '-vf', `fps=30,scale=${W}:${H}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18',
  '-movflags', '+faststart', target]);
rmSync(FRAMES, { recursive: true, force: true });
const seconds = frames.at(-1).t - frames[0].t;
console.log(`완료: ${target} (${frames.length}프레임, 약 ${seconds.toFixed(1)}초)`);
