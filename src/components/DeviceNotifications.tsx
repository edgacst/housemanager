import { useCallback, useEffect, useState } from 'react';
import { Bell, ChevronRight } from 'lucide-react';
import { Button } from '@/components/forms';
import { Modal } from '@/components/Modal';
import { useAuth } from '@/lib/auth';
import {
  deviceNoticeLabels, devicePushStatus, disableDevicePush, enableDevicePush, fetchDeviceNotices, rememberPushOptOut, restoreDevicePush,
  markDeviceNoticeRead, markDeviceNoticesRead, syncDeviceAppBadge, testDevicePush, type DeviceNoticeKind, type DeviceNoticeSnapshot, type DevicePushStatus,
} from '@/lib/devicePush';

const descriptions: Record<DevicePushStatus, string> = {
  on: '이 기기의 알림이 켜져 있습니다.',
  off: '이 기기의 알림을 켜면 확인할 일이 생겼을 때 PC 알림을 받습니다.',
  blocked: '브라우저의 사이트 설정에서 하우스매니저 알림을 허용한 뒤 다시 열어 주세요.',
  unsupported: '이 브라우저나 주소는 PC 알림을 지원하지 않습니다.',
  unconfigured: '이 서버에는 PC 알림이 아직 설정되지 않았습니다.',
};

const noticeDate = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' });

/**
 * onOpen: 알림 내역의 한 줄을 누르면 그 알림 종류에 맞는 화면으로 이동한다.
 * opensSomewhere: 이동할 화면이 있는 알림 종류인지 (없으면 누를 수 없는 줄로 보인다)
 */
interface NoticeLinks { onOpen?: (kind: DeviceNoticeKind) => void; opensSomewhere?: (kind: DeviceNoticeKind) => boolean }

export function DeviceNotifications({ onOpen, opensSomewhere }: NoticeLinks = {}) {
  const account = useAuth().session?.user.id;
  return account ? <AccountNotifications key={account} account={account} onOpen={onOpen} opensSomewhere={opensSomewhere} /> : null;
}

function AccountNotifications({ account, onOpen, opensSomewhere }: { account: string } & NoticeLinks) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<DevicePushStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [inbox, setInbox] = useState<DeviceNoticeSnapshot | null>(null);
  const [inboxError, setInboxError] = useState('');
  const unread = inbox?.unread ?? 0;

  const loadInbox = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await fetchDeviceNotices(signal);
      if (signal?.aborted) return;
      setInbox((current) => current && current.revision > next.revision ? current : next);
      setInboxError('');
    } catch {
      if (!signal?.aborted) setInboxError('알림 내역을 불러오지 못했습니다.');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => { void loadInbox(controller.signal); };
    const onPush = (event: MessageEvent) => {
      if (event.data?.type === 'housemanager-device-push') refresh();
    };
    refresh();
    window.addEventListener('focus', refresh);
    navigator.serviceWorker?.addEventListener('message', onPush);
    navigator.serviceWorker?.addEventListener('controllerchange', refresh);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 30000);
    return () => {
      controller.abort();
      window.removeEventListener('focus', refresh);
      navigator.serviceWorker?.removeEventListener('message', onPush);
      navigator.serviceWorker?.removeEventListener('controllerchange', refresh);
      window.clearInterval(interval);
    };
  }, [loadInbox]);

  useEffect(() => {
    if (inbox) syncDeviceAppBadge(account, inbox.unread, inbox.revision);
  }, [account, inbox]);

  // 다시 로그인했을 때: 이미 알림을 허용한 브라우저면 [알림 켜기]를 또 누르지 않아도 되게 한다.
  useEffect(() => {
    void restoreDevicePush(account).then((restored) => { if (restored) setStatus('on'); });
  }, [account]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let cancelled = false;
    void loadInbox(controller.signal);
    devicePushStatus().then((next) => { if (!cancelled) setStatus(next); })
      .catch(() => { if (!cancelled) setError('알림 설정을 불러오지 못했습니다.'); });
    return () => { cancelled = true; controller.abort(); };
  }, [open, loadInbox]);

  async function change(action: 'enable' | 'disable' | 'test') {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (action === 'enable') {
        const next = await enableDevicePush();
        setStatus(next);
        if (next === 'on') rememberPushOptOut(account, false);
      }
      if (action === 'disable') {
        await disableDevicePush();
        rememberPushOptOut(account, true);
        setStatus('off');
      }
      if (action === 'test') {
        const queued = await testDevicePush();
        setNotice(queued ? '테스트 알림을 요청했습니다. 잠시 후 PC 알림을 확인해 주세요.' : '등록 상태를 확인하거나 1분 뒤 다시 시도해 주세요.');
        if (queued) await loadInbox();
      }
    } catch (err) {
      setError(err instanceof DOMException ? '브라우저 알림 서비스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.'
        : err instanceof Error ? err.message : 'PC 알림 설정을 처리하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  async function openItem(item: DeviceNoticeSnapshot['items'][number]) {
    if (!item.read_at) await markDeviceNoticeRead(item.id).catch(() => undefined);
    setOpen(false);
    onOpen?.(item.kind);
    void loadInbox();
  }

  async function markAllRead() {
    if (busy) return;
    setBusy(true);
    setInboxError('');
    try {
      await markDeviceNoticesRead();
      await loadInbox();
    } catch {
      setInboxError('알림을 읽음 처리하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" variant="secondary" onClick={() => { setStatus(null); setError(''); setNotice(''); setOpen(true); }}>
        <Bell aria-hidden="true" className="h-4 w-4" /> <span className="hidden sm:inline">PC </span>알림
        {unread > 0 && <span className="min-w-5 rounded-full bg-red-600 px-1 text-xs leading-5 text-white">
          <span className="sr-only">읽지 않은 알림 </span>{unread > 99 ? '99+' : unread}<span className="sr-only">건</span>
        </span>}
      </Button>
      <Modal open={open} title="PC 알림 설정" onClose={() => { if (!busy) setOpen(false); }}>
        <div className="space-y-3">
          {status && <p className="text-sm text-gray-700">{descriptions[status]}</p>}
          {!status && !error && <p role="status" className="text-sm text-gray-600">이 기기의 알림 설정을 확인하는 중입니다.</p>}
          <div className="flex flex-wrap gap-2">
            {status === 'off' && <Button type="button" disabled={busy} onClick={() => change('enable')}>알림 켜기</Button>}
            {status === 'on' && <>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => change('test')}>테스트 알림</Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => change('disable')}>알림 끄기</Button>
            </>}
          </div>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {notice && <p role="status" className="text-sm text-blue-900">{notice}</p>}
          <section className="space-y-2 border-t border-gray-100 pt-3">
            <div className="flex min-h-9 items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-gray-900">알림 내역</h3>
              {unread > 0 && <Button type="button" variant="secondary" className="px-2 py-1" disabled={busy} onClick={markAllRead}>모두 읽음</Button>}
            </div>
            {inboxError && <p role="alert" className="text-sm text-red-700">{inboxError}</p>}
            {!inbox && !inboxError && <p role="status" className="text-sm text-gray-600">알림 내역을 불러오는 중입니다.</p>}
            {inbox?.items.length === 0 && <p className="text-sm text-gray-600">받은 알림이 없습니다.</p>}
            {!!inbox?.items.length && <ul className="overflow-hidden rounded-lg border border-gray-100">
              {inbox.items.map((item) => {
                const linked = Boolean(onOpen && opensSomewhere?.(item.kind));
                const body = <>
                  <span className="min-w-0">
                    {deviceNoticeLabels[item.kind] ?? '알림'}
                    {item.detail && <span className="block break-words text-xs font-normal text-gray-700">{item.detail}</span>}
                    {!item.read_at && <span className="sr-only"> · 읽지 않음</span>}
                    <time dateTime={item.created_at} className="block text-xs font-normal text-gray-600">{noticeDate.format(new Date(item.created_at))}</time>
                  </span>
                  {linked && <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-gray-400" />}
                </>;
                const tone = item.read_at ? 'text-gray-700' : 'bg-blue-50 font-semibold text-gray-900';
                return <li key={item.id} className="border-b border-gray-100 last:border-b-0">
                  {linked ? (
                    <button type="button" onClick={() => void openItem(item)} aria-label={`${deviceNoticeLabels[item.kind]} 자세히 보기`}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-blue-100/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${tone}`}>{body}</button>
                  ) : <div className={`flex items-center justify-between gap-2 px-3 py-2 text-sm ${tone}`}>{body}</div>}
                </li>;
              })}
            </ul>}
          </section>
        </div>
      </Modal>
    </>
  );
}
