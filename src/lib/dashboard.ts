import { useMemo } from 'react';
import { daysUntil } from '@/lib/format';
import { contractPhase } from '@/lib/contracts';
import { monthlyDueInfo } from '@/lib/billing';
import type { Contract, Payment, Unit } from '@/lib/types';

export const DUE_SOON_DAYS = 30;
export const EXPIRY_REMINDER_WINDOWS = [30, 60, 90] as const;
export const EXPIRY_REMINDER_DAYS = EXPIRY_REMINDER_WINDOWS[2];

export function isDueSoon(contract: Contract, today: string, withinDays = DUE_SOON_DAYS): boolean {
  return contractPhase(contract, today) === 'current' && daysUntil(contract.end_date, today) <= withinDays;
}

const tenantPhasePriority = { previous: 0, scheduled: 1, current: 2 };
type TenantPhase = keyof typeof tenantPhasePriority;

export function summarizePortfolio(units: Unit[], contracts: Contract[], today: string) {
  const contractsByPhase = { current: 0, scheduled: 0, expired: 0, terminated: 0 };
  const occupiedUnitIds = new Set<string>();
  const tenantPhases = new Map<string, TenantPhase>();

  for (const contract of contracts) {
    const phase = contractPhase(contract, today);
    contractsByPhase[phase] += 1;
    if (phase === 'current') occupiedUnitIds.add(contract.unit_id);

    // 연락처 없는 동명이인은 같은 사람으로 합치지 않는다.
    const name = contract.tenant_name.trim().normalize();
    const phone = contract.tenant_phone.replace(/\D/g, '').replace(/^82(?=10\d{8}$)/, '0');
    const key = name && phone ? JSON.stringify([name, phone]) : contract.id;
    const tenantPhase = phase === 'expired' || phase === 'terminated' ? 'previous' : phase;
    const existing = tenantPhases.get(key);
    if (!existing || tenantPhasePriority[tenantPhase] > tenantPhasePriority[existing]) {
      tenantPhases.set(key, tenantPhase);
    }
  }

  const occupiedUnits = units.filter((unit) => occupiedUnitIds.has(unit.id)).length;
  const tenantsByPhase = { current: 0, scheduled: 0, previous: 0 };
  for (const phase of tenantPhases.values()) tenantsByPhase[phase] += 1;

  return {
    occupiedUnits,
    vacantUnits: units.length - occupiedUnits,
    tenantCount: tenantPhases.size,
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
