import { supabase } from '@/lib/supabase';

/** 세입자 1:1 문의: 계약마다 세입자와 회사가 주고받는 대화 */
export interface ChatMessage { id: string; from_tenant: boolean; body: string; created_at: string; read_at: string | null }

export interface MessageThread {
  contract_id: string;
  tenant_name: string;
  building_name: string;
  room_number: string;
  last_body: string;
  last_at: string;
  last_from_tenant: boolean;
  unread: number;
}

function failure(error: { code?: string; message: string }, fallback: string) {
  return new Error(error.code === 'P0001' || error.code === '42501' ? error.message : fallback);
}

export async function fetchMessageThreads(): Promise<MessageThread[]> {
  const { data, error } = await supabase.rpc('owner_message_threads');
  if (error) throw failure(error, '문의 목록을 불러오지 못했습니다.');
  return (data ?? []) as MessageThread[];
}

export async function fetchUnreadMessages(): Promise<number> {
  const { data, error } = await supabase.rpc('owner_unread_messages');
  if (error) return 0;
  return Number(data ?? 0);
}

/** 대화를 열면 상대가 보낸 메시지를 읽음으로 표시한다. */
export async function fetchThread(contractId: string, as: 'owner' | 'tenant'): Promise<ChatMessage[]> {
  const { data, error } = await supabase.rpc(as === 'owner' ? 'owner_message_thread' : 'tenant_message_thread', { p_contract: contractId });
  if (error) throw failure(error, '대화를 불러오지 못했습니다.');
  return (data ?? []) as ChatMessage[];
}

export async function sendMessage(contractId: string, body: string, as: 'owner' | 'tenant') {
  const text = body.trim();
  if (!text) throw new Error('보낼 내용을 입력해 주세요.');
  if (text.length > 2000) throw new Error('2000자까지 보낼 수 있습니다.');
  const { error } = await supabase.rpc(as === 'owner' ? 'owner_send_message' : 'tenant_send_message', { p_contract: contractId, p_body: text });
  if (error) throw failure(error, '보내지 못했습니다. 다시 시도해 주세요.');
}

/** "오후 3:05", 오늘이 아니면 "12.01 오후 3:05" */
export function chatTime(iso: string) {
  const date = new Date(iso);
  const time = date.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return time;
  return `${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')} ${time}`;
}
