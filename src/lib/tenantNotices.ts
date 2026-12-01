import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

/** 임대인이 세입자에게 올린 공지. building_id가 없으면 회사의 모든 건물 대상. */
export interface TenantNotice {
  id: string;
  building_id: string | null;
  title: string;
  body: string;
  created_at: string;
}

export interface TenantPortalNotice {
  id: string;
  title: string;
  body: string;
  created_at: string;
  building_name: string | null;
  company: string;
}

function failure(error: { code?: string; message: string }, fallback: string) {
  return new Error(error.code === 'P0001' || error.code === '42501' ? error.message : fallback);
}

export async function fetchTenantNotices(): Promise<TenantNotice[]> {
  const { data, error } = await supabase.from('tenant_notices').select('id,building_id,title,body,created_at')
    .order('created_at', { ascending: false }).limit(100);
  if (error) throw new Error('공지 목록을 불러오지 못했습니다.');
  return (data ?? []) as TenantNotice[];
}

export async function postTenantNotice(input: { buildingId: string | null; title: string; body: string }) {
  const { error } = await supabase.rpc('owner_post_tenant_notice', { p_building: input.buildingId, p_title: input.title.trim(), p_body: input.body.trim() });
  if (error) throw failure(error, '공지를 올리지 못했습니다. 잠시 후 다시 시도해 주세요.');
}

export async function deleteTenantNotice(id: string) {
  const { error } = await supabase.rpc('owner_delete_tenant_notice', { p_notice: id });
  if (error) throw failure(error, '공지를 지우지 못했습니다.');
}

export async function fetchPortalNotices(): Promise<TenantPortalNotice[]> {
  const { data, error } = await supabase.rpc('tenant_notice_list');
  if (error) throw new Error('공지를 불러오지 못했습니다.');
  return (data ?? []) as TenantPortalNotice[];
}

// ── 연체 이자 (참고용 계산)

/** 연 이율(%)로 납부기한 다음 날부터 오늘까지의 연체 이자를 원 단위(버림)로 계산한다. */
export function lateInterest(remaining: number, dueDate: string, today: string, annualRate: number) {
  if (!(annualRate > 0) || remaining <= 0 || today <= dueDate) return { days: 0, amount: 0 };
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000);
  return { days, amount: Math.floor((remaining * annualRate * days) / 36500) };
}

export async function fetchLateInterestRate(): Promise<number> {
  const { data, error } = await supabase.from('owner_reminder_settings').select('late_interest_rate').maybeSingle();
  if (error) throw new Error('연체 이자 설정을 불러오지 못했습니다.');
  return Number(data?.late_interest_rate ?? 0);
}

export async function saveLateInterestRate(rate: number) {
  if (!(rate >= 0 && rate <= 20) || Math.round(rate * 10) !== rate * 10) throw new Error('연 이율은 0~20% 사이에서 소수 첫째 자리까지 입력해 주세요.');
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('다시 로그인해 주세요.');
  const { error } = await supabase.from('owner_reminder_settings').upsert({ owner_id: auth.user.id, late_interest_rate: rate, updated_at: new Date().toISOString() });
  if (error) throw new Error('연체 이자 설정을 저장하지 못했습니다.');
}

export function useLateInterestRate() {
  const [rate, setRate] = useState(0);
  useEffect(() => {
    let active = true;
    fetchLateInterestRate().then((value) => { if (active) setRate(value); }).catch(() => {});
    return () => { active = false; };
  }, []);
  return rate;
}
