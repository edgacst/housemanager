import { supabase } from '@/lib/supabase';
import { nextYM } from '@/lib/format';
import type { Expense, Payment } from '@/lib/types';
import type { ReportPayment } from '@/lib/reporting';

const PAGE_SIZE = 500;

export async function fetchAll<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await fetchPage(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    if (!data?.length) return rows;
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
}

export function fetchMonthlyPayments(ym: string, signal?: AbortSignal): Promise<Payment[]> {
  return fetchAll<Payment>((from, to) => {
    const query = supabase.from('payments').select('*').eq('period_ym', ym).order('id').range(from, to);
    return signal ? query.abortSignal(signal) : query;
  });
}

export function fetchMonthlyExpenses(ym: string, signal: AbortSignal): Promise<Expense[]> {
  return fetchExpenseRange(`${ym}-01`, `${nextYM(ym)}-01`, signal);
}

function fetchExpenseRange(firstDay: string, endDay: string, signal: AbortSignal): Promise<Expense[]> {
  return fetchAll<Expense>((from, to) => supabase.from('expenses')
    .select('id,building_id,expense_date,category,amount,memo')
    .gte('expense_date', firstDay).lt('expense_date', endDay)
    .order('expense_date', { ascending: false }).order('id').range(from, to).abortSignal(signal));
}

export function fetchReportYear(year: number, signal: AbortSignal) {
  const firstMonth = `${year}-01`;
  const nextYear = `${year + 1}-01`;
  const firstDay = `${firstMonth}-01`;
  const endDay = `${nextYear}-01`;
  return Promise.all([
    fetchAll<ReportPayment>((from, to) => supabase.from('payments')
      .select('id,contract_id,period_ym,status,amount_paid,paid_at')
      .gt('amount_paid', 0).in('status', ['paid', 'partial'])
      .or(`and(paid_at.gte.${firstDay},paid_at.lt.${endDay}),and(paid_at.is.null,period_ym.gte.${firstMonth},period_ym.lt.${nextYear})`)
      .order('id').range(from, to).abortSignal(signal)),
    fetchExpenseRange(firstDay, endDay, signal),
  ]);
}
