import { supabase } from '@/lib/supabase';

/** 문의게시판 (/qna): 누구나 읽고, 로그인한 회원이 쓴다. 비밀글은 글쓴이와 운영자만 본다. */
export const boardCategories = [
  { id: 'usage', label: '이용 방법' },
  { id: 'bug', label: '오류 신고' },
  { id: 'billing', label: '요금·결제' },
  { id: 'idea', label: '기능 제안' },
  { id: 'etc', label: '기타' },
] as const;

export type BoardCategory = (typeof boardCategories)[number]['id'];

export function boardCategoryLabel(id: string) {
  return boardCategories.find((category) => category.id === id)?.label ?? '기타';
}

export function isBoardCategory(value: string | null): value is BoardCategory {
  return boardCategories.some((category) => category.id === value);
}

export interface BoardRow {
  id: string;
  category: BoardCategory;
  /** 남의 비밀글이면 null */
  title: string | null;
  author_label: string;
  secret: boolean;
  status: 'waiting' | 'answered';
  hidden: boolean;
  reply_count: number;
  /** 조회 수 (같은 창에서는 글마다 한 번만 센다) */
  view_count: number;
  created_at: string;
  mine: boolean;
}

export interface BoardList {
  total: number;
  page_size: number;
  rows: BoardRow[];
  admin: boolean;
  signed_in: boolean;
}

export interface BoardReply {
  id: string;
  from_admin: boolean;
  body: string;
  created_at: string;
  author_label: string;
  mine: boolean;
}

export type BoardPost =
  | { id: string; locked: true; category: BoardCategory; author_label: string; secret: true; status: BoardRow['status']; created_at: string; view_count: number }
  | {
    id: string; locked: false; category: BoardCategory; title: string; body: string; author_label: string; secret: boolean;
    status: BoardRow['status']; hidden: boolean; created_at: string; updated_at: string; view_count: number;
    mine: boolean; admin: boolean; can_reply: boolean; can_edit: boolean; replies: BoardReply[];
  };

export interface BoardFilter {
  page: number;
  category: BoardCategory | null;
  mine: boolean;
  waiting: boolean;
}

export const BOARD_LIMITS = { title: 120, body: 5000, reply: 3000 };

export const boardDate = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' });
export const boardShortDate = new Intl.DateTimeFormat('ko-KR', { month: '2-digit', day: '2-digit', timeZone: 'Asia/Seoul' });

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isBoardId = (value: string | null): value is string => value !== null && uuid.test(value);

/** 주소의 검색어(?page=2&category=bug&mine=1&waiting=1)를 목록 조건으로 바꾼다. */
export function readBoardFilter(search: string): BoardFilter {
  const params = new URLSearchParams(search);
  const page = params.get('page') ?? '';
  const category = params.get('category');
  return {
    page: /^[1-9][0-9]{0,4}$/.test(page) ? Number(page) : 1,
    category: isBoardCategory(category) ? category : null,
    mine: params.get('mine') === '1',
    waiting: params.get('waiting') === '1',
  };
}

export function boardListHref(filter: Partial<BoardFilter>) {
  const params = new URLSearchParams();
  if (filter.category) params.set('category', filter.category);
  if (filter.mine) params.set('mine', '1');
  if (filter.waiting) params.set('waiting', '1');
  if (filter.page && filter.page > 1) params.set('page', String(filter.page));
  const query = params.toString();
  return query ? `/qna?${query}` : '/qna';
}

export async function fetchBoardList(filter: BoardFilter, signal?: AbortSignal): Promise<BoardList> {
  const query = supabase.rpc('board_list', {
    p_page: filter.page, p_category: filter.category, p_mine: filter.mine, p_waiting: filter.waiting,
  });
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  if (error) throw error;
  return data as BoardList;
}

export async function fetchBoardPost(id: string, signal?: AbortSignal): Promise<BoardPost | null> {
  const query = supabase.rpc('board_post', { p_id: id });
  const { data, error } = await (signal ? query.abortSignal(signal) : query);
  if (error) throw error;
  return (data as BoardPost | null) ?? null;
}

/** 글을 열면 조회 수를 1 올린다. 같은 창에서 다시 열거나 새로고침한 것은 세지 않는다. */
export function markBoardViewed(id: string) {
  const key = 'hm-board-viewed';
  let seen: string[] = [];
  try { seen = JSON.parse(sessionStorage.getItem(key) ?? '[]') as string[]; } catch { seen = []; }
  if (seen.includes(id)) return;
  try { sessionStorage.setItem(key, JSON.stringify([...seen, id].slice(-200))); } catch { /* 저장 불가여도 진행 */ }
  void supabase.rpc('board_mark_viewed', { p_id: id }).then(() => undefined, () => undefined);
}

function messageOf(error: { message?: string; code?: string }, fallback: string) {
  // 서버가 알려 주는 한국어 안내(권한, 하루 글 수 제한 등)는 그대로 보여 준다.
  return error.message && /[가-힣]/.test(error.message) ? error.message : fallback;
}

export interface BoardDraft {
  category: BoardCategory;
  title: string;
  body: string;
  secret: boolean;
}

export function validateBoardDraft(draft: BoardDraft) {
  if (!draft.title.trim()) return '제목을 입력해 주세요.';
  if (draft.title.trim().length > BOARD_LIMITS.title) return `제목은 ${BOARD_LIMITS.title}자까지 쓸 수 있습니다.`;
  if (!draft.body.trim()) return '내용을 입력해 주세요.';
  if (draft.body.trim().length > BOARD_LIMITS.body) return `내용은 ${BOARD_LIMITS.body.toLocaleString('ko-KR')}자까지 쓸 수 있습니다.`;
  return '';
}

export async function createBoardPost(draft: BoardDraft) {
  const { data, error } = await supabase.rpc('board_create', {
    p_category: draft.category, p_title: draft.title, p_body: draft.body, p_secret: draft.secret,
  });
  if (error) throw new Error(messageOf(error, '글을 올리지 못했습니다. 잠시 후 다시 시도해 주세요.'));
  return data as string;
}

export async function updateBoardPost(id: string, draft: BoardDraft) {
  const { error } = await supabase.rpc('board_update', {
    p_id: id, p_category: draft.category, p_title: draft.title, p_body: draft.body, p_secret: draft.secret,
  });
  if (error) throw new Error(messageOf(error, '글을 고치지 못했습니다. 잠시 후 다시 시도해 주세요.'));
}

export async function deleteBoardPost(id: string) {
  const { error } = await supabase.rpc('board_delete', { p_id: id });
  if (error) throw new Error(messageOf(error, '글을 지우지 못했습니다. 잠시 후 다시 시도해 주세요.'));
}

export async function replyBoardPost(id: string, body: string) {
  const { error } = await supabase.rpc('board_reply', { p_post: id, p_body: body });
  if (error) throw new Error(messageOf(error, '답글을 올리지 못했습니다. 잠시 후 다시 시도해 주세요.'));
}

export async function setBoardPostHidden(id: string, hidden: boolean) {
  const { error } = await supabase.rpc('board_set_hidden', { p_id: id, p_hidden: hidden });
  if (error) throw new Error(messageOf(error, '숨김 상태를 바꾸지 못했습니다.'));
}

/** 목록 번호: 최신 글이 가장 큰 번호 */
export function boardListNumber(total: number, page: number, pageSize: number, index: number) {
  return total - (page - 1) * pageSize - index;
}
