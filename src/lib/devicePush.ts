import { supabase } from '@/lib/supabase';

const publicKey = import.meta.env.VITE_DEVICE_PUSH_KEY as string | undefined;

export type DevicePushStatus = 'on' | 'off' | 'blocked' | 'unsupported' | 'unconfigured';

export const deviceNoticeLabels = {
  invoice: '새 월별 청구서 발행',
  arrears: '월세·관리비 미납 안내',
  payment: '납부 내역 변경',
  repair_submitted: '새 수리 요청 접수',
  repair_updated: '수리 요청 처리 상태 변경',
  staff_assigned: '담당 건물 권한 변경',
  notice: '임대인 공지',
  tenant_message: '새 세입자 문의',
  owner_message: '임대인 답장',
  test: 'PC 테스트 알림',
};

export interface DeviceNoticeSnapshot {
  unread: number;
  revision: number;
  items: { id: string; kind: keyof typeof deviceNoticeLabels; created_at: string; read_at: string | null }[];
}

export async function fetchDeviceNotices(signal?: AbortSignal): Promise<DeviceNoticeSnapshot> {
  const query = supabase.rpc('my_device_notices');
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  if (error) throw error;
  return data as DeviceNoticeSnapshot;
}

export type DeviceNoticeKind = keyof typeof deviceNoticeLabels;

/** 알림 하나를 읽음으로 표시한다 (알림 내역에서 눌렀을 때). */
export async function markDeviceNoticeRead(id: string) {
  const { error } = await supabase.rpc('mark_device_notice_read', { p_id: id });
  if (error) throw error;
}

export async function markDeviceNoticesRead() {
  const { error } = await supabase.rpc('mark_device_notices_read');
  if (error) throw error;
}

export function syncDeviceAppBadge(account: string | null, count = 0, revision = 0) {
  navigator.serviceWorker?.controller?.postMessage({ type: 'housemanager-badge', badge: { account, count, revision } });
}

function browserSupportsPush() {
  return window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function currentSubscription() {
  if (!browserSupportsPush()) return null;
  const registration = await navigator.serviceWorker.getRegistration('/');
  return registration?.pushManager.getSubscription() ?? null;
}

async function ownsSubscription(subscription: PushSubscription) {
  const { data, error } = await supabase.rpc('has_device_push', { p_endpoint: subscription.endpoint });
  if (error) throw error;
  return data === true;
}

export async function devicePushStatus(): Promise<DevicePushStatus> {
  if (!browserSupportsPush()) return 'unsupported';
  if (!publicKey) return 'unconfigured';
  if (Notification.permission === 'denied') return 'blocked';
  const subscription = await currentSubscription();
  return subscription && await ownsSubscription(subscription) ? 'on' : 'off';
}

export async function enableDevicePush(): Promise<DevicePushStatus> {
  if (!browserSupportsPush()) return 'unsupported';
  if (!publicKey) return 'unconfigured';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off';
  const registration = await navigator.serviceWorker.getRegistration('/');
  if (!registration?.active) throw new Error('알림 기능을 준비 중입니다. 새로고침하고 다시 시도해 주세요.');
  const existing = await registration.pushManager.getSubscription();
  if (existing) {
    if (await ownsSubscription(existing)) return 'on';
    await existing.unsubscribe();
  }
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  const keys = subscription.toJSON().keys;
  const { error } = await supabase.rpc('save_device_push', {
    p_endpoint: subscription.endpoint, p_p256dh: keys?.p256dh, p_auth_key: keys?.auth,
  });
  if (error) {
    await subscription.unsubscribe().catch(() => false);
    throw error;
  }
  return 'on';
}

export async function disableDevicePush() {
  const subscription = await currentSubscription();
  if (!subscription) return;
  const [removal, unsubscribe] = await Promise.allSettled([
    supabase.rpc('remove_device_push', { p_endpoint: subscription.endpoint }).abortSignal(AbortSignal.timeout(3000)),
    subscription.unsubscribe(),
  ]);
  if (removal.status === 'fulfilled' && !removal.value.error) return;
  if (unsubscribe.status === 'fulfilled' && unsubscribe.value) return;
  throw new Error('이 기기의 알림을 끄지 못했습니다.');
}

export async function testDevicePush() {
  const subscription = await currentSubscription();
  if (!subscription) return false;
  const { data, error } = await supabase.rpc('test_device_push', { p_endpoint: subscription.endpoint });
  if (error) throw error;
  return data === true;
}

export async function signOutWithDevicePush() {
  // An expired or unavailable push service should never prevent signing out.
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([disableDevicePush().catch(() => undefined), new Promise<void>((resolve) => { timeout = setTimeout(resolve, 4000); })]);
  } finally {
    clearTimeout(timeout);
  }
  const result = await supabase.auth.signOut();
  if (!result.error) syncDeviceAppBadge(null);
  return result;
}
