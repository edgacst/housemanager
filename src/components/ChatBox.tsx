import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Send } from 'lucide-react';
import { chatTime, fetchThread, sendMessage, type ChatMessage } from '@/lib/messages';

/**
 * 대화창: 대표 화면(as=owner)과 세입자 포털(as=tenant)에서 같이 쓴다.
 * 내가 보낸 말은 오른쪽(파랑), 상대가 보낸 말은 왼쪽(회색). 20초마다 새 메시지를 확인한다.
 */
export function ChatBox({ contractId, as, canSend, otherName, onRead }: {
  contractId: string; as: 'owner' | 'tenant'; canSend: boolean; otherName: string; onRead?: () => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;

  const load = useCallback(async () => {
    try {
      setMessages(await fetchThread(contractId, as));
      onReadRef.current?.();
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : '대화를 불러오지 못했습니다.'); }
  }, [contractId, as]);

  useEffect(() => {
    setMessages(null);
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 20_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [messages?.length]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError('');
    try {
      await sendMessage(contractId, text, as);
      setText('');
      await load();
    } catch (sendError) { setError(sendError instanceof Error ? sendError.message : '보내지 못했습니다.'); }
    finally { setBusy(false); }
  }

  const mine = (message: ChatMessage) => (as === 'tenant' ? message.from_tenant : !message.from_tenant);
  return (
    <div className="flex min-h-0 flex-col">
      <div ref={list} className="max-h-[26rem] min-h-[14rem] space-y-2 overflow-y-auto rounded-xl bg-gray-50 p-3" aria-live="polite" aria-label="대화 내용">
        {!messages && !error && <p role="status" className="text-sm text-gray-500">불러오는 중…</p>}
        {messages?.length === 0 && <p className="py-8 text-center text-sm text-gray-500">{as === 'tenant' ? '궁금한 점을 남기면 임대인이 답해 드립니다.' : '아직 주고받은 문의가 없습니다.'}</p>}
        {messages?.map((message) => (
          <div key={message.id} className={`flex ${mine(message) ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[80%] ${mine(message) ? 'items-end' : 'items-start'} flex flex-col`}>
              {!mine(message) && <span className="mb-0.5 text-xs font-semibold text-gray-500">{otherName}</span>}
              <p className={`whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm ${mine(message) ? 'rounded-br-md bg-blue-600 text-white' : 'rounded-bl-md bg-white text-gray-900 shadow-sm'}`}>{message.body}</p>
              <span className="mt-0.5 text-[0.7rem] text-gray-400">
                {chatTime(message.created_at)}{mine(message) && (message.read_at ? ' · 읽음' : ' · 안 읽음')}
              </span>
            </div>
          </div>
        ))}
      </div>
      {canSend ? (
        <form onSubmit={submit} className="mt-2 flex items-end gap-2">
          <label className="sr-only" htmlFor={`chat-${contractId}`}>보낼 내용</label>
          <textarea id={`chat-${contractId}`} rows={2} maxLength={2000} value={text} disabled={busy} placeholder={as === 'tenant' ? '임대인에게 보낼 내용을 적으세요' : '답장을 적으세요'}
            className="min-h-11 flex-1 resize-none rounded-xl border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(event); } }} />
          <button type="submit" disabled={busy || !text.trim()} aria-label="보내기"
            className="grid size-11 shrink-0 place-items-center rounded-xl bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40">
            <Send size={18} aria-hidden="true" />
          </button>
        </form>
      ) : <p className="mt-2 text-xs text-gray-500">조회 전용 권한이라 답장할 수 없습니다.</p>}
      {canSend && <p className="mt-1 text-[0.7rem] text-gray-400">Enter로 보내기 · Shift+Enter로 줄 바꿈</p>}
      {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
    </div>
  );
}
