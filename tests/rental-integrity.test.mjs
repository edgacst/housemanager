import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
});
after(() => vite.close());

const { expectedMonthly, monthlyDueInfo, missingPaymentContracts, paymentAmount } = await vite.ssrLoadModule('/src/lib/billing.ts');
const { contractPhase, contractTermsAt, hasOverlappingContract } = await vite.ssrLoadModule('/src/lib/contracts.ts');
const { todayISO, nextYM } = await vite.ssrLoadModule('/src/lib/format.ts');
const { cumulativeArrears, monthlyArrears, monthlySettlement } = await vite.ssrLoadModule('/src/lib/settlement.ts');
const { expenseSummary, parseExpenseAmount } = await vite.ssrLoadModule('/src/lib/expenses.ts');
const { isDueSoon, summarizePortfolio } = await vite.ssrLoadModule('/src/lib/dashboard.ts');
const { currentJeonseLeases, currentMonthlyLeases, groupTenants } = await vite.ssrLoadModule('/src/lib/tenants.ts');
const { dailyCashReport, operatingReport, taxLedgerCsv } = await vite.ssrLoadModule('/src/lib/reporting.ts');
const { defaultPortal } = await vite.ssrLoadModule('/src/lib/portalEntry.ts');

const month = '2026-12';
const contract = {
  id: 'active',
  unit_id: '101',
  status: 'active',
  start_date: '2026-12-01',
  end_date: '2027-01-01',
  payment_day: 10,
  monthly_rent: 500_000,
  maintenance_fee: 50_000,
};

test('Seoul starts a new month at local midnight, regardless of the machine timezone', () => {
  assert.equal(todayISO(new Date('2026-11-30T14:59:59Z')), '2026-11-30');
  assert.equal(todayISO(new Date('2026-11-30T15:00:00Z')), '2026-12-01');
});

test('billing and record generation use the same contract-month boundaries', () => {
  const expired = { ...contract, id: 'expired', start_date: '2026-09-01', end_date: '2026-11-30' };
  const scheduled = { ...contract, id: 'scheduled', start_date: '2027-01-01', end_date: '2027-03-02' };
  const lastDay = { ...contract, id: 'last-day', start_date: '2026-12-31' };
  const contracts = [expired, contract, scheduled, lastDay];
  assert.deepEqual(missingPaymentContracts(contracts, [], month).map((c) => c.id), ['active', 'last-day']);
  const rows = monthlyDueInfo(contracts, [], month, '2026-12-11');
  assert.deepEqual(rows.map((r) => [r.contract.id, r.dueDate, r.overdue]), [
    ['active', '2026-12-10', true],
    ['last-day', '2026-12-31', false],
  ]);
  assert.equal(monthlyDueInfo([contract], [], month, '2026-12-10')[0].overdue, false);
});

test('an unpaid row cannot contribute cash, and terminating a contract preserves recorded receipts', () => {
  const payment = { contract_id: contract.id, period_ym: month, status: 'unpaid', amount_paid: 550_000 };
  const [unpaid] = monthlyDueInfo([contract], [payment], month, '2026-12-11');
  assert.equal(unpaid.paid, 0);
  assert.equal(unpaid.remaining, 550_000);
  assert.equal(unpaid.overdue, true);

  const partial = { ...payment, status: 'partial', amount_paid: 100_000 };
  // Terminated after the due day: the recorded balance is still owed.
  const [owed] = monthlyDueInfo([{ ...contract, status: 'terminated', terminated_on: '2026-12-10' }], [partial], month, '2026-12-11');
  assert.equal(owed.paid, 100_000);
  assert.equal(owed.remaining, 450_000);
  assert.equal(owed.overdue, true);

  // Terminated before the due day: the receipt is kept and nothing more is charged.
  const ended = { ...contract, status: 'terminated', terminated_on: '2026-12-09' };
  const [recorded] = monthlyDueInfo([ended], [partial], month, '2026-12-11');
  assert.equal(recorded.paid, 100_000);
  assert.equal(recorded.remaining, 0);
  assert.equal(recorded.overdue, false);
  assert.deepEqual(missingPaymentContracts([ended], [], month), []);
});

test('payment status determines the permitted amount', () => {
  assert.equal(paymentAmount('unpaid', 550_000, 550_000), 0);
  assert.equal(paymentAmount('paid', 12, 550_000), 550_000);
  assert.equal(paymentAmount('partial', 120_000, 550_000), 120_000);
  for (const amount of [0, -1, 1.5, 550_000, 550_001, NaN]) {
    assert.equal(paymentAmount('partial', amount, 550_000), null);
  }
});

test('occupancy and overlap checks respect inclusive dates, unit, and termination', () => {
  assert.equal(contractPhase(contract, '2026-11-30'), 'scheduled');
  assert.equal(contractPhase(contract, '2026-12-01'), 'current');
  assert.equal(contractPhase(contract, '2027-01-01'), 'current');
  assert.equal(contractPhase(contract, '2027-01-02'), 'expired');
  assert.equal(contractPhase({ ...contract, status: 'terminated' }, '2026-12-10'), 'terminated');
  assert.equal(hasOverlappingContract([contract], '101', '2027-01-01', '2027-02-01'), true);
  assert.equal(hasOverlappingContract([contract], '101', '2027-01-02', '2027-02-01'), false);
  assert.equal(hasOverlappingContract([contract], '102', contract.start_date, contract.end_date), false);
  assert.equal(hasOverlappingContract([contract], '101', contract.start_date, contract.end_date, contract.id), false);
});

test('expiry reminders respect the selected window and omit upcoming or terminated leases', () => {
  const today = '2026-12-02';
  const expiresInSixtyDays = { ...contract, end_date: '2027-01-31' };
  assert.equal(isDueSoon(expiresInSixtyDays, today), false);
  assert.equal(isDueSoon(expiresInSixtyDays, today, 60), true);
  assert.equal(isDueSoon(expiresInSixtyDays, today, 90), true);
  assert.equal(isDueSoon({ ...contract, end_date: today }, today, 30), true);
  assert.equal(isDueSoon({ ...contract, end_date: '2026-12-01' }, today, 90), false);
  assert.equal(isDueSoon({ ...contract, status: 'terminated' }, today, 90), false);
  assert.equal(isDueSoon({ ...contract, start_date: '2026-12-03' }, today, 90), false);
});

test('dashboard counts occupied rooms once and gives each matched tenant their current status', () => {
  const tenant = { ...contract, tenant_name: 'Tenant A', tenant_phone: '010-0000-0001' };
  const roomList = ['101', '102', '103', '104', '105'].map((id) => ({ id }));
  const contracts = [
    tenant,
    { ...tenant, id: 'second-room', unit_id: '102', tenant_phone: '+82 10 0000 0001' },
    { ...tenant, id: 'duplicate-room', tenant_phone: '01000000001' },
    { ...tenant, id: 'renewal', start_date: '2027-01-02', end_date: '2027-12-31' },
    { ...tenant, id: 'scheduled', unit_id: '103', tenant_name: 'Tenant B', start_date: '2027-01-10', end_date: '2027-09-10' },
    { ...tenant, id: 'expired', unit_id: '104', tenant_name: 'Same Name', tenant_phone: '', start_date: '2026-09-01', end_date: '2026-11-30' },
    { ...tenant, id: 'terminated', unit_id: '105', tenant_name: 'Same Name', tenant_phone: '', status: 'terminated' },
  ];

  assert.deepEqual(summarizePortfolio(roomList, contracts, '2026-12-11'), {
    occupiedUnits: 2,
    vacantUnits: 3,
    tenantCount: 4,
    tenantsByPhase: { current: 1, scheduled: 1, previous: 2 },
    contractsByPhase: { current: 3, scheduled: 2, expired: 1, terminated: 1 },
  });
});

test('monthly tenants include current monthly rent contracts and keep shared tenant counts consistent', () => {
  const tenant = { ...contract, tenant_name: 'Tenant A', tenant_phone: '010-0000-0001' };
  const contracts = [
    tenant,
    { ...tenant, id: 'second-room', unit_id: '102', tenant_phone: '+82 10 0000 0001' },
    { ...tenant, id: 'maintenance-only', monthly_rent: 0 },
    { ...tenant, id: 'future', start_date: '2026-12-20' },
    { ...tenant, id: 'past', end_date: '2026-12-10' },
    { ...tenant, id: 'terminated', status: 'terminated' },
  ];
  const leases = currentMonthlyLeases(contracts, '2026-12-11');
  assert.deepEqual(leases.map((lease) => lease.id), ['active', 'second-room']);
  const groups = groupTenants(leases, '2026-12-11');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].contracts.length, 2);
});

test('jeonse tenants include only current contracts with a deposit and zero rent', () => {
  const jeonse = { ...contract, id: 'jeonse', deposit: 260_000_000, monthly_rent: 0 };
  const contracts = [
    jeonse,
    { ...jeonse, id: 'owner', deposit: 0 },
    { ...jeonse, id: 'monthly', monthly_rent: 500_000 },
    { ...jeonse, id: 'future', start_date: '2026-12-20' },
    { ...jeonse, id: 'past', end_date: '2026-12-10' },
    { ...jeonse, id: 'terminated', status: 'terminated' },
  ];
  assert.deepEqual(currentJeonseLeases(contracts, '2026-12-11'), [jeonse]);
});

const nextTenant = { ...contract, id: 'next', unit_id: '102', tenant_name: 'Current tenant' };
const endedTenant = { ...contract, id: 'ended', tenant_name: 'Previous tenant', status: 'terminated', monthly_rent: 800_000 };
const units = [
  { id: '101', building_id: 'a', room_number: '101' },
  { id: '102', building_id: 'b', room_number: '102' },
];
const buildings = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
const paidRecord = {
  contract_id: 'ended', period_ym: month, status: 'paid', amount_paid: 500_000, paid_at: '2027-01-02',
};
const partialRecord = {
  contract_id: 'next', period_ym: month, status: 'partial', amount_paid: 300_000, paid_at: '2026-12-11',
};

test('historical settlement retains a terminated contract receipt in its billed month at the recorded amount', () => {
  const input = {
    buildings, units, contracts: [endedTenant, nextTenant, contract],
    payments: [paidRecord, partialRecord, { ...partialRecord, period_ym: '2027-01' }],
    month, today: '2027-02-01', buildingId: '',
  };
  const report = monthlySettlement(input);
  assert.deepEqual(report.rows.map((row) => row.id), ['ended', 'next']);
  assert.equal(report.rows[0].terminated, true);
  assert.equal(report.rows[0].paidAt, '2027-01-02');
  assert.equal(report.rows[0].expected, paidRecord.amount_paid);
  assert.deepEqual(report.totals, { expected: 1_050_000, received: 800_000, balance: 250_000 });
  assert.deepEqual(monthlySettlement({ ...input, buildingId: 'a' }).totals, {
    expected: 500_000, received: 500_000, balance: 0,
  });
});

test('current settlement includes scheduled charges without records and ignores invalid cash on unpaid rows', () => {
  const input = {
    buildings, units, contracts: [contract, nextTenant, { ...endedTenant, id: 'terminated-without-a-record' }],
    payments: [{ ...partialRecord, status: 'unpaid', amount_paid: 350_000 }],
    month, today: '2026-12-10', buildingId: '',
  };
  const report = monthlySettlement(input);
  assert.deepEqual(report.rows.map((row) => row.status), ['scheduled', 'scheduled']);
  assert.equal(report.rows[1].paidAt, null);
  assert.deepEqual(report.totals, { expected: 1_100_000, received: 0, balance: 1_100_000 });
  assert.deepEqual(monthlySettlement({ ...input, today: '2026-12-11' }).rows.map((row) => row.status), ['unpaid', 'unpaid']);
  assert.deepEqual(monthlySettlement({ ...input, today: '2027-01-01', buildingId: 'a' }).rows, []);
});

test('monthly arrears include overdue balances and apply the same building and historical record scope as settlement', () => {
  const dueToday = { ...contract, id: 'due-today', payment_day: 11 };
  const noCharge = { ...contract, id: 'no-charge', monthly_rent: 0, maintenance_fee: 0 };
  const input = {
    units, contracts: [contract, { ...nextTenant, payment_day: 25 }, dueToday, endedTenant, noCharge],
    payments: [
      paidRecord,
      { ...partialRecord, invoice_due_date: '2026-12-09', invoice_rent: 450_000, invoice_fee: 50_000 },
      { ...partialRecord, contract_id: dueToday.id },
    ],
    month, today: '2026-12-11', buildingId: '',
  };
  const arrears = monthlyArrears(input);
  assert.deepEqual(arrears.rows.map((row) => [row.contract.id, row.dueDate, row.paid, row.remaining]), [
    ['active', '2026-12-10', 0, 550_000],
    ['next', '2026-12-09', 300_000, 200_000],
  ]);
  assert.equal(arrears.total, 750_000);
  assert.deepEqual(monthlyArrears({ ...input, buildingId: 'b' }).rows.map((row) => row.unit.room_number), ['102']);
  assert.deepEqual(monthlyArrears({ ...input, today: '2027-01-01' }).rows.map((row) => row.contract.id), ['due-today', 'next']);
});

test('cumulative arrears group recorded past balances and current overdue amounts by tenant and room', () => {
  const renter = { ...contract, start_date: '2026-10-01', tenant_name: 'Tenant A', tenant_phone: '010-0000-0001' };
  const earlierLease = { ...renter, id: 'earlier', start_date: '2026-08-01', end_date: '2026-09-30', tenant_phone: '+82 10 0000 0001' };
  const differentRenter = { ...earlierLease, id: 'different', status: 'terminated', tenant_name: 'Other tenant' };
  const notDue = { ...nextTenant, payment_day: 20, tenant_phone: '' };
  const previousPayments = [
    { contract_id: renter.id, period_ym: '2026-11', status: 'partial', amount_paid: 350_000 },
    { contract_id: earlierLease.id, period_ym: '2026-09', status: 'partial', amount_paid: 450_000 },
    { contract_id: differentRenter.id, period_ym: '2026-08', status: 'unpaid', amount_paid: 0,
      invoice_rent: 50_000, invoice_fee: 0, invoice_due_date: '2026-08-10', invoice_issued_at: '2026-08-01' },
    { contract_id: renter.id, period_ym: '2026-10', status: 'paid', amount_paid: 550_000 },
    { contract_id: renter.id, period_ym: '2027-01', status: 'unpaid', amount_paid: 0 },
  ];
  const input = { units, contracts: [renter, earlierLease, differentRenter, notDue], currentPayments: [], previousPayments,
    today: '2026-12-11', buildingId: '' };
  const report = cumulativeArrears(input);
  assert.equal(report.total, 900_000);
  assert.deepEqual(report.groups.map((group) => [group.monthCount, group.total, group.rows.map((row) => row.month)]), [
    [3, 850_000, ['2026-09', '2026-11', '2026-12']],
    [1, 50_000, ['2026-08']],
  ]);
  assert.deepEqual(cumulativeArrears({ ...input, buildingId: 'b' }), { groups: [], rows: [], total: 0 });
});

test('terminating a lease keeps recorded arrears that fell due before the termination day', () => {
  const lease = { ...contract, id: 'moved-out', start_date: '2026-01-01', end_date: '2027-12-31', payment_day: 5,
    tenant_name: 'Tenant B', tenant_phone: '010-0000-0002' };
  const unpaid = (period_ym) => ({ contract_id: lease.id, period_ym, status: 'unpaid', amount_paid: 0 });
  const previousPayments = [unpaid('2026-09'), unpaid('2026-10'), { ...unpaid('2026-08'), status: 'paid', amount_paid: 550_000 }];
  const scope = { units, currentPayments: [unpaid('2026-11')], previousPayments, today: '2026-11-30', buildingId: '' };
  const months = (lease) => cumulativeArrears({ ...scope, contracts: [lease] }).rows.map((row) => row.month);

  assert.deepEqual(months(lease), ['2026-09', '2026-10', '2026-11']);
  assert.deepEqual(months({ ...lease, status: 'terminated', terminated_on: '2026-11-05' }), ['2026-09', '2026-10', '2026-11']);
  assert.deepEqual(months({ ...lease, status: 'terminated', terminated_on: '2026-11-04' }), ['2026-09', '2026-10']);
  assert.deepEqual(months({ ...lease, status: 'terminated', terminated_on: null }), ['2026-09', '2026-10', '2026-11']);
  assert.deepEqual(monthlyDueInfo([{ ...lease, status: 'terminated', terminated_on: '2026-11-04' }], [], '2026-11', '2026-11-30'), []);
});

test('expense amounts accept positive whole won and reject invalid or out-of-range entries', () => {
  assert.equal(parseExpenseAmount('120,000'), 120_000);
  assert.equal(parseExpenseAmount(' 3000 '), 3_000);
  for (const value of ['0', '-100', '1.25', '2e4', '12,34', '1,000,000,000,000', '']) {
    assert.equal(parseExpenseAmount(value), null);
  }
});

test('expense totals respect the building filter and December queries end in January', () => {
  const expenses = [
    { id: 'one', building_id: 'a', amount: 120_000 },
    { id: 'two', building_id: 'b', amount: 23_000 },
  ];
  assert.equal(expenseSummary(expenses, '').total, 143_000);
  assert.deepEqual(expenseSummary(expenses, 'b'), { rows: [expenses[1]], total: 23_000 });
  assert.equal(expenseSummary(expenses, 'missing').total, 0);
  assert.equal(nextYM('2026-12'), '2027-01');
});

test('issued invoice keeps its rate and due date after the contract changes', () => {
  const issued = { contract_id: contract.id, period_ym: month, status: 'unpaid', invoice_issued_at: '2026-12-01T01:00:00Z',
    invoice_rent: 400_000, invoice_fee: 50_000, invoice_due_date: '2026-12-05' };
  const [due] = monthlyDueInfo([{ ...contract, monthly_rent: 800_000 }], [issued], month, '2026-12-10');
  assert.equal(due.expected, 450_000);
  assert.equal(due.dueDate, '2026-12-05');
  assert.equal(due.overdue, true);
});

test('renewal conditions change on the effective date and monthly bills use the terms at the start of the month', () => {
  const previous = { start_date: '2026-01-01', end_date: '2026-12-15', deposit: 10_000_000, monthly_rent: 500_000, maintenance_fee: 50_000 };
  const next = { ...previous, start_date: '2026-12-16', end_date: '2027-12-15', deposit: 12_000_000, monthly_rent: 550_000 };
  const later = { ...next, start_date: '2027-12-16', end_date: '2028-12-15', monthly_rent: 600_000 };
  const renewed = { ...contract, ...later, start_date: previous.start_date, renewal_history: [{ previous, next }, { previous: next, next: later }] };
  assert.equal(contractTermsAt(renewed, '2026-12-15').deposit, 10_000_000);
  assert.equal(contractTermsAt(renewed, '2026-12-16').deposit, 12_000_000);
  assert.equal(expectedMonthly(renewed, null, '2026-12'), 550_000);
  assert.equal(expectedMonthly(renewed, null, '2027-01'), 600_000);
  assert.equal(expectedMonthly(renewed, null, '2028-01'), 650_000);
  assert.equal(expectedMonthly(renewed, { period_ym: '2027-01', invoice_rent: 510_000, invoice_fee: 40_000 }), 550_000);
});

test('yearly cash reports count dated receipts, flag missing dates and escape formula-like CSV text', () => {
  const properties = [{ id: 'a', name: '=1+1' }, buildings[1]];
  const report = operatingReport(properties, units, [nextTenant, endedTenant], [paidRecord, { ...partialRecord, paid_at: null }], [
    { building_id: 'a', expense_date: '2027-01-03', amount: 80_000, category: 'repair' },
    { building_id: 'a', expense_date: '2026-12-31', amount: 50_000, category: 'other' },
  ], 2027, 'a');
  assert.equal(report.income, 500_000);
  assert.equal(report.expense, 80_000);
  assert.equal(report.net, 420_000);
  assert.equal(report.months[0].income, 500_000);
  assert.match(taxLedgerCsv(report.rows), /"'=1\+1"/);

  const missing = operatingReport(properties, units, [nextTenant], [{ ...partialRecord, paid_at: null }], [], 2026, 'b');
  assert.equal(missing.undated, 1);
  assert.equal(missing.income, 0);
  assert.match(taxLedgerCsv(missing.rows), /납부일 미입력/);
});

test('split receipts for one billing month are assigned to their actual days and years', () => {
  const first = { ...paidRecord, amount_paid: 200_000, paid_at: '2026-12-29' };
  const second = { ...paidRecord, amount_paid: 300_000, paid_at: '2027-01-02' };
  const receipts = [first, second];
  const previousReport = operatingReport(buildings, units, [endedTenant], receipts, [], 2026, 'a');
  const followingReport = operatingReport(buildings, units, [endedTenant], receipts, [], 2027, 'a');
  assert.equal(previousReport.income, 200_000);
  assert.equal(followingReport.income, 300_000);
  assert.equal(followingReport.rows[0].period, month);
  assert.equal(dailyCashReport(buildings, units, [endedTenant], receipts, [], '2027-01-02', 'a').income, 300_000);
});

test('daily cash reports use only exact payment and expense dates for the selected building', () => {
  const day = '2027-01-02';
  const report = dailyCashReport(buildings, units, [endedTenant, nextTenant], [
    paidRecord,
    { ...paidRecord, paid_at: null },
    { ...paidRecord, paid_at: '2027-01-01' },
    { ...paidRecord, status: 'unpaid' },
    { ...partialRecord, paid_at: day },
  ], [
    { building_id: 'a', expense_date: day, amount: 80_000, category: 'repair', memo: '수전 교체' },
    { building_id: 'a', expense_date: '2027-01-03', amount: 50_000, category: 'other' },
    { building_id: 'b', expense_date: day, amount: 20_000, category: 'other' },
  ], day, 'a');
  assert.equal(report.income, 500_000);
  assert.equal(report.expense, 80_000);
  assert.equal(report.net, 420_000);
  assert.deepEqual(report.rows.map((row) => [row.kind, row.period, row.memo]), [
    ['수납', '2026-12', ''], ['지출', '', '수전 교체'],
  ]);
});

test('home sends ordinary accounts to the dashboard and routes linked accounts to their portals', () => {
  const empty = { owns_buildings: false, has_tenant_contract: false, has_staff_assignment: false };
  assert.equal(defaultPortal(empty, undefined), 'landlord');
  assert.equal(defaultPortal(empty, 'tenant'), 'landlord');
  assert.equal(defaultPortal(empty, 'landlord'), 'landlord');
  assert.equal(defaultPortal(empty, 'staff'), 'landlord');
  assert.equal(defaultPortal({ ...empty, has_tenant_contract: true }, 'landlord'), 'tenant');
  assert.equal(defaultPortal({ ...empty, has_staff_assignment: true }, undefined), 'staff');
  assert.equal(defaultPortal({ ...empty, has_tenant_contract: true, has_staff_assignment: true }, 'staff'), 'staff');
  assert.equal(defaultPortal({ ...empty, owns_buildings: true, has_tenant_contract: true }, 'tenant'), 'landlord');
});
