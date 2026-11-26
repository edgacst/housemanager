import { todayISO } from '@/lib/format';
import type { Contract } from '@/lib/types';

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
