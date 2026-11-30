import { contractCoversMonth, contractTermsAt } from '@/lib/contracts';
import type { Contract, Payment, PaymentStatus } from '@/lib/types';

export function expectedMonthly(contract: Pick<Contract, 'monthly_rent' | 'maintenance_fee' | 'renewal_history'>,
  payment?: Pick<Payment, 'invoice_rent' | 'invoice_fee' | 'period_ym'> | null, month = payment?.period_ym): number {
  const terms = month ? contractTermsAt(contract, `${month}-01`) : contract;
  return (payment?.invoice_rent ?? terms.monthly_rent) + (payment?.invoice_fee ?? terms.maintenance_fee);
}

export function receivedAmount(payment: Pick<Payment, 'status' | 'amount_paid'> | null): number {
  return payment && payment.status !== 'unpaid' ? Math.max(payment.amount_paid, 0) : 0;
}

export function monthlyDueDate(contract: Pick<Contract, 'payment_day' | 'start_date'>, ym: string, payment?: Pick<Payment, 'invoice_due_date'> | null): string {
  if (payment?.invoice_due_date) return payment.invoice_due_date;
  const [year, month] = ym.split('-').map(Number);
  const day = Math.min(contract.payment_day, new Date(year, month, 0).getDate());
  const scheduledDate = `${ym}-${String(day).padStart(2, '0')}`;
  return scheduledDate < contract.start_date ? contract.start_date : scheduledDate;
}

export function monthlyDueInfo(contracts: Contract[], payments: Payment[], ym: string, today: string) {
  const paymentByContract = new Map(
    payments.filter((payment) => payment.period_ym === ym).map((payment) => [payment.contract_id, payment])
  );

  return contracts.flatMap((contract) => {
    const payment = paymentByContract.get(contract.id) ?? null;
    const paid = receivedAmount(payment);
    const dueDate = monthlyDueDate(contract, ym, payment);
    // 종료된 계약도 종료일까지 납부일이 지난 기록된 달은 계속 청구 대상이다.
    const isBillable = contractCoversMonth(contract, ym) && (contract.status === 'active' ||
      (payment !== null && (!contract.terminated_on || dueDate <= contract.terminated_on)));
    // 계약이 종료되거나 기간이 수정돼도 이미 기록된 해당 월의 수납액은 보존한다.
    if (!isBillable && paid === 0 && !payment?.invoice_issued_at) return [];

    const expected = isBillable || payment?.invoice_issued_at ? expectedMonthly(contract, payment, ym) : paid;
    const remaining = payment?.status === 'paid' ? 0 : Math.max(expected - paid, 0);
    return [{ contract, payment, expected, paid, remaining, dueDate, overdue: remaining > 0 && dueDate < today }];
  });
}

export function missingPaymentContracts(contracts: Contract[], payments: Payment[], ym: string): Contract[] {
  const recorded = new Set(payments.filter((payment) => payment.period_ym === ym).map((payment) => payment.contract_id));
  return contracts.filter(
    (contract) => contract.status === 'active' && contractCoversMonth(contract, ym) && !recorded.has(contract.id)
  );
}

export function paymentAmount(status: PaymentStatus, amount: number, expected: number): number | null {
  if (status === 'unpaid') return 0;
  if (status === 'paid') return expected;
  return Number.isSafeInteger(amount) && amount > 0 && amount < expected ? amount : null;
}
