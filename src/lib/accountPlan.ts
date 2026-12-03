import { supabase } from '@/lib/supabase';

export type PlanId = 'free' | 'starter' | 'pro' | 'enterprise';

export const PLAN_LABELS: Record<PlanId, string> = { free: '무료', starter: '스타터', pro: '프로', enterprise: '엔터프라이즈' };

/** null = 제한 없음 */
export interface PlanLimits { buildings: number | null; units: number | null; members: number | null; storage_gb: number | null; storage_mb?: number | null }

export interface AccountPlan {
  plan: PlanId;
  saved_plan: PlanId;
  /** 가입 후 3개월 무료 체험 중인지 */
  trial: boolean;
  ends_at: string | null;
  /** (예전 방식) 이용 기간이 끝나 잠긴 상태. 지금은 기간이 끝나면 무료 플랜으로 바뀌어 항상 false */
  expired: boolean;
  /** 체험·유료 기간이 끝나 무료 플랜으로 바뀐 상태 */
  lapsed?: boolean;
  lapsed_trial?: boolean;
  lapsed_on?: string | null;
  limits: PlanLimits;
  /** 사이트 운영자 계정: 요금제 제한·기간 없음 */
  operator?: boolean;
  /** 프로 기능(자동 안내, 부가세 자료, 팀원 건물별 담당)을 쓸 수 있는지 */
  pro_features?: boolean;
}

export interface PlanUsage extends AccountPlan {
  /** storage_bytes: 계약서·수리 사진·지출 증빙 파일이 차지하는 공간 */
  usage: { buildings: number; units: number; members: number; storage_bytes: number };
  /** 처리 전인 구독 신청 */
  request: { plan: 'starter' | 'pro'; created_at: string } | null;
}

export async function fetchOwnerPlanUsage(): Promise<PlanUsage> {
  const { data, error } = await supabase.rpc('owner_plan_usage');
  if (error || !data) throw new Error(error?.message ?? '요금제 정보를 불러오지 못했습니다.');
  return data as PlanUsage;
}

/** 사용량 표시: "4 / 10" 또는 "4 / 제한 없음" */
export function usageText(used: number, limit: number | null, unit: string) {
  return limit === null ? `${used.toLocaleString('ko-KR')}${unit} / 제한 없음` : `${used.toLocaleString('ko-KR')} / ${limit.toLocaleString('ko-KR')}${unit}`;
}

/** 저장 공간 표시: "312.4MB / 1GB" (한도는 MB 단위) */
export function storageText(bytes: number, limitMb: number | null) {
  const used = bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)}GB` : `${(bytes / 1024 ** 2).toFixed(bytes ? 1 : 0)}MB`;
  if (limitMb === null) return `${used} / 제한 없음`;
  return `${used} / ${limitMb % 1024 === 0 ? `${(limitMb / 1024).toLocaleString('ko-KR')}GB` : `${limitMb.toLocaleString('ko-KR')}MB`}`;
}

/** 저장 공간 한도(MB). 예전 응답(storage_gb만 있음)도 읽는다 */
export function storageLimitMb(limits: PlanLimits) {
  if (limits.storage_mb !== undefined) return limits.storage_mb;
  return limits.storage_gb == null ? null : limits.storage_gb * 1024;
}

/** 한도 대비 사용 비율(0~1). 제한이 없거나 한도가 0이면 null */
export function usageRatio(used: number, limit: number | null) {
  return limit === null || limit === 0 ? null : Math.min(used / limit, 1);
}

/** 기간 종료까지 남은 일수(오늘 포함 기준). 종료일이 없으면 null */
export function daysLeft(endsAt: string | null, today: string) {
  if (!endsAt) return null;
  return Math.round((Date.parse(endsAt) - Date.parse(today)) / 86_400_000);
}

export interface AdminPlanInput {
  ownerId: string;
  plan: PlanId;
  endsAt: string;
  maxBuildings: string;
  maxUnits: string;
  maxMembers: string;
  maxStorageGb: string;
  note: string;
  trial: boolean;
}

function optionalCount(value: string, label: string, min: number) {
  const text = value.trim();
  if (!text) return null;
  if (!/^\d+$/.test(text) || Number(text) < min || Number(text) > 1_000_000) throw new Error(`${label}는 ${min} 이상의 숫자로 입력하거나 비워 두세요. (비우면 제한 없음)`);
  return Number(text);
}

export async function saveAccountPlan(input: AdminPlanInput): Promise<AccountPlan> {
  const enterprise = input.plan === 'enterprise';
  const { data, error } = await supabase.rpc('site_admin_set_plan', {
    p_owner: input.ownerId, p_plan: input.plan, p_ends_at: input.endsAt || null,
    p_max_buildings: enterprise ? optionalCount(input.maxBuildings, '건물 수', 1) : null,
    p_max_units: enterprise ? optionalCount(input.maxUnits, '호실 수', 1) : null,
    p_max_members: enterprise ? optionalCount(input.maxMembers, '팀원 수', 0) : null,
    p_max_storage_gb: enterprise ? optionalCount(input.maxStorageGb, '저장 공간', 1) : null,
    p_note: input.note, p_trial: input.plan === 'starter' && input.trial,
  });
  if (error || !data) throw new Error(error?.message ?? '요금제를 저장하지 못했습니다.');
  return data as AccountPlan;
}

/* ───────────── 구독 신청 (온라인 결제 연동 전: 신청 → 운영자가 결제 확인 후 요금제 적용) ───────────── */

export type RequestablePlan = 'starter' | 'pro';

export async function submitSubscriptionRequest(input: { plan: RequestablePlan; contactName: string; phone: string; memo: string }) {
  const { error } = await supabase.rpc('submit_subscription_request', {
    p_plan: input.plan, p_contact_name: input.contactName.trim(), p_phone: input.phone.trim(), p_memo: input.memo.trim(),
  });
  if (error) throw new Error(error.code === 'P0001' ? error.message : '구독 신청을 접수하지 못했습니다. 다시 시도해 주세요.');
}

export async function cancelSubscriptionRequest() {
  const { error } = await supabase.rpc('cancel_subscription_request');
  if (error) throw new Error('구독 신청을 취소하지 못했습니다.');
}

export interface SubscriptionRequestRow {
  id: string;
  owner_id: string;
  plan: RequestablePlan;
  contact_name: string;
  phone: string;
  memo: string;
  status: 'requested' | 'done' | 'cancelled';
  created_at: string;
  login: string | null;
  account_name: string | null;
  current_plan: AccountPlan;
}

export async function fetchSubscriptionRequests(status: 'requested' | 'done' | 'cancelled' | null, page: number, pageSize: number) {
  const { data, error } = await supabase.rpc('site_admin_subscription_requests', { p_status: status, p_offset: page * pageSize, p_limit: pageSize });
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data as { total: number; rows: SubscriptionRequestRow[] };
}

export async function closeSubscriptionRequest(id: string, status: 'done' | 'cancelled') {
  const { error } = await supabase.rpc('site_admin_close_subscription_request', { p_id: id, p_status: status });
  if (error) throw new Error(error.code === 'P0001' ? error.message : '신청 상태를 바꾸지 못했습니다.');
}

/**
 * 결제 확인 후 이용 종료일 기본값: 1개월 뒤 같은 날의 전날 (DB의 체험 종료일과 같은 방식).
 * 다음 달에 같은 날이 없으면 그 달 마지막 날을 기준으로 한다. 예: 11-30 → 12-29, 01-31 → 02-27
 */
export function defaultPaidEndDate(today: string) {
  const [year, month, day] = today.split('-').map(Number);
  const lastDayNextMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(year, month, Math.min(day, lastDayNextMonth)));
  end.setUTCDate(end.getUTCDate() - 1);
  return end.toISOString().slice(0, 10);
}
