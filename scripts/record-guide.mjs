// 사용설명서 화면 녹화: 로컬 개발 서버(npm run dev)에서 샘플 계정으로 실제 화면을 조작하며 녹화해
// public/guide/<장면>.mp4 와 미리보기 그림(.webp)을 만든다. (운영 서버에서는 실행하지 않는다)
//   npm run guide:record                 모든 장면
//   npm run guide:record -- buildings    일부 장면만 (장면 이름을 띄어 쓰기로 여러 개)
// 녹화 전후로 샘플 자료를 다시 넣는다(npm run seed:sample -- --reset). Chrome과 ffmpeg가 필요하다.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createPsql } from './server-common.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const BASE = process.env.HOUSEMANAGER_GUIDE_URL ?? 'http://127.0.0.1:4173';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const FFMPEG = process.env.FFMPEG_PATH ?? 'ffmpeg';
const OUT = join(root, 'public', 'guide');
const RAW = join(root, '.housemanager-local', 'guide-raw');
const PASSWORD = 'Sample-1234';
const secrets = JSON.parse(readFileSync(join(root, '.housemanager-local', 'secrets.json'), 'utf8'));
const psql = createPsql({ pgBin: process.env.HOUSEMANAGER_PG_BIN ?? 'C:/Program Files/PostgreSQL/18/bin', host: '127.0.0.1', port: 45432, password: secrets.admin });
const OWNER = `(SELECT id FROM auth.users WHERE email = 'owner@housemanager.test')`;
/** 녹화에서 올릴 예시 파일 (계약서 PDF, 영수증·계량기 사진) */
const fixture = (name) => join(RAW, name);
/** 엑셀 가져오기 장면용 "다른 회사 양식" 파일 (제목 줄 위에 안내 줄, 열 이름이 우리와 다름, 오류 줄 하나) */
async function makeImportFixtures() {
  const { default: writeXlsxFile } = await import('write-excel-file/node');
  const c = (value) => ({ value });
  await writeXlsxFile([
    [c('○○임대관리 임대 현황')],
    [c('출력일: 2026.12.01')],
    ['No', '건물명', '호수', '임차인', '핸드폰', '보증금(만원)', '월차임', '관리비', '입주일', '만기일', '결제일', '비고'].map(c),
    [1, '새빛빌라', '101호', '김하나', '01011112222', 1000, '50만', '5만', '2025.03.01', '2027.02.28', '매월 5일', ''].map(c),
    [2, '새빛빌라', '102호', '이두리', '010-3333-4444', 500, '45만원', '5만', '2026.01.15', '2028.01.14', '15', '반려견 있음'].map(c),
    [3, '새빛빌라', '201호', '', '', '', '', '', '', '', '', '공실'].map(c),
    [4, '새빛빌라', '202호', '박세나', '010-5555-6666', 300, '40만', '5만', '2026.05.01', '2026.01.01', '10', '날짜를 잘못 적은 줄'].map(c),
    [5, '새빛빌라', '301호', '최네모', '010-7777-8888', 2000, '60만', '5만', '2024.09.01', '2026.08.31', '말일', ''].map(c),
  ], {}).toFile(fixture('import-portfolio.xlsx'));
  await writeXlsxFile([
    ['건물명', '호수', '임차인', '귀속월', '입금일자', '입금금액', '비고'].map(c),
    ['행복빌라', '101호', '최민수', '2025-04', '2025.04.05', '55만', '계좌이체'].map(c),
    ['행복빌라', '101호', '최민수', '2025-05', '2025.05.06', '30만', '1차'].map(c),
    ['행복빌라', '101호', '최민수', '2025-05', '2025.05.20', '25만', '2차'].map(c),
    ['행복빌라', '102호', '박지영', '2025-04', '2025.04.25', '60만', ''].map(c),
    ['행복빌라', '101호', '최민수', '2025-06', '2025.06.05', '9,900,000', '잘못 적은 금액'].map(c),
  ], {}).toFile(fixture('import-payments.xlsx'));
}

function makeFixtures() {
  const pdf = ['%PDF-1.4', '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj', '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj',
    '4 0 obj<</Length 58>>stream', 'BT /F1 24 Tf 72 760 Td (Lease Agreement - Example) Tj ET', 'endstream endobj',
    '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj', 'trailer<</Root 1 0 R>>', '%%EOF'].join(String.fromCharCode(10));
  writeFileSync(fixture('contract.pdf'), pdf);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=2400x1800:duration=1', '-frames:v', '1', '-q:v', '2', fixture('photo.jpg')]);
}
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
  let box = await locator.boundingBox();
  // 위아래에 고정된 메뉴(휴대폰 하단 메뉴 등)에 가리지 않도록 화면 가운데 쪽으로 옮긴다.
  const view = page.viewportSize();
  if (box && (box.y < 80 || box.y + box.height > view.height - 110)) {
    await page.mouse.wheel(0, box.y + box.height / 2 - view.height / 2);
    await pause(page, 350);
    box = await locator.boundingBox();
  }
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

  signup: {
    title: '회원가입', account: null, size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/signup`);
      await page.getByText('사업자 회원', { exact: true }).waitFor();
      await caption(page, '1', '회원 유형을 고릅니다: 개인회원 또는 사업자 회원');
      await click(page, page.getByText('사업자 회원', { exact: true }));
      await caption(page, '2', '로그인에 쓸 이메일과 비밀번호를 입력합니다');
      await type(page, page.getByLabel('이메일', { exact: true }), 'ceo@example.com', 55);
      await type(page, page.getByLabel('비밀번호', { exact: true }), 'Example-2026', 55);
      await caption(page, '3', '전화번호, 회사명, 사업자등록번호를 입력합니다');
      await type(page, page.getByPlaceholder('010-0000-0000'), '010-1234-5678');
      await type(page, page.getByLabel(/^회사명/), '(주)하우스임대');
      await type(page, page.getByPlaceholder('000-00-00000'), '1234567890');
      await moveTo(page, page.getByRole('button', { name: '회원가입', exact: true }).last());
      await caption(page, '✓', '회원가입을 누르고 메일의 인증 링크를 열면 3개월 무료 체험이 시작됩니다');
      await pause(page, 2000);
    },
  },

  'contract-files': {
    title: '계약서 파일 첨부와 공유', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '계약 메뉴에서 세입자 계약을 엽니다');
      await click(page, nav(page, '계약'));
      await click(page, page.getByText('최민수', { exact: true }).first(), 1000);
      await caption(page, '2', '계약서 파일을 펼치고 PDF나 사진을 고릅니다');
      await click(page, page.getByText('계약서 파일', { exact: true }), 700);
      const input = page.getByRole('dialog').locator('input[type="file"]');
      await moveTo(page, input);
      await input.setInputFiles(fixture('contract.pdf'));
      await pause(page, 700);
      await caption(page, '3', '첨부 저장을 누르면 계약서 버전으로 보관됩니다');
      await click(page, page.getByRole('button', { name: '첨부 저장' }), 1800);
      await caption(page, '4', '세입자에게 공유하면 세입자 포털에서 내려받을 수 있습니다');
      await click(page, page.getByRole('button', { name: /세입자에게 공유/ }).first(), 1500);
      await caption(page, '✓', '새 계약서를 올리면 버전이 늘어나고 예전 파일도 남습니다');
      await pause(page, 1600);
    },
  },

  'tenant-account': {
    title: '세입자 계정 발급', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '계약 메뉴에서 세입자 계약을 엽니다');
      await click(page, nav(page, '계약'));
      await click(page, page.getByText('이준호', { exact: true }).first(), 1000);
      await caption(page, '2', '세입자 계정 발급 탭을 누릅니다');
      await click(page, page.getByRole('tab', { name: '세입자 계정 발급' }), 900);
      await caption(page, '3', '자동 발급을 누르면 아이디와 비밀번호가 만들어집니다');
      await click(page, page.getByRole('button', { name: '세입자 계정 자동 발급' }), 1800);
      await caption(page, '4', '로그인 정보를 복사해 문자나 카카오톡으로 세입자에게 전달합니다');
      await moveTo(page, page.getByRole('button', { name: '로그인 정보 복사' }));
      await pause(page, 1200);
      await caption(page, '✓', '세입자는 /tenant 주소에서 이 정보로 로그인합니다');
      await pause(page, 1600);
    },
  },

  meters: {
    title: '휴대폰 검침 (엔터프라이즈)', account: 'owner', size: PHONE,
    setup() {
      psql(`INSERT INTO public.account_subscriptions (owner_id, plan, trial, ends_at) VALUES (${OWNER}, 'enterprise', false, NULL)
          ON CONFLICT (owner_id) DO UPDATE SET plan = 'enterprise', trial = false, ends_at = NULL;
        UPDATE public.buildings SET fee_items = '[{"id":"elec","label":"전기","kind":"metered","unit":"kWh"},{"id":"water","label":"수도","kind":"metered","unit":"㎥"}]'
          WHERE name = '행복빌라' AND owner_id = ${OWNER};
        INSERT INTO public.meter_readings (unit_id, item_id, month, reading)
          SELECT u.id, 'elec', to_char((now() AT TIME ZONE 'Asia/Seoul') - interval '1 month', 'YYYY-MM'), 1000 + row_number() OVER (ORDER BY u.room_number) * 137
          FROM public.units u JOIN public.buildings b ON b.id = u.building_id WHERE b.name = '행복빌라' AND b.owner_id = ${OWNER};`);
    },
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '대시보드에서 휴대폰 검침을 엽니다');
      await click(page, page.getByRole('button', { name: '휴대폰 검침' }), 1000);
      await caption(page, '2', '건물과 검침 월을 고릅니다');
      await choose(page, page.getByLabel('건물'), { label: '행복빌라' });
      await page.getByRole('heading', { name: /전기 검침/ }).waitFor();
      await caption(page, '3', '계량기 숫자를 입력하면 바로 저장되고 다음 호실로 넘어갑니다');
      for (let i = 0; i < 3; i++) {
        const input = page.locator(`#meter-${i}`);
        await type(page, input, String(1180 + i * 160), 110);
        await input.press('Enter');
        await pause(page, 500);
      }
      await caption(page, '4', '카메라 버튼으로 계량기 사진을 함께 남깁니다');
      const chooser = page.waitForEvent('filechooser');
      await click(page, page.getByRole('button', { name: /계량기 사진 찍기/ }).first(), 200);
      await (await chooser).setFiles(fixture('photo.jpg'));
      await page.getByRole('button', { name: '사진 보기' }).first().waitFor();
      await scroll(page, -300, 6);
      await caption(page, '✓', '저장한 값은 관리비 고지서 일괄 발행에 자동으로 채워집니다');
      await pause(page, 1800);
    },
  },

  'tenant-notices': {
    title: '세입자 공지 올리기', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '대시보드에서 세입자 공지를 엽니다');
      await click(page, page.getByRole('button', { name: '세입자 공지' }).first(), 1000);
      await caption(page, '2', '공지를 받을 건물을 고르고 제목과 내용을 적습니다');
      await choose(page, page.getByRole('combobox').first(), { label: '행복오피스텔' });
      await type(page, page.getByLabel(/^제목/), '엘리베이터 정기 점검 안내', 80);
      await type(page, page.getByLabel(/^내용/), '12월 15일 오후 2시~4시 엘리베이터 정기 점검이 있습니다. 계단을 이용해 주세요.', 45);
      await caption(page, '3', '공지 올리기를 누르면 세입자 포털에 표시되고 알림이 갑니다');
      await click(page, page.getByRole('button', { name: '공지 올리기' }), 1500);
      await scroll(page, 300);
      await caption(page, '✓', '올린 공지는 목록에서 제목을 눌러 확인하고 지울 수 있습니다');
      await pause(page, 1600);
    },
  },

  repairs: {
    title: '수리 요청 처리', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '대시보드의 수리 내역에서 접수된 요청을 봅니다');
      await click(page, page.getByRole('button', { name: /수리 내역/ }).first(), 1400);
      await scroll(page, 250);
      await caption(page, '2', '계약을 열어 세입자 수리 요청을 펼칩니다');
      await click(page, nav(page, '계약'));
      await click(page, page.getByText('최민수', { exact: true }).first(), 1000);
      await click(page, page.getByText('세입자 수리 요청', { exact: true }), 1000);
      await caption(page, '3', '처리 상태를 바꾸면 세입자 포털에도 바로 보입니다');
      await choose(page, page.getByLabel('욕실 수전 누수 처리 상태'), 'in_progress');
      await pause(page, 1000);
      await caption(page, '✓', '수리비는 지출로 기록해 정산과 보증금 정산에 연결합니다');
      await pause(page, 1600);
    },
  },

  expenses: {
    title: '지출 기록과 증빙 첨부', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '대시보드의 지출 내역을 엽니다');
      await click(page, page.getByRole('button', { name: /지출 내역/ }).first(), 1200);
      await caption(page, '2', '지출 등록을 누르고 건물·분류·금액을 입력합니다');
      await click(page, page.getByRole('button', { name: '지출 등록' }), 900);
      const dialog = page.getByRole('dialog');
      await choose(page, dialog.getByLabel(/^건물/), { label: '행복빌라' });
      await choose(page, dialog.getByLabel(/^분류/), 'repair');
      await type(page, dialog.getByLabel(/^지출 금액/), '180000');
      await type(page, dialog.getByPlaceholder('예: 201호 보일러 수리'), '101호 욕실 수전 교체', 70);
      await caption(page, '3', '영수증 사진이나 PDF를 증빙으로 붙입니다 (사진은 자동으로 줄여서 저장)');
      const input = dialog.locator('input[type="file"]');
      await moveTo(page, input);
      await input.setInputFiles(fixture('photo.jpg'));
      await pause(page, 800);
      await click(page, dialog.getByRole('button', { name: '저장', exact: true }), 2000);
      await caption(page, '✓', '지출은 월별 정산과 순수익 계산에 바로 반영됩니다');
      await pause(page, 1600);
    },
  },

  renewal: {
    title: '계약 만료와 갱신', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '만료예정 메뉴에서 곧 끝나는 계약을 확인합니다');
      await click(page, page.getByRole('button', { name: /^만료예정/ }).first(), 1400);
      await caption(page, '2', '계약을 열고 계약 갱신을 누릅니다');
      await click(page, nav(page, '계약'));
      await click(page, page.getByText('박지영', { exact: true }).first(), 1000);
      await click(page, page.getByRole('button', { name: '계약 갱신' }), 900);
      await caption(page, '3', '새 종료일과 새 보증금·월세·관리비를 입력합니다');
      await moveTo(page, page.getByLabel(/^새 종료일/));
      await page.getByLabel(/^새 종료일/).fill('2029-01-20');
      await pause(page, 500);
      await type(page, page.getByLabel(/^새 월세/), '620000');
      await caption(page, '4', '갱신 저장을 누르면 갱신 이력이 남고 새 조건으로 청구됩니다');
      await click(page, page.getByRole('button', { name: '갱신 저장' }), 1800);
      await caption(page, '✓', '예전 계약 조건은 갱신 이력에서 언제든 볼 수 있습니다');
      await pause(page, 1600);
    },
  },

  'move-out': {
    title: '퇴거와 보증금 정산', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '계약을 열고 입주·퇴거 및 보증금 정산을 펼칩니다');
      await click(page, nav(page, '계약'));
      await click(page, page.getByText('강서연', { exact: true }).first(), 1000);
      await click(page, page.getByText('입주·퇴거 및 보증금 정산', { exact: true }), 1000);
      await caption(page, '2', '퇴거 체크리스트를 하나씩 확인합니다');
      for (const item of ['시설 상태 및 원상복구 확인', '열쇠·출입수단 회수', '전기·수도·가스 최종 검침']) {
        await click(page, page.getByText(item, { exact: true }), 350);
      }
      await caption(page, '3', '미납액과 수리비를 불러와 보증금에서 공제합니다');
      await click(page, page.getByRole('button', { name: '미납액 불러오기' }), 1300);
      await type(page, page.getByLabel('기타 공제', { exact: true }), '50000');
      await scroll(page, 300);
      await caption(page, '✓', '돌려줄 보증금이 계산되고 정산서를 인쇄·PDF로 남길 수 있습니다');
      await pause(page, 1800);
    },
  },

  backup: {
    title: '백업과 PC 알림', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', 'PC 알림을 켜면 수리 요청·입금 같은 일을 바로 알려 줍니다');
      await moveTo(page, page.getByRole('button', { name: /PC 알림/ }).first());
      await pause(page, 1200);
      await caption(page, '2', '운영 도구에서 내 임대 자료를 백업합니다');
      await click(page, page.getByRole('button', { name: '운영 도구' }), 1200);
      const backup = page.getByRole('button', { name: '내 백업 다운로드' });
      await backup.scrollIntoViewIfNeeded();
      await pause(page, 600);
      await caption(page, '3', '내 백업 다운로드를 누르면 계약서까지 ZIP 파일 하나로 저장됩니다');
      const download = page.waitForEvent('download', { timeout: 30000 }).catch(() => null);
      await click(page, backup, 400);
      await download;
      await pause(page, 1200);
      await caption(page, '✓', '필요할 때 복원하기로 빠진 기록을 되살릴 수 있습니다');
      await moveTo(page, page.getByRole('button', { name: '복원하기' }));
      await pause(page, 1600);
    },
  },

  plans: {
    title: '요금제와 구독 신청', account: 'owner', size: DESKTOP,
    async run(page) {
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '대시보드에서 현재 요금제와 사용량, 체험 종료일을 확인합니다');
      await moveTo(page, page.locator('#plan-usage-title'));
      await pause(page, 1500);
      await caption(page, '2', '요금제 페이지에서 플랜을 비교하고 구독을 신청합니다');
      await page.goto(`${BASE}/pricing`);
      await page.getByRole('heading', { name: '하우스매니저 요금제' }).waitFor();
      await scroll(page, 250);
      await click(page, page.getByRole('button', { name: /이 플랜 구독하기/ }).nth(1), 1000);
      await caption(page, '3', '연락처를 남기면 담당자가 결제 방법을 안내합니다');
      await type(page, page.getByLabel(/^담당자 이름 또는 회사명/), '(주)행복임대 김대표', 60);
      await type(page, page.getByLabel(/^연락받을 전화번호/), '010-1234-5678');
      await caption(page, '✓', '결제가 확인되면 바로 요금제가 적용됩니다 (결제 후 10일 이내 전액 환불)');
      await pause(page, 1800);
    },
  },

  import: {
    title: '엑셀로 건물·호실·계약 가져오기', account: 'owner', size: DESKTOP,
    async run(page) {
      page.on('dialog', (dialog) => void dialog.accept());
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '대시보드에서 엑셀 가져오기를 엽니다');
      await click(page, page.getByRole('button', { name: '엑셀 가져오기' }), 1000);
      await caption(page, '2', '쓰던 서비스나 엑셀에서 내려받은 파일을 그대로 올립니다');
      const input = page.locator('input[type="file"]').first();
      await moveTo(page, page.getByText('엑셀·CSV 파일 고르기'));
      await input.setInputFiles(fixture('import-portfolio.xlsx'));
      await page.getByRole('heading', { name: '2. 열 짝짓기' }).waitFor();
      await caption(page, '3', '제목 줄을 찾고 열 이름(호수·임차인·월차임…)을 보고 자동으로 짝짓습니다');
      await scroll(page, 420, 12);
      await pause(page, 800);
      await caption(page, '4', '미리보기에서 금액·날짜를 정리해 보여 주고, 오류 줄은 빼고 가져옵니다');
      await page.getByRole('heading', { name: '3. 미리보기와 검사' }).scrollIntoViewIfNeeded();
      await scroll(page, 380, 10);
      await pause(page, 1200);
      await click(page, page.getByRole('button', { name: /줄 가져오기/ }), 2200);
      await caption(page, '✓', '한 번에 등록됐습니다. 잘못 올렸으면 24시간 안에 되돌리기로 지울 수 있습니다');
      await scroll(page, 300, 6);
      await pause(page, 1800);
    },
  },

  'import-payments': {
    title: '엑셀로 수납 내역 가져오기', account: 'owner', size: DESKTOP,
    async run(page) {
      page.on('dialog', (dialog) => void dialog.accept());
      await page.goto(`${BASE}/app`);
      await page.getByRole('heading', { name: '대시보드' }).waitFor();
      await caption(page, '1', '엑셀 가져오기에서 수납 내역 탭을 고릅니다 (계약이 먼저 등록되어 있어야 합니다)');
      await click(page, page.getByRole('button', { name: '엑셀 가져오기' }), 900);
      await click(page, page.getByRole('tab', { name: /수납 내역/ }), 800);
      await caption(page, '2', '입금 기록 엑셀을 올립니다. 월별 열(1월·2월…) 장부도 읽습니다');
      await moveTo(page, page.getByText('수납 엑셀·CSV 고르기'));
      await page.locator('input[type="file"]').first().setInputFiles(fixture('import-payments.xlsx'));
      await page.getByRole('heading', { name: '3. 미리보기와 검사' }).waitFor();
      await caption(page, '3', '건물·호실과 납부 월로 계약을 찾고, 청구액보다 많은 입금 같은 문제를 미리 걸러 냅니다');
      await page.getByRole('heading', { name: '3. 미리보기와 검사' }).scrollIntoViewIfNeeded();
      await page.getByRole('button', { name: /입금 \d+건 가져오기/ }).and(page.locator(':not([disabled])')).waitFor({ timeout: 20000 });
      await scroll(page, 300, 8);
      await pause(page, 1000);
      await click(page, page.getByRole('button', { name: /^오류 \d+/ }), 2200);
      await click(page, page.getByRole('button', { name: /^전체 \d+/ }), 1000);
      await click(page, page.getByRole('button', { name: /입금 \d+건 가져오기/ }), 2200);
      await caption(page, '✓', '직접 입력할 때와 똑같이 완납·일부 납부와 미납 목록, 정산에 바로 반영됩니다');
      await pause(page, 1800);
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
makeFixtures();
await makeImportFixtures();
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const results = [];
try {
  for (const name of names) {
    const scene = scenes[name];
    pointer.x = scene.size.width / 2; pointer.y = scene.size.height / 2;
    scene.setup?.();
    const state = scene.account ? await login(browser, scene.account, scene.size, scene.path) : undefined;
    const context = await browser.newContext({ viewport: scene.size, storageState: state, acceptDownloads: true, recordVideo: { dir: RAW, size: scene.size } });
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
