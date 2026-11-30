import { supabase } from '@/lib/supabase';
import { missingPaymentContracts } from '@/lib/billing';
import type { Contract, Payment } from '@/lib/types';

/**
 * 진행 중인 모든 계약에 대해 해당 월의 미납 기록을 일괄 생성한다.
 * 이미 기록이 있는 계약은 건너뛰고, 생성된 건수를 반환한다.
 */
export async function generateMonthlyPayments(
  contracts: Contract[],
  payments: Payment[],
  ym: string
): Promise<number> {
  const missing = missingPaymentContracts(contracts, payments, ym);
  if (missing.length === 0) return 0;
  const rows = missing.map((c) => ({
    contract_id: c.id,
    period_ym: ym,
    status: 'unpaid' as const,
    amount_paid: 0,
    paid_at: null,
    memo: '',
  }));
  const { data, error } = await supabase.from('payments')
    .upsert(rows, { onConflict: 'contract_id,period_ym', ignoreDuplicates: true })
    .select('id');
  if (error) throw error;
  return data.length;
}

/**
 * 앱을 열지 않아 기록이 빠진 지난달(계약 등록 이후)의 미납 기록을 서버에서 채운다.
 * 채운 건수를 반환한다.
 */
export async function fillMissingPastMonths(): Promise<number> {
  const { data, error } = await supabase.rpc('fill_my_missing_rent_months');
  if (error) throw error;
  return Number(data) || 0;
}
