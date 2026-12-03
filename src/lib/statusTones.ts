/**
 * 상태별 색 규칙 (앱 전체 공통). 서로 다른 상태는 서로 다른 색, 같은 뜻의 상태는 같은 색을 쓴다.
 * - 계약·호실: 임대 중(파랑) · 공실(주황) · 자가 사용(돌색) · 예정(보라) · 만료 예정(자주) · 만료·종료(회청)
 * - 납부: 완납(초록) · 일부 납부(노랑) · 미납(빨강) · 납부 예정(청록) · 납부액 없음(회색)
 * - 수리: 접수(분홍) · 처리 중(짙은 청록) · 완료(연두)
 * 색만으로 구분하지 않도록 상태 글자를 늘 함께 보여 준다.
 */
export type StatusKey =
  | 'active' | 'vacant' | 'owner_use' | 'scheduled' | 'expiring' | 'ended'
  | 'paid' | 'partial' | 'unpaid' | 'due' | 'no_charge'
  | 'repair_submitted' | 'repair_in_progress' | 'repair_completed';

interface Tone { text: string; badge: string; dot: string; soft: string }

export const STATUS_TONES: Record<StatusKey, Tone> = {
  active: { text: 'text-blue-700', badge: 'bg-blue-50 text-blue-700 ring-blue-200', dot: 'bg-blue-500', soft: 'bg-blue-50' },
  vacant: { text: 'text-orange-700', badge: 'bg-orange-50 text-orange-700 ring-orange-200', dot: 'bg-orange-500', soft: 'bg-orange-50' },
  owner_use: { text: 'text-stone-600', badge: 'bg-stone-100 text-stone-700 ring-stone-300', dot: 'bg-stone-400', soft: 'bg-stone-100' },
  scheduled: { text: 'text-violet-700', badge: 'bg-violet-50 text-violet-700 ring-violet-200', dot: 'bg-violet-500', soft: 'bg-violet-50' },
  expiring: { text: 'text-fuchsia-700', badge: 'bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-200', dot: 'bg-fuchsia-500', soft: 'bg-fuchsia-50' },
  ended: { text: 'text-slate-600', badge: 'bg-slate-100 text-slate-600 ring-slate-200', dot: 'bg-slate-400', soft: 'bg-slate-100' },
  paid: { text: 'text-emerald-700', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200', dot: 'bg-emerald-500', soft: 'bg-emerald-50' },
  partial: { text: 'text-yellow-800', badge: 'bg-yellow-50 text-yellow-800 ring-yellow-300', dot: 'bg-yellow-400', soft: 'bg-yellow-50' },
  unpaid: { text: 'text-red-700', badge: 'bg-red-50 text-red-700 ring-red-200', dot: 'bg-red-500', soft: 'bg-red-50' },
  due: { text: 'text-cyan-700', badge: 'bg-cyan-50 text-cyan-800 ring-cyan-200', dot: 'bg-cyan-500', soft: 'bg-cyan-50' },
  no_charge: { text: 'text-gray-500', badge: 'bg-gray-100 text-gray-600 ring-gray-200', dot: 'bg-gray-400', soft: 'bg-gray-100' },
  repair_submitted: { text: 'text-pink-700', badge: 'bg-pink-50 text-pink-700 ring-pink-200', dot: 'bg-pink-500', soft: 'bg-pink-50' },
  repair_in_progress: { text: 'text-teal-700', badge: 'bg-teal-50 text-teal-800 ring-teal-200', dot: 'bg-teal-500', soft: 'bg-teal-50' },
  repair_completed: { text: 'text-lime-700', badge: 'bg-lime-50 text-lime-800 ring-lime-300', dot: 'bg-lime-500', soft: 'bg-lime-50' },
};

/** 원형 그래프 조각·점에 쓰는 같은 색 (Tailwind 500 단계) */
export const STATUS_HEX: Record<StatusKey, string> = {
  active: '#3b82f6', vacant: '#f97316', owner_use: '#a8a29e', scheduled: '#8b5cf6', expiring: '#d946ef', ended: '#94a3b8',
  paid: '#10b981', partial: '#facc15', unpaid: '#ef4444', due: '#06b6d4', no_charge: '#9ca3af',
  repair_submitted: '#ec4899', repair_in_progress: '#14b8a6', repair_completed: '#84cc16',
};

/** 상태 글자 색 (목록 숫자·문구 옆에 쓴다) */
export const statusText = (key: StatusKey) => STATUS_TONES[key].text;

/** 상태 배지 클래스: 둥근 배경 + 글자색 + 얇은 테두리 */
export const statusBadge = (key: StatusKey) => `inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${STATUS_TONES[key].badge}`;

/** 데이터의 상태 값을 색 규칙 이름으로 바꾼다. */
export const paymentStatusKey = (status: 'paid' | 'partial' | 'unpaid' | 'scheduled' | 'no-charge') =>
  (status === 'scheduled' ? 'due' : status === 'no-charge' ? 'no_charge' : status) as StatusKey;
export const repairStatusKey = (status: 'submitted' | 'in_progress' | 'completed') => `repair_${status}` as StatusKey;
export const contractPhaseKey = (phase: 'current' | 'scheduled' | 'expired' | 'terminated' | 'previous') =>
  (phase === 'current' ? 'active' : phase === 'scheduled' ? 'scheduled' : 'ended') as StatusKey;
