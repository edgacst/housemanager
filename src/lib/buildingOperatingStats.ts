import { monthlyDueInfo, receivedAmount } from '@/lib/billing';
import { contractPhase } from '@/lib/contracts';
import type { ReportPayment } from '@/lib/reporting';
import type { Building, Contract, Expense, Payment, Unit } from '@/lib/types';
import { isOwnerUse } from '@/lib/buildings';

export function buildingOperatingStats(
  buildings: Building[], units: Unit[], contracts: Contract[], payments: Payment[],
  reportPayments: ReportPayment[], expenses: Expense[], year: number, today: string,
) {
  const stats = buildings.map(({ id, name, address }) => ({
    id, name, address, units: 0, vacant: 0, due: 0, overdue: 0, income: 0, expense: 0,
  }));
  const byBuilding = new Map(stats.map((row) => [row.id, row]));
  const byUnit = new Map(units.map((unit) => [unit.id, byBuilding.get(unit.building_id)]));
  const ownerUse = new Set(units.filter(isOwnerUse).map((unit) => unit.id));
  const byContract = new Map(contracts.map((contract) => [contract.id, byUnit.get(contract.unit_id)]));
  const occupied = new Set(contracts.filter((contract) => contractPhase(contract, today) === 'current').map((contract) => contract.unit_id));

  for (const [unitId, row] of byUnit) {
    // 자가 사용 호실은 공실률 계산에서 뺀다
    if (!row || ownerUse.has(unitId)) continue;
    row.units++;
    if (!occupied.has(unitId)) row.vacant++;
  }
  for (const bill of monthlyDueInfo(contracts, payments, today.slice(0, 7), today)) {
    const row = byContract.get(bill.contract.id);
    if (!row || bill.expected <= 0 || bill.dueDate >= today) continue;
    row.due++;
    if (bill.overdue) row.overdue++;
  }
  const yearText = String(year);
  for (const payment of reportPayments) {
    const row = byContract.get(payment.contract_id);
    if (row && payment.paid_at?.slice(0, 4) === yearText) row.income += receivedAmount(payment);
  }
  for (const expense of expenses) {
    const row = byBuilding.get(expense.building_id);
    if (row && expense.expense_date.slice(0, 4) === yearText) row.expense += expense.amount;
  }
  return stats.map((row) => ({ ...row, net: row.income - row.expense }));
}
