import { expectedMonthly, monthlyDueDate, monthlyDueInfo, receivedAmount } from '@/lib/billing';
import { contractCoversMonth } from '@/lib/contracts';
import { groupTenants } from '@/lib/tenants';
import type { Building, Contract, Payment, Unit } from '@/lib/types';

type SettlementStatus = 'paid' | 'partial' | 'unpaid' | 'scheduled' | 'no-charge';

interface SettlementInput {
  buildings: Building[];
  units: Unit[];
  contracts: Contract[];
  payments: Payment[];
  month: string;
  today: string;
  buildingId: string;
}

export function monthlySettlement({ buildings, units, contracts, payments, month, today, buildingId }: SettlementInput) {
  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  const buildingById = new Map(buildings.map((building) => [building.id, building]));
  const paymentByContractId = new Map(
    payments.filter((payment) => payment.period_ym === month).map((payment) => [payment.contract_id, payment])
  );
  const isCurrentMonth = month === today.slice(0, 7);

  const rows = contracts.flatMap((contract) => {
    const unit = unitById.get(contract.unit_id);
    if (buildingId && unit?.building_id !== buildingId) return [];

    const payment = paymentByContractId.get(contract.id) ?? null;
    const isCurrentCharge = isCurrentMonth && contract.status === 'active' && contractCoversMonth(contract, month);
    if (!payment && !isCurrentCharge) return [];

    const received = receivedAmount(payment);
    // A complete payment is the stored amount at settlement. Open records have no charge snapshot.
    const expected = payment?.status === 'paid' ? received : Math.max(0, expectedMonthly(contract, payment, month));
    const balance = Math.max(expected - received, 0);
    let status: SettlementStatus;
    if (payment?.status === 'paid') status = 'paid';
    else if (payment?.status === 'partial') status = 'partial';
    else if (expected === 0 && !payment) status = 'no-charge';
    else if (!isCurrentMonth || monthlyDueDate(contract, month, payment) < today) status = 'unpaid';
    else status = 'scheduled';

    return [{
      id: contract.id,
      tenantName: contract.tenant_name,
      buildingName: buildingById.get(unit?.building_id ?? '')?.name ?? '건물 정보 없음',
      roomNumber: unit?.room_number,
      terminated: contract.status === 'terminated',
      expected,
      received,
      balance,
      status,
      paidAt: payment?.status !== 'unpaid' ? payment?.paid_at ?? null : null,
    }];
  }).sort((a, b) =>
    a.buildingName.localeCompare(b.buildingName, 'ko-KR') ||
    (a.roomNumber ?? '').localeCompare(b.roomNumber ?? '', 'ko-KR', { numeric: true }) ||
    a.tenantName.localeCompare(b.tenantName, 'ko-KR')
  );

  const totals = rows.reduce((sum, row) => {
    sum.expected += row.expected;
    sum.received += row.received;
    sum.balance += row.balance;
    return sum;
  }, { expected: 0, received: 0, balance: 0 });

  return { rows, totals };
}

type ArrearsInput = Omit<SettlementInput, 'buildings'>;

export function monthlyArrears({ units, contracts, payments, month, today, buildingId }: ArrearsInput) {
  const unitsById = new Map(units.map((unit) => [unit.id, unit]));
  const recorded = new Set(payments.filter((payment) => payment.period_ym === month).map((payment) => payment.contract_id));
  const isCurrentMonth = month === today.slice(0, 7);
  const selectedContracts = contracts.filter((contract) =>
    (!buildingId || unitsById.get(contract.unit_id)?.building_id === buildingId) && (isCurrentMonth || recorded.has(contract.id))
  );
  const rows = monthlyDueInfo(selectedContracts, payments, month, today)
    .filter((row) => row.overdue)
    .sort((a, b) => b.remaining - a.remaining)
    .map((row) => ({ ...row, month, unit: unitsById.get(row.contract.unit_id) }));
  return { rows, total: rows.reduce((sum, row) => sum + row.remaining, 0) };
}

export type ArrearsRow = ReturnType<typeof monthlyArrears>['rows'][number];

interface CumulativeArrearsInput extends Omit<ArrearsInput, 'payments' | 'month'> {
  currentPayments: Payment[];
  previousPayments: Payment[];
}

interface ArrearsGroup {
  id: string;
  rows: ArrearsRow[];
  total: number;
  monthCount: number;
}

export function cumulativeArrears({ currentPayments, previousPayments, ...scope }: CumulativeArrearsInput) {
  const currentMonth = scope.today.slice(0, 7);
  const contractById = new Map(scope.contracts.map((contract) => [contract.id, contract]));
  const previousByMonth = new Map<string, Payment[]>();
  for (const payment of previousPayments) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(payment.period_ym) || payment.period_ym >= currentMonth || payment.status === 'paid') continue;
    const period = previousByMonth.get(payment.period_ym);
    if (period) period.push(payment);
    else previousByMonth.set(payment.period_ym, [payment]);
  }

  const rows = monthlyArrears({ ...scope, payments: currentPayments, month: currentMonth }).rows;
  for (const [month, payments] of previousByMonth) {
    const contracts = payments.flatMap((payment) => {
      const contract = contractById.get(payment.contract_id);
      return contract ? [contract] : [];
    });
    for (const row of monthlyArrears({ ...scope, contracts, payments, month }).rows) rows.push(row);
  }

  const tenantIds = new Map<string, string>();
  for (const tenant of groupTenants(scope.contracts, scope.today)) {
    for (const contract of tenant.contracts) tenantIds.set(contract.id, tenant.id);
  }
  const groupedRows = new Map<string, ArrearsRow[]>();
  for (const row of rows) {
    const id = JSON.stringify([row.contract.unit_id, tenantIds.get(row.contract.id) ?? row.contract.id]);
    const group = groupedRows.get(id);
    if (group) group.push(row);
    else groupedRows.set(id, [row]);
  }
  const groups: ArrearsGroup[] = Array.from(groupedRows, ([id, group]) => ({
    id,
    rows: group.sort((a, b) => a.month.localeCompare(b.month) || a.dueDate.localeCompare(b.dueDate)),
    total: group.reduce((sum, row) => sum + row.remaining, 0),
    monthCount: new Set(group.map((row) => row.month)).size,
  })).sort((a, b) => b.total - a.total || a.rows[0].dueDate.localeCompare(b.rows[0].dueDate));
  return { groups, rows: groups.flatMap((group) => group.rows), total: rows.reduce((sum, row) => sum + row.remaining, 0) };
}
