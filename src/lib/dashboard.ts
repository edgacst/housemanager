import { useMemo } from 'react';
import { daysUntil } from '@/lib/format';
import { contractPhase } from '@/lib/contracts';
import { monthlyDueInfo } from '@/lib/billing';
import { groupTenants } from '@/lib/tenants';
import type { Contract, Payment, Unit } from '@/lib/types';
import { isOwnerUse } from '@/lib/buildings';

export const DUE_SOON_DAYS = 30;
export const EXPIRY_REMINDER_WINDOWS = [30, 60, 90] as const;
export const EXPIRY_REMINDER_DAYS = EXPIRY_REMINDER_WINDOWS[2];

export function isDueSoon(contract: Contract, today: string, withinDays = DUE_SOON_DAYS): boolean {
  return contractPhase(contract, today) === 'current' && daysUntil(contract.end_date, today) <= withinDays;
}

export function summarizePortfolio(units: Unit[], contracts: Contract[], today: string) {
  const contractsByPhase = { current: 0, scheduled: 0, expired: 0, terminated: 0 };
  const occupiedUnitIds = new Set<string>();

  for (const contract of contracts) {
    const phase = contractPhase(contract, today);
    contractsByPhase[phase] += 1;
    if (phase === 'current') occupiedUnitIds.add(contract.unit_id);
  }

  // 자가 사용 호실은 공실도 임대 중도 아니다: 임대율·공실은 나머지(임대 대상) 호실로 계산한다
  const ownerUseUnits = units.filter(isOwnerUse).length;
  const rentableUnits = units.length - ownerUseUnits;
  const occupiedUnits = units.filter((unit) => !isOwnerUse(unit) && occupiedUnitIds.has(unit.id)).length;
  const tenants = groupTenants(contracts, today);
  const tenantsByPhase = { current: 0, scheduled: 0, previous: 0 };
  for (const tenant of tenants) tenantsByPhase[tenant.phase] += 1;

  return {
    occupiedUnits,
    ownerUseUnits,
    rentableUnits,
    vacantUnits: rentableUnits - occupiedUnits,
    tenantCount: tenants.length,
    tenantsByPhase,
    contractsByPhase,
  };
}

export function useDashboardData(
  contracts: Contract[],
  payments: Payment[],
  today: string
) {
  return useMemo(() => {
    const ym = today.slice(0, 7);
    const due = monthlyDueInfo(contracts, payments, ym, today);
    const expectedTotal = due.reduce((s, d) => s + d.expected, 0);
    const paidTotal = due.reduce((s, d) => s + d.paid, 0);
    const remainingTotal = due.reduce((s, d) => s + d.remaining, 0);
    const rate = expectedTotal > 0 ? Math.round(((expectedTotal - remainingTotal) / expectedTotal) * 100) : 0;
    const unpaidRows = due.filter((d) => d.overdue);
    const unpaidCount = unpaidRows.length;
    const unpaidAmount = unpaidRows.reduce((s, r) => s + r.remaining, 0);
    const partialUnpaidCount = unpaidRows.filter(({ paid }) => paid > 0).length;
    const expiring = contracts.filter((c) => isDueSoon(c, today, EXPIRY_REMINDER_DAYS))
      .sort((a, b) => a.end_date.localeCompare(b.end_date));
    return { ym, due, expectedTotal, paidTotal, remainingTotal, rate, unpaidCount, unpaidAmount, partialUnpaidCount, expiring };
  }, [contracts, payments, today]);
}
