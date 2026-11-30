import { todayISO } from '@/lib/format';
import type { Contract, ContractRenewal } from '@/lib/types';

export function contractTermsAt<T extends { renewal_history?: ContractRenewal[] }>(contract: T, day: string) {
  return contract.renewal_history?.find((renewal) => renewal.next.start_date > day)?.previous ?? contract;
}

export function contractCoversMonth(contract: Pick<Contract, 'start_date' | 'end_date'>, ym: string): boolean {
  return contract.start_date.slice(0, 7) <= ym && contract.end_date.slice(0, 7) >= ym;
}

export function contractPhase(contract: Contract, today = todayISO()) {
  if (contract.status === 'terminated') return 'terminated';
  if (contract.start_date > today) return 'scheduled';
  if (contract.end_date < today) return 'expired';
  return 'current';
}

export function hasOverlappingContract(
  contracts: Contract[],
  unitId: string,
  startDate: string,
  endDate: string,
  editingId?: string
): boolean {
  return contracts.some((contract) =>
    contract.id !== editingId &&
    contract.unit_id === unitId &&
    contract.status === 'active' &&
    contract.start_date <= endDate &&
    contract.end_date >= startDate
  );
}
