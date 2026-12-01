// 사용설명서 화면 녹화: 로컬 개발 서버(npm run dev)에서 샘플 계정으로 실제 화면을 조작하며 녹화해
// public/guide/<장면>.mp4 와 미리보기 그림(.webp)을 만든다. (운영 서버에서는 실행하지 않는다)
//   npm run guide:record                 모든 장면
//   npm run guide:record -- buildings    일부 장면만 (장면 이름을 띄어 쓰기로 여러 개)
// 녹화 전후로 샘플 자료를 다시 넣는다(npm run seed:sample -- --reset). Chrome과 ffmpeg가 필요하다.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../', import.meta.url));
const BASE = process.env.HOUSEMANAGER_GUIDE_URL ?? 'http://127.0.0.1:4173';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const FFMPEG = process.env.FFMPEG_PATH ?? 'ffmpeg';
const OUT = join(root, 'public', 'guide');
const RAW = join(root, '.housemanager-local', 'guide-raw');
const PASSWORD = 'Sample-1234';
const DESKTOP = { width: 1280, height: 760 };
const PHONE = { width: 390, height: 760 };

if (process.env.HOUSEMANAGER_DB_ADMIN_PASSWORD) {
  console.error('운영 서버 설정이 감지되어 멈춥니다. 녹화는 로컬 개발 서버에서만 합니다.');
  process.exit(1);
}

/* ───────── 화면 위에 그리는 마우스 포인터·클릭 표시·설명 자막 ───────── */
function overlay() {
  if (window.__guideOverlay) return;
  window.__guideOverlay = true;
  const mount = () => {
    const style = document.createElement('style');
    style.textContent = `
      #guide-cursor { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none; width: 26px; height: 26px; transform: translate(-80px, -80px); }
      .guide-ripple { position: fixed; z-index: 2147483646; pointer-events: none; width: 34px; height: 34px; margin: -17px 0 0 -17px; border-radius: 9999px;
        border: 3px solid rgba(37, 99, 235, .85); background: rgba(59, 130, 246, .18); animation: guide-ripple 600ms ease-out forwards; }
      @keyframes guide-ripple { from { transform: scale(.35); opacity: 1; } to { transform: scale(1.5); opacity: 0; } }
      #guide-caption { position: fixed; left: 50%; bottom: 18px; z-index: 2147483645; pointer-events: none; transform: translateX(-50%);
        max-width: min(92vw, 760px); padding: 10px 18px; border-radius: 14px; background: rgba(15, 30, 45, .9); color: #fff;
        font: 700 15px/1.45 'Pretendard', 'Malgun Gothic', sans-serif; box-shadow: 0 10px 30px rgba(0,0,0,.3); opacity: 0; transition: opacity 250ms ease; text-align: center; }
      #guide-caption b { color: #7cf0d8; margin-right: 6px; }`;
    document.head.appendChild(style);
    // 입력 칸의 맞춤법 밑줄이 녹화에 남지 않게 한다.
    document.documentElement.setAttribute('spellcheck', 'false');
    document.body?.setAttribute('spellcheck', 'false');
    const cursor = document.createElement('div');
    cursor.id = 'guide-cursor';
    cursor.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2l15 9.5-6.6 1.3 3.9 7.4-3 1.6-3.9-7.5L4 19z" fill="#111827" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(cursor);
    const caption = document.createElement('div');
    caption.id = 'guide-caption';
    document.documentElement.appendChild(caption);
    addEventListener('mousemove', (event) => { cursor.style.transform = `translate(${event.clientX - 3}px, ${event.clientY - 2}px)`; }, true);
    addEventListener('mousedown', (event) => {
      const ripple = document.createElement('div');
      ripple.className = 'guide-ripple';
      ripple.style.left = `${event.clientX}px`;
      ripple.style.top = `${event.clientY}px`;
      document.documentElement.appendChild(ripple);
      setTimeout(() => ripple.remove(), 700);
    }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
}

const pause = (page, ms = 500) => page.waitForTimeout(ms);
const pointer = { x: 640, y: 380 };

async function caption(page, step, text) {
  await page.evaluate(([n, t]) => {
    const box = document.getElementById('guide-caption');
    if (!box) return;
    box.innerHTML = '';
    if (n) { const b = document.createElement('b'); b.textContent = n; box.appendChild(b); }
    box.appendChild(document.createTextNode(t));
    box.style.opacity = '1';
  }, [step, text]);
  await pause(page, 900);
}

async function moveTo(page, locator) {
  await locator.waitFor({ state: 'visible', timeout: 15000 });
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  const x = box.x + Math.min(box.width / 2, 60);
  const y = box.y + box.height / 2;
  const steps = Math.max(8, Math.round(Math.hypot(x - pointer.x, y - pointer.y) / 22));
  await page.mouse.move(x, y, { steps });
  pointer.x = x; pointer.y = y;
  await pause(page, 180);
}

async function click(page, locator, wait = 600) {
  await moveTo(page, locator);
  await page.mouse.down();
  await page.mouse.up();
  await pause(page, wait);
}

async function type(page, locator, text, delay = 75) {
  await click(page, locator, 200);
  await locator.fill('');
  await locator.pressSequentially(text, { delay });
  await pause(page, 300);
}

// 드롭다운 목록을 실제로 펼치면 녹화 화면을 가리므로, 포인터만 옮기고 값을 고른다.
async function choose(page, locator, option) {
  await moveTo(page, locator);
  await locator.selectOption(option);
  await pause(page, 500);
}

async function scroll(page, distance, steps = 10) {
  for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, distance / steps); await pause(page, 60); }
  await pause(page, 400);
}

const nav = (page, name) => page.getByRole('navigation').getByRole('button', { name, exact: true }).first()
  .or(page.getByRole('button', { name, exact: true }).first());

/* ───────── 장면 ───────── */
const scenes = {
  buildings: {
    title: '건물과 호실 등록', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '위 메뉴에서 건물을 누릅니다');
      await click(page, nav(page, '건물'));
      await caption(page, '2', '건물 등록을 누르고 건물 정보를 입력합니다');
      await click(page, page.getByRole('button', { name: '건물 등록' }));
      await type(page, page.getByLabel('건물명'), '하우스빌');
      await type(page, page.getByLabel('주소'), '서울시 마포구 월드컵로 12');
      await choose(page, page.getByLabel('건물 유형'), { index: 1 });
      await caption(page, '3', '저장하면 건물 목록에 추가됩니다');
      await click(page, page.getByRole('dialog').getByRole('button', { name: '저장' }), 1000);
      await click(page, page.getByRole('button', { name: '아니오' }), 900);
      await caption(page, '4', '건물을 열고 호실 추가로 호수·층·면적을 등록합니다');
      const card = page.getByText('하우스빌', { exact: true }).first();
      await click(page, card, 800);
      await click(page, page.getByRole('button', { name: '호실 추가' }).first());
      await type(page, page.getByLabel('호수'), '101');
      await type(page, page.getByLabel('층수'), '1');
      await type(page, page.getByLabel('전용면적'), '23.5');
      await click(page, page.getByRole('dialog').getByRole('button', { name: '저장' }), 1000);
      await click(page, page.getByRole('button', { name: '아니오' }), 900);
      await caption(page, '✓', '건물과 호실이 등록되었습니다');
      await pause(page, 1500);
    },
  },

  contracts: {
    title: '임대차 계약 등록', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '계약 메뉴에서 새 계약을 누릅니다');
      await click(page, nav(page, '계약'));
      await click(page, page.getByRole('button', { name: '새 계약' }));
      await caption(page, '2', '호실을 고르고 세입자 정보를 입력합니다');
      await choose(page, page.getByLabel('호실 선택'), { label: '행복빌라 · 202호' });
      await type(page, page.getByLabel(/^세입자 이름/), '정하늘');
      await type(page, page.getByPlaceholder('010-1234-5678'), '010-5555-1234');
      await type(page, page.getByPlaceholder('tenant@example.com'), 'sky@example.com', 50);
      await caption(page, '3', '보증금·월세·관리비와 계약 기간, 납부일을 입력합니다');
      await type(page, page.getByRole('dialog').getByLabel(/^보증금/), '10000000');
      await type(page, page.getByRole('dialog').getByLabel(/^월세/), '550000');
      await type(page, page.getByRole('dialog').getByLabel(/^관리비/), '70000');
      await moveTo(page, page.getByLabel('계약 시작일'));
      await page.getByLabel('계약 시작일').fill('2026-12-01');
      await pause(page, 400);
      await moveTo(page, page.getByLabel('계약 종료일'));
      await page.getByLabel('계약 종료일').fill('2028-11-30');
      await pause(page, 400);
      await caption(page, '4', '저장하면 매달 청구와 수납 현황이 이어집니다');
      await click(page, page.getByRole('dialog').getByRole('button', { name: '저장' }), 1500);
      await caption(page, '✓', '계약이 등록되었습니다');
      await pause(page, 1500);
    },
  },

  payments: {
    title: '월세 입금 기록', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '미납 메뉴에서 입금된 세입자를 찾습니다');
      await click(page, nav(page, '미납'), 1000);
      await click(page, page.getByRole('button', { name: '누적 미납' }), 1000);
      await click(page, page.getByText('(주)맛있는카페').first(), 900);
      await caption(page, '2', '납부 처리를 누르고 실제 입금액을 입력합니다');
      await click(page, page.getByRole('button', { name: '납부 처리' }).first(), 1000);
      await type(page, page.getByLabel('입금 금액'), '300000');
      await caption(page, '3', '입금 추가를 누르면 수납 현황과 정산에 바로 반영됩니다');
      await click(page, page.getByRole('button', { name: '입금 추가' }), 1600);
      await caption(page, '✓', '나눠서 들어온 입금도 건마다 따로 기록할 수 있습니다');
      await pause(page, 1800);
    },
  },

  'fee-notices': {
    title: '관리비 고지서 발행', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '대시보드에서 관리비 고지서를 엽니다');
      await click(page, page.getByRole('button', { name: '관리비 고지서' }).first(), 1000);
      await caption(page, '2', '건물을 고르고 매달 쓸 관리비 항목표를 만듭니다');
      await choose(page, page.getByRole('combobox').filter({ has: page.locator('option', { hasText: '전체 건물' }) }).first(), { label: '행복빌라' });
      await click(page, page.getByRole('button', { name: '항목 추가' }));
      await type(page, page.getByLabel('항목 1 이름'), '일반관리비');
      await type(page, page.getByLabel('항목 1 고정 금액'), '50000');
      await click(page, page.getByRole('button', { name: '항목 추가' }));
      await type(page, page.getByLabel('항목 2 이름'), '전기료');
      await choose(page, page.getByLabel('항목 2 구분'), 'metered');
      await type(page, page.getByLabel('항목 2 단위'), 'kWh');
      await click(page, page.getByRole('button', { name: '항목표 저장' }), 1400);
      await caption(page, '3', '건물 전체 전기 요금과 호실별 검침값을 입력하면 사용량대로 나눕니다');
      await type(page, page.getByLabel(/^고지 금액/).first(), '240000');
      const previous = page.getByLabel(/전기료 전월 검침/);
      const current = page.getByLabel(/전기료 당월 검침/);
      for (let i = 0; i < 2; i++) {
        await type(page, previous.nth(i), String(1200 + i * 300), 60);
        await type(page, current.nth(i), String(1380 + i * 350), 60);
      }
      await scroll(page, 360);
      await caption(page, '✓', '모든 호실을 입력하고 발행하면 세입자 포털과 알림으로 전달됩니다');
      await pause(page, 1800);
    },
  },

  reminders: {
    title: '미납 자동 안내 설정', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '대시보드에서 미납 자동 안내를 엽니다');
      await click(page, page.getByRole('button', { name: '미납 자동 안내' }).first(), 1200);
      await caption(page, '2', '세입자에게 보일 보낸사람 이름과 답장 받을 이메일을 확인합니다');
      await scroll(page, 520);
      await caption(page, '3', '기한 후 며칠째에 1·2차·최종 안내를 보낼지 정합니다');
      await scroll(page, 520);
      await caption(page, '4', '납부일 전 안내와 연체 이자도 같은 화면에서 설정합니다');
      await scroll(page, 600);
      await caption(page, '✓', '정한 일정에 따라 회사 이름으로 자동 발송됩니다');
      await pause(page, 1600);
    },
  },

  team: {
    title: '팀원 등록과 역할', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '대시보드에서 팀원 관리를 엽니다');
      await click(page, page.getByRole('button', { name: '팀원 관리' }), 1000);
      await caption(page, '2', '직원이 가입한(또는 가입할) 이메일을 입력합니다');
      await type(page, page.getByLabel(/이메일/).first(), 'staff@housemanager.test', 55);
      await caption(page, '3', '역할을 고릅니다: 관리자·수납 담당·경리·조회 전용');
      await click(page, page.getByText('경리', { exact: true }).first(), 700);
      await caption(page, '4', '추가하면 직원이 로그인할 때 자동으로 팀원이 됩니다');
      await click(page, page.getByRole('button', { name: /팀원 추가|추가하기|등록/ }).first(), 1600);
      await caption(page, '✓', '팀원 화면에는 역할에 맞는 메뉴만 보입니다');
      await pause(page, 1600);
    },
  },

  settlements: {
    title: '정산과 보고서', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '정산 메뉴에서 월별 수납·지출을 확인합니다');
      await click(page, nav(page, '정산'), 1400);
      await scroll(page, 400);
      await caption(page, '2', '연도별 운영 보고서로 한 해를 돌아봅니다');
      await scroll(page, -400, 6);
      await click(page, page.getByRole('button', { name: '연도별' }), 1400);
      await caption(page, '3', '부가세·분기에서 상가 부가세와 간주임대료 자료를 봅니다');
      await click(page, page.getByRole('button', { name: '부가세·분기' }), 1600);
      await scroll(page, 400);
      await caption(page, '✓', '보고서는 엑셀·PDF로 내려받아 세무사에게 전달할 수 있습니다');
      await pause(page, 1800);
    },
  },

  'tenant-portal': {
    title: '세입자 포털 (휴대폰)', account: 'tenant1', size: PHONE, path: '/tenant',
    async run(page) {
      await page.goto(`${BASE}/tenant`);
      await page.getByRole('heading', { name: '임대인 공지' }).waitFor();
      await caption(page, '1', '세입자는 휴대폰으로 납부 내역과 고지서를 봅니다');
      await scroll(page, 350);
      await caption(page, '2', '임대인 공지는 제목을 눌러 펼쳐 봅니다');
      await click(page, page.getByText('연말 정기 소독 안내').first(), 1200);
      await caption(page, '3', '고장 난 곳은 사진과 함께 수리 요청');
      const title = page.getByLabel(/^제목/);
      await title.scrollIntoViewIfNeeded();
      await type(page, title, '욕실 수전 누수', 90);
      await type(page, page.getByLabel(/^수리 내용/), '세면대 수전에서 물이 계속 샙니다.', 60);
      await pause(page, 600);
      await caption(page, '✓', '임대인 화면에 바로 접수되고 처리 상태를 알려 줍니다');
      await pause(page, 1600);
    },
  },
};

/* ───────── 실행 ───────── */
function resetSamples() {
  execFileSync(process.execPath, [join(root, 'scripts', 'seed-sample.mjs'), '--reset'], { stdio: 'inherit' });
}

async function login(browser, account, size, path) {
  const context = await browser.newContext({ viewport: size });
  const page = await context.newPage();
  await page.goto(`${BASE}${path ?? '/app'}`);
  await page.getByLabel(/이메일/).first().fill(`${account}@housemanager.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: '로그인', exact: true }).last().click();
  await page.waitForFunction(() => Object.keys(localStorage).some((key) => key.includes('auth')), null, { timeout: 20000 });
  await page.waitForTimeout(1500);
  const state = await context.storageState();
  await context.close();
  return state;
}

function convert(raw, name, skipSeconds) {
  const mp4 = join(OUT, `${name}.mp4`);
  const poster = join(OUT, `${name}.webp`);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-ss', skipSeconds.toFixed(2), '-i', raw,
    '-vf', 'fps=24,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'slow', '-crf', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', mp4]);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-sseof', '-0.6', '-i', mp4, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '72', poster]);
  return { mp4: statSync(mp4).size, poster: statSync(poster).size };
}

const wanted = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const names = wanted.length ? wanted : Object.keys(scenes);
const unknown = names.filter((name) => !scenes[name]);
if (unknown.length) { console.error(`없는 장면: ${unknown.join(', ')}\n있는 장면: ${Object.keys(scenes).join(', ')}`); process.exit(1); }

mkdirSync(OUT, { recursive: true });
// rmSync는 이 PC(Node 24, 한글 경로)에서 Node를 멈추게 하므로 파일을 하나씩 지운다.
if (existsSync(RAW)) for (const file of readdirSync(RAW)) unlinkSync(join(RAW, file));
mkdirSync(RAW, { recursive: true });
resetSamples();
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const results = [];
try {
  for (const name of names) {
    const scene = scenes[name];
    pointer.x = scene.size.width / 2; pointer.y = scene.size.height / 2;
    const state = await login(browser, scene.account, scene.size, scene.path);
    const context = await browser.newContext({ viewport: scene.size, storageState: state, recordVideo: { dir: RAW, size: scene.size } });
    await context.addInitScript(overlay);
    const page = await context.newPage();
    const started = Date.now();
    let ready = started;
    page.once('load', () => { ready = Date.now(); });
    try {
      await scene.run(page);
    } catch (error) {
      await page.screenshot({ path: join(RAW, `${name}-failed.png`) }).catch(() => {});
      await context.close();
      throw new Error(`${name} 장면 녹화 실패: ${error.message.split('\n')[0]}`);
    }
    const video = page.video();
    await context.close();
    const sizes = convert(await video.path(), name, Math.max(0, (ready - started) / 1000 + 0.4));
    results.push({ name, title: scene.title, ...sizes });
    console.log(`녹화 완료: ${name} (${(sizes.mp4 / 1024).toFixed(0)}KB)`);
  }
} finally {
  await browser.close();
  resetSamples();
}
writeFileSync(join(RAW, 'result.json'), JSON.stringify(results, null, 2));
console.log('모든 장면을 녹화했습니다:', results.map((item) => item.name).join(', '));
