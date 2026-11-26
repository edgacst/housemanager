import { expectedMonthly, monthlyDueDate, receivedAmount } from '@/lib/billing';
import { contractCoversMonth } from '@/lib/contracts';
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
    const expected = payment?.status === 'paid' ? received : Math.max(0, expectedMonthly(contract, payment));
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
