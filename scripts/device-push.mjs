import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import webPush from 'web-push';

const notices = {
  invoice: { body: '새 월별 청구서가 발행됐습니다.', path: '/tenant' },
  arrears: { body: '월세·관리비 미납 안내가 도착했습니다. 납부 내역을 확인해 주세요.', path: '/tenant' },
  payment: { body: '납부 내역이 업데이트됐습니다.', path: '/tenant' },
  repair_submitted: { body: '새 수리 요청이 접수됐습니다.', path: '/' },
  repair_updated: { body: '수리 요청의 처리 상태가 변경됐습니다.', path: '/tenant' },
  staff_assigned: { body: '담당 건물 권한이 변경됐습니다.', path: '/app' },
  notice: { body: '임대인 공지사항이 도착했습니다.', path: '/tenant' },
  tenant_message: { body: '세입자 문의가 도착했습니다.', path: '/app' },
  owner_message: { body: '임대인이 문의에 답장했습니다.', path: '/tenant' },
  test: { body: '이 기기의 하우스매니저 테스트 알림입니다.' },
  admin_signup: { body: '새 회원이 가입했습니다.', path: '/admin' },
  admin_board: { body: '문의게시판에 새 글이 올라왔습니다.', path: '/qna?waiting=1' },
  admin_inquiry: { body: '새 요금제 문의가 접수됐습니다.', path: '/admin' },
  admin_daily: { body: '어제 운영 요약이 도착했습니다.', path: '/admin' },
  board_answer: { body: '문의게시판 글에 답변이 달렸습니다.', path: '/qna?mine=1' },
};

export function loadPushKeys(path) {
  if (!existsSync(path)) {
    writeFileSync(path, JSON.stringify(webPush.generateVAPIDKeys()), { flag: 'wx', mode: 0o600 });
  }
  const { publicKey, privateKey } = JSON.parse(readFileSync(path, 'utf8'));
  if (!/^[A-Za-z0-9_-]{87}$/.test(publicKey ?? '') || !/^[A-Za-z0-9_-]{43}$/.test(privateKey ?? '')) {
    throw new Error('The local web push keys are invalid.');
  }
  return { publicKey, privateKey };
}

function isPushEndpoint(value) {
  let endpoint;
  try { endpoint = new URL(value); } catch { return false; }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.port || endpoint.hash) return false;
  const host = endpoint.hostname;
  return host === 'fcm.googleapis.com' || ['notify.windows.com', 'wns.windows.com', 'push.services.mozilla.com', 'push.apple.com']
    .some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export async function deliverDevicePush(delivery, vapidDetails, send = webPush.sendNotification) {
  if (!Object.hasOwn(notices, delivery.kind) || !isPushEndpoint(delivery.endpoint)) return 'gone';
  try {
    await send({ endpoint: delivery.endpoint, keys: { p256dh: delivery.p256dh, auth: delivery.auth_key } }, JSON.stringify({
      ...notices[delivery.kind],
      // 운영 알림은 짧은 상세 문구(연락처 없음)를 잠금 화면 본문으로 쓴다.
      ...(typeof delivery.detail === 'string' && delivery.detail ? { body: delivery.detail.slice(0, 120) } : {}),
      id: delivery.id,
      badge: { account: delivery.account_id, count: delivery.badge_count, revision: delivery.badge_revision },
    }), { vapidDetails, TTL: 3600, timeout: 8000 });
    return 'sent';
  } catch (error) {
    const status = error?.statusCode;
    if (status === 404 || status === 410) return 'gone';
    if (status && status < 500 && status !== 429) return 'discard';
    return 'retry';
  }
}

export function startDevicePush({ restOrigin, serviceToken, vapidDetails }) {
  let running = false;
  let stopped = false;
  let lastError = false;

  async function rpc(name, body) {
    const response = await fetch(`${restOrigin}/rpc/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceToken()}` },
      body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Device push database request failed');
    return response.status === 204 ? null : response.json();
  }

  async function drain() {
    if (running || stopped) return;
    running = true;
    try {
      const lease = randomUUID();
      const deliveries = await rpc('claim_device_push_with_badge', { p_lease: lease });
      if (stopped) return;
      const results = await Promise.allSettled(deliveries.map(async (delivery) => {
        const result = await deliverDevicePush(delivery, vapidDetails);
        await rpc('finish_device_push', { p_id: delivery.id, p_lease: lease, p_result: result });
      }));
      if (results.some(({ status }) => status === 'rejected')) throw new Error('Unacknowledged device push delivery');
      lastError = false;
    } catch {
      if (!stopped && !lastError) console.error('PC notification delivery stopped responding. The server will retry.');
      lastError = true;
    } finally {
      running = false;
    }
  }

  void drain();
  const timer = setInterval(drain, 8000);
  timer.unref();
  return () => { stopped = true; clearInterval(timer); };
}
