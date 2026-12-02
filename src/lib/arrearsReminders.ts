import { supabase } from '@/lib/supabase';

/** 발송 서버(로컬 개발 서버 또는 운영 서버의 하우스매니저 서비스)가 함께 실행되는 환경인지 */
export const reminderServiceEnabled = import.meta.env.VITE_REMINDER_SERVICE === '1' || import.meta.env.VITE_LOCAL_BACKUP_ENABLED === '1';

/** 서비스 메일 발송 준비 상태 (운영자가 서버에 메일 설정을 했는지) */
export interface ServiceMailStatus { mailReady: boolean; from?: string }

/** 안내 메일의 발신 정보. 비어 있으면 가입 회사명과 로그인 이메일을 쓴다. */
export interface ReminderIdentity {
  login_email: string;
  sender_name: string;
  /** 실제로 쓰일 이름: 직접 정한 이름 → 가입 회사명 → 가입 이름 → 건물명 임대인 */
  effective_sender_name: string;
  reply_to: string;
  effective_reply_to: string;
  daily_cap: number;
}

export interface ReminderItem { period_ym: string; due_date: string; amount: number }

export interface DueReminder {
  contract_id: string;
  building_name: string;
  room_number: string;
  tenant_name: string;
  tenant_email: string;
  tenant_id: string | null;
  anchor_period: string;
  anchor_due: string;
  days_overdue: number;
  step: number;
  step_count: number;
  items: ReminderItem[];
  total: number;
}

export interface ReminderLog {
  id: string;
  contract_id: string;
  anchor_period: string;
  step: number;
  total_amount: number;
  items: ReminderItem[];
  email_to: string;
  email_status: 'pending' | 'sent' | 'failed' | 'skipped';
  push_status: 'queued' | 'skipped';
  error: string;
  created_at: string;
}

export interface RunSummary { notices: number; emailed: number; failed: number; pushed: number; noEmail: number; noChannel?: number }

/** 안내 단계 이름: 마지막 단계는 최종 안내 */
export function reminderStepLabel(step: number, stepCount: number) {
  if (step === stepCount && stepCount > 1) return '최종 안내';
  return step === 1 ? '1차 안내' : `${step}차 안내`;
}

/** 안내 일정 입력값(납부기한 후 일수)을 검사한다. 비운 칸은 빼고, 1~365일·오름차순·최대 3단계여야 한다. */
export function parseReminderSteps(values: string[]): number[] | string {
  const days: number[] = [];
  for (const value of values) {
    const text = value.trim();
    if (!text) continue;
    if (!/^\d+$/.test(text)) return '안내 일정은 납부기한 후 일수를 숫자로 입력해 주세요.';
    days.push(Number(text));
  }
  if (days.length === 0) return '안내 일정을 하나 이상 입력해 주세요.';
  if (days.some((day) => day < 1 || day > 365)) return '안내 일정은 납부기한 후 1~365일 사이로 입력해 주세요.';
  if (days.some((day, index) => index > 0 && day <= days[index - 1])) return '2차·3차 안내는 앞 단계보다 늦은 날로 입력해 주세요.';
  return days;
}

async function localRequest<T>(path: string, method: string, body?: object): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const response = await fetch(`/local/v1/reminders/${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.message || '안내 발송 서비스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  return result as T;
}

export const getServiceMailStatus = () => localRequest<ServiceMailStatus>('status', 'GET');
export const sendPreviewMail = () => localRequest<{ sentTo: string }>('preview', 'POST', {});
export const runRemindersNow = () => localRequest<RunSummary>('run', 'POST', {});

export async function fetchReminderIdentity(): Promise<ReminderIdentity> {
  const { data, error } = await supabase.rpc('owner_reminder_identity');
  if (error || !data) throw new Error(error?.message ?? '발신 정보를 불러오지 못했습니다.');
  return data as ReminderIdentity;
}

/** 보내는 사람 이름과 답장 받을 이메일. 비우면 기본값을 쓴다. */
export async function saveReminderIdentity(input: { senderName: string; replyTo: string }) {
  const senderName = input.senderName.trim();
  const replyTo = input.replyTo.trim().toLowerCase();
  if (senderName.length > 40 || /[\r\n"<>]/.test(senderName)) throw new Error('보내는 사람 이름은 40자 이내로, 따옴표와 꺾쇠 없이 입력해 주세요.');
  if (replyTo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(replyTo)) throw new Error('답장 받을 이메일 형식을 확인해 주세요.');
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('다시 로그인해 주세요.');
  const { error } = await supabase.from('owner_reminder_settings').upsert({
    owner_id: auth.user.id, sender_name: senderName, reply_to: replyTo, updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
}

export async function fetchDueReminders(): Promise<DueReminder[]> {
  const { data, error } = await supabase.rpc('owner_due_arrears_reminders');
  if (error) throw new Error(error.message);
  return (data ?? []) as DueReminder[];
}

export async function fetchReminderLogs(): Promise<ReminderLog[]> {
  const { data, error } = await supabase.from('arrears_reminders').select('*').order('created_at', { ascending: false }).limit(50);
  if (error) throw new Error(error.message);
  return (data ?? []) as ReminderLog[];
}

export interface ReminderRule { steps: number[]; minAmount: number; hour: number }
export interface OwnerReminderSettings extends ReminderRule { enabled: boolean }
export type BuildingReminderMode = 'default' | 'custom' | 'off';
export const REMINDER_MODE_LABELS: Record<BuildingReminderMode, string> = {
  default: '공통 규칙 적용', custom: '이 건물만 따로 설정', off: '보내지 않음',
};
export const DEFAULT_REMINDER_SETTINGS: OwnerReminderSettings = { enabled: false, steps: [1, 7, 30], minAmount: 10000, hour: 10 };

/** 모든 건물에 적용되는 공통 규칙. 아직 저장하지 않았으면 기본값(꺼짐). */
export async function fetchOwnerReminderSettings(): Promise<OwnerReminderSettings> {
  const { data, error } = await supabase.from('owner_reminder_settings').select('enabled,steps,min_amount,send_hour').maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { enabled: data.enabled, steps: data.steps, minAmount: data.min_amount, hour: data.send_hour } : DEFAULT_REMINDER_SETTINGS;
}

export async function saveOwnerReminderSettings(settings: OwnerReminderSettings) {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('다시 로그인해 주세요.');
  const { error } = await supabase.from('owner_reminder_settings').upsert({
    owner_id: auth.user.id, enabled: settings.enabled, steps: settings.steps, min_amount: settings.minAmount,
    send_hour: settings.hour, updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
}

/** 건물별 적용 방식. 따로 설정할 때만 건물의 일정·최소 금액·발송 시각을 함께 저장한다. */
export async function saveBuildingReminderMode(buildingId: string, mode: BuildingReminderMode, rule?: ReminderRule) {
  const values = mode === 'custom' && rule
    ? { reminder_mode: mode, reminder_steps: rule.steps, reminder_min_amount: rule.minAmount, reminder_hour: rule.hour }
    : { reminder_mode: mode };
  const { data, error } = await supabase.from('buildings').update(values).eq('id', buildingId).select('id').maybeSingle();
  if (error || !data) throw new Error(error?.message ?? '건물 설정을 저장하지 못했습니다.');
}

// ── 납부일 전 안내 (이메일)

export interface PreDueSettings { enabled: boolean; days: number }
export interface UpcomingPreDue {
  contract_id: string;
  building_name: string;
  room_number: string;
  tenant_name: string;
  tenant_email: string;
  period_ym: string;
  due_date: string;
  days_left: number;
  amount: number;
}
export interface PreDueLog {
  id: string;
  contract_id: string;
  period_ym: string;
  due_date: string;
  amount: number;
  email_to: string;
  email_status: 'pending' | 'sent' | 'failed' | 'skipped';
  error: string;
  created_at: string;
}

export async function fetchPreDueSettings(): Promise<PreDueSettings> {
  const { data, error } = await supabase.from('owner_reminder_settings').select('pre_due_enabled,pre_due_days').maybeSingle();
  if (error) throw new Error('납부일 전 안내 설정을 불러오지 못했습니다.');
  return { enabled: Boolean(data?.pre_due_enabled), days: Number(data?.pre_due_days ?? 3) };
}

export async function savePreDueSettings(settings: PreDueSettings) {
  if (!Number.isInteger(settings.days) || settings.days < 1 || settings.days > 14) throw new Error('며칠 전에 보낼지 1~14일 사이로 골라 주세요.');
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('다시 로그인해 주세요.');
  const { error } = await supabase.from('owner_reminder_settings').upsert({
    owner_id: auth.user.id, pre_due_enabled: settings.enabled, pre_due_days: settings.days, updated_at: new Date().toISOString(),
  });
  if (error) throw new Error('납부일 전 안내 설정을 저장하지 못했습니다.');
}

export async function fetchUpcomingPreDue(): Promise<UpcomingPreDue[]> {
  const { data, error } = await supabase.rpc('owner_due_pre_due_notices');
  if (error) throw new Error('보낼 안내를 불러오지 못했습니다.');
  return (data ?? []) as UpcomingPreDue[];
}

export async function fetchPreDueLogs(): Promise<PreDueLog[]> {
  const { data, error } = await supabase.from('pre_due_notices').select('id,contract_id,period_ym,due_date,amount,email_to,email_status,error,created_at')
    .order('created_at', { ascending: false }).limit(30);
  if (error) throw new Error('발송 기록을 불러오지 못했습니다.');
  return (data ?? []) as PreDueLog[];
}

/* ───────────── 계약 만료 안내 (프로) ───────────── */

export interface ExpirySettings { enabled: boolean; days: number }
export const EXPIRY_DAY_CHOICES = [14, 30, 45, 60, 90, 120] as const;

export interface UpcomingExpiry {
  contract_id: string;
  building_name: string;
  room_number: string;
  tenant_name: string;
  end_date: string;
  days_left: number;
}

export interface ExpiryLog {
  id: string;
  contract_id: string;
  end_date: string;
  email_to: string;
  email_status: 'pending' | 'sent' | 'failed' | 'skipped';
  error: string;
  created_at: string;
}

export async function fetchExpirySettings(): Promise<ExpirySettings> {
  const { data, error } = await supabase.from('owner_reminder_settings').select('expiry_enabled,expiry_days').maybeSingle();
  if (error) throw new Error('계약 만료 안내 설정을 불러오지 못했습니다.');
  return { enabled: Boolean(data?.expiry_enabled), days: Number(data?.expiry_days ?? 60) };
}

export async function saveExpirySettings(settings: ExpirySettings) {
  if (!Number.isInteger(settings.days) || settings.days < 14 || settings.days > 120) throw new Error('며칠 전에 보낼지 14~120일 사이로 골라 주세요.');
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('다시 로그인해 주세요.');
  const { error } = await supabase.from('owner_reminder_settings').upsert({
    owner_id: auth.user.id, expiry_enabled: settings.enabled, expiry_days: settings.days, updated_at: new Date().toISOString(),
  });
  if (error) throw new Error('계약 만료 안내 설정을 저장하지 못했습니다.');
}

export async function fetchUpcomingExpiry(): Promise<UpcomingExpiry[]> {
  const { data, error } = await supabase.rpc('owner_due_lease_expiry_notices');
  if (error) throw new Error('보낼 만료 안내를 불러오지 못했습니다.');
  return (data ?? []) as UpcomingExpiry[];
}

export async function fetchExpiryLogs(): Promise<ExpiryLog[]> {
  const { data, error } = await supabase.from('lease_expiry_notices').select('id,contract_id,end_date,email_to,email_status,error,created_at')
    .order('created_at', { ascending: false }).limit(30);
  if (error) throw new Error('만료 안내 발송 기록을 불러오지 못했습니다.');
  return (data ?? []) as ExpiryLog[];
}
