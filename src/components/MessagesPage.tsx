import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, MessagesSquare } from 'lucide-react';
import { ChatBox } from '@/components/ChatBox';
import { formatBuildingRoom } from '@/lib/format';
import { chatTime, fetchMessageThreads, type MessageThread } from '@/lib/messages';
import { useTeamAccess } from '@/lib/teamAccess';

/** 세입자 문의함: 세입자 포털에서 온 1:1 문의를 계약별 대화로 보고 답한다. */
export function MessagesPage({ backAction }: { backAction: ReactNode }) {
  const { can } = useTeamAccess();
  const [threads, setThreads] = useState<MessageThread[] | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setThreads(await fetchMessageThreads()); setError(''); }
    catch (loadError) { setError(loadError instanceof Error ? loadError.message : '문의 목록을 불러오지 못했습니다.'); }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const active = threads?.find((thread) => thread.contract_id === selected) ?? null;
  const unread = (threads ?? []).reduce((sum, thread) => sum + thread.unread, 0);

  return (
    <div className="space-y-5">
      {backAction}
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900"><MessagesSquare className="h-6 w-6" aria-hidden="true" /> 세입자 문의</h1>
        <p className="mt-1 text-sm text-gray-600">세입자가 세입자 포털에서 보낸 1:1 문의입니다. 답장하면 세입자 포털에 보이고, 알림을 켠 세입자에게 알림이 갑니다. {unread > 0 && <strong className="text-blue-700">안 읽은 문의 {unread}건</strong>}</p>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!error && !threads && <p role="status" className="text-sm text-gray-500">불러오는 중…</p>}
      {threads?.length === 0 && (
        <p className="rounded-2xl bg-white p-5 text-sm text-gray-600 shadow-sm">아직 받은 문의가 없습니다. 세입자 계정을 발급하면 세입자가 포털의 "임대인에게 문의"에서 메시지를 보낼 수 있습니다.</p>
      )}
      {threads && threads.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
          <ul className={`space-y-2 ${active ? 'hidden lg:block' : ''}`} aria-label="문의 대화 목록">
            {threads.map((thread) => (
              <li key={thread.contract_id}>
                <button type="button" onClick={() => setSelected(thread.contract_id)} aria-current={selected === thread.contract_id ? 'true' : undefined}
                  className={`w-full rounded-2xl border p-3 text-left shadow-sm transition ${selected === thread.contract_id ? 'border-blue-500 bg-blue-50' : 'border-transparent bg-white hover:bg-gray-50'}`}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate font-bold text-gray-900">{thread.tenant_name}</span>
                    <span className="shrink-0 text-xs text-gray-400">{chatTime(thread.last_at)}</span>
                  </span>
                  <span className="block truncate text-xs text-gray-500">{formatBuildingRoom(thread.building_name, thread.room_number)}</span>
                  <span className="mt-1 flex items-center justify-between gap-2">
                    <span className={`truncate text-sm ${thread.unread ? 'font-semibold text-gray-900' : 'text-gray-600'}`}>{thread.last_from_tenant ? '' : '나: '}{thread.last_body}</span>
                    {thread.unread > 0 && <span className="grid min-w-5 shrink-0 place-items-center rounded-full bg-red-500 px-1.5 text-xs font-bold text-white">{thread.unread}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {active ? (
            <section className="rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="chat-title">
              <div className="mb-3 flex items-center gap-2">
                <button type="button" className="grid size-9 place-items-center rounded-lg hover:bg-gray-100 lg:hidden" aria-label="목록으로" onClick={() => setSelected(null)}><ArrowLeft size={18} aria-hidden="true" /></button>
                <div className="min-w-0">
                  <h2 id="chat-title" className="truncate font-bold text-gray-900">{active.tenant_name}</h2>
                  <p className="truncate text-xs text-gray-500">{formatBuildingRoom(active.building_name, active.room_number)}</p>
                </div>
              </div>
              <ChatBox key={active.contract_id} contractId={active.contract_id} as="owner" otherName={active.tenant_name}
                canSend={can('manage') || can('payments')} onRead={() => { if (active.unread) void load(); }} />
            </section>
          ) : <p className="hidden rounded-2xl bg-white p-8 text-center text-sm text-gray-500 shadow-sm lg:block">왼쪽에서 대화를 고르세요.</p>}
        </div>
      )}
    </div>
  );
}
