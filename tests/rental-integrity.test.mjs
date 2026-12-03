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
const { todayISO, nextYM, previousYM } = await vite.ssrLoadModule('/src/lib/format.ts');
const { parseReminderSteps, reminderStepLabel } = await vite.ssrLoadModule('/src/lib/arrearsReminders.ts');
const { daysLeft, defaultPaidEndDate, usageRatio, usageText } = await vite.ssrLoadModule('/src/lib/accountPlan.ts');
const { formatPlanCapacity, subscriptionPlans } = await vite.ssrLoadModule('/src/lib/subscriptionPlans.ts');
const { formatArea, isValidBusinessNumber, normalizeBusinessNumber, parseArea, parseCount, toPyeong, unitSummary } = await vite.ssrLoadModule('/src/lib/buildings.ts');
const { allocateByUsage, computeFeeBatch, defaultFeeDrafts, feeNoticeTitle, feeNoticeTotals, parseFeeAmount, parseReading, templateFeeDrafts, validateFeeItems, validateFeeTemplate } = await vite.ssrLoadModule('/src/lib/feeNotices.ts');
const { cumulativeArrears, monthlyArrears, monthlySettlement } = await vite.ssrLoadModule('/src/lib/settlement.ts');
const { expenseSummary, parseExpenseAmount } = await vite.ssrLoadModule('/src/lib/expenses.ts');
const { isDueSoon, summarizePortfolio } = await vite.ssrLoadModule('/src/lib/dashboard.ts');
const { currentJeonseLeases, currentMonthlyLeases, groupTenants, normalizeEmail } = await vite.ssrLoadModule('/src/lib/tenants.ts');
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
    ownerUseUnits: 0,
    rentableUnits: 5,
    vacantUnits: 3,
    tenantCount: 4,
    tenantsByPhase: { current: 1, scheduled: 1, previous: 2 },
    contractsByPhase: { current: 3, scheduled: 2, expired: 1, terminated: 1 },
  });
});

test('an owner-use unit is neither vacant nor rented and is left out of the occupancy base', () => {
  const rooms = [{ id: '101' }, { id: '102', status: 'owner_use' }, { id: '103' }, { id: '104', status: 'occupied' }];
  const portfolio = summarizePortfolio(rooms, [{ ...contract, unit_id: '101', tenant_name: 'Tenant A', tenant_phone: '010-0000-0001' }], '2026-12-11');
  assert.equal(portfolio.ownerUseUnits, 1);
  assert.equal(portfolio.rentableUnits, 3);
  assert.equal(portfolio.occupiedUnits, 1);
  assert.equal(portfolio.vacantUnits, 2);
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

test('home sends owners and team members to the dashboard and tenants to their portal', () => {
  const empty = { owns_buildings: false, has_tenant_contract: false, is_site_admin: false };
  assert.equal(defaultPortal(empty), 'landlord');
  assert.equal(defaultPortal({ ...empty, has_tenant_contract: true }), 'tenant');
  // 팀원은 account_portal_context에서 owns_buildings가 true로 온다.
  assert.equal(defaultPortal({ ...empty, owns_buildings: true, is_team_member: true, has_tenant_contract: true }), 'landlord');
});


test('fee notice items accept whole won amounts and reject unnamed or invalid entries', () => {
  assert.equal(parseFeeAmount('18,400원'), 18_400);
  assert.equal(parseFeeAmount('0'), 0);
  for (const value of ['', '-1', '1.5', '1e3', '100000001']) assert.equal(parseFeeAmount(value), null);

  assert.deepEqual(validateFeeItems([
    { label: ' 일반관리비 ', amount: '30,000' }, { label: '', amount: '' }, { label: '전기료', amount: '18400' },
  ]), { items: [{ label: '일반관리비', amount: 30_000 }, { label: '전기료', amount: 18_400 }] });
  assert.ok('error' in validateFeeItems([{ label: '', amount: '' }]));
  assert.ok('error' in validateFeeItems([{ label: '', amount: '5000' }]));
  assert.ok('error' in validateFeeItems([{ label: '수도료', amount: 'abc' }]));
  assert.ok('error' in validateFeeItems([{ label: 'x'.repeat(31), amount: '1' }]));
});

test('new fee notices start from last month items, then the lease fee, then the standard labels', () => {
  assert.deepEqual(defaultFeeDrafts([{ label: '전기료', amount: 12_000 }], 50_000), [{ label: '전기료', amount: '12000' }]);
  assert.deepEqual(defaultFeeDrafts(undefined, 50_000), [{ label: '관리비', amount: '50000' }]);
  assert.deepEqual(defaultFeeDrafts([], 0).map((draft) => draft.label), ['일반관리비', '전기료', '수도료', '가스료']);
});

test('fee notice totals add earlier arrears to what is still owed this month', () => {
  const notice = { rent: 500_000, fee_total: 70_200, status: 'unpaid', amount_paid: 0, previous_arrears: 550_000 };
  assert.deepEqual(feeNoticeTotals(notice), { charged: 570_200, outstanding: 570_200, payable: 1_120_200 });
  assert.deepEqual(feeNoticeTotals({ ...notice, status: 'partial', amount_paid: 200_000 }), { charged: 570_200, outstanding: 370_200, payable: 920_200 });
  assert.deepEqual(feeNoticeTotals({ ...notice, status: 'paid', amount_paid: 570_200, previous_arrears: 0 }), { charged: 570_200, outstanding: 0, payable: 0 });
  assert.equal(feeNoticeTitle('2026-01'), '2026년 1월 관리비 고지서');
  assert.equal(previousYM('2026-01'), '2025-12');
  assert.equal(previousYM('2026-11'), '2026-10');
});

test('a building bill is split by usage to the won and the shares add up to the bill', () => {
  assert.deepEqual(allocateByUsage(100_000, [120, 80]), [60_000, 40_000]);
  // 100,000 / 3 rooms with equal use: the extra won goes to the first room
  assert.deepEqual(allocateByUsage(100_000, [10, 10, 10]), [33_334, 33_333, 33_333]);
  const shares = allocateByUsage(187_650, [123.4, 98.15, 0, 210.6]);
  assert.equal(shares.reduce((sum, share) => sum + share, 0), 187_650);
  assert.equal(shares[2], 0);
  // With the building's own meter total, common and vacant use stays with the owner
  assert.deepEqual(allocateByUsage(150_000, [100, 100], 300), [50_000, 50_000]);
  assert.deepEqual(allocateByUsage(50_000, [0, 0]), [0, 0]);
  assert.throws(() => allocateByUsage(10_000, [60, 60], 100), /호실 사용량 합계보다 작습니다/);
  assert.equal(parseReading('1,234.5'), 1234.5);
  assert.equal(parseReading('1.234'), null);
  assert.equal(parseReading('-3'), null);
});

test('a batch fills fixed, metered and manual lines for each room and reports missing readings', () => {
  const template = [
    { id: 'gen', label: '일반관리비', kind: 'fixed', amount: 30_000 },
    { id: 'elec', label: '전기료', kind: 'metered', unit: 'kWh' },
    { id: 'net', label: '인터넷', kind: 'manual' },
  ];
  const row = (contractId, previous, current, net = '15000') => ({
    contractId, include: true, locked: false, meters: { elec: { previous, current } }, manual: { net },
  });
  const totals = { elec: { amount: '180000', usage: '' } };
  const { rows, errors } = computeFeeBatch(template, [row('a', '1230', '1350'), row('b', '500', '560')], totals);
  assert.deepEqual(errors, []);
  assert.deepEqual(rows[0].items.map((item) => [item.label, item.amount]), [['일반관리비', 30_000], ['전기료', 120_000], ['인터넷', 15_000]]);
  assert.deepEqual(rows[1].items[1], {
    label: '전기료', amount: 60_000, kind: 'metered', template_id: 'elec', unit: 'kWh',
    previous_reading: 500, current_reading: 560, usage: 60, building_total_amount: 180_000,
  });

  const missing = computeFeeBatch(template, [row('a', '1230', ''), row('b', '500', '560')], totals);
  assert.match(missing.rows[0].error, /검침값을 입력/);
  assert.match(missing.rows[1].error, /배분할 수 없습니다/);
  assert.match(computeFeeBatch(template, [row('a', '1350', '1230')], totals).rows[0].error, /전월보다 작습니다/);
  assert.deepEqual(computeFeeBatch(template, [row('a', '1', '2')], { elec: { amount: '', usage: '' } }).errors, ['전기료: 건물 전체 고지 금액을 입력해 주세요.']);
  // A room left out of this issue does not take a share
  const skipped = computeFeeBatch(template, [row('a', '0', '10'), { ...row('b', '0', '30'), include: false }], totals);
  assert.equal(skipped.rows[0].items[1].amount, 180_000);
});

test('building templates validate names and fixed amounts and seed the single-room editor', () => {
  assert.equal(validateFeeTemplate([{ id: '1', label: '청소비', kind: 'fixed', amount: 10_000 }]), null);
  assert.match(validateFeeTemplate([{ id: '1', label: '', kind: 'manual' }]), /항목명/);
  assert.match(validateFeeTemplate([{ id: '1', label: '전기', kind: 'metered' }, { id: '2', label: '전기', kind: 'manual' }]), /중복/);
  assert.deepEqual(templateFeeDrafts([{ id: '1', label: '청소비', kind: 'fixed', amount: 10_000 }, { id: '2', label: '전기료', kind: 'metered' }]),
    [{ label: '청소비', amount: '10000' }, { label: '전기료', amount: '' }]);
});

test('building details convert areas to pyeong and check business registration numbers', () => {
  assert.equal(toPyeong(330.5), 100);
  assert.equal(toPyeong(84.97), 25.7);
  assert.equal(formatArea(330.5), '330.5㎡ (약 100평)');
  assert.equal(formatArea(null), '');
  assert.equal(parseArea(''), null);
  assert.equal(parseArea('1,234.56㎡'), 1234.56);
  assert.equal(parseArea('12.345'), undefined);
  assert.equal(parseCount('', 1, 200), null);
  assert.equal(parseCount('0', 1, 200), undefined);
  assert.equal(parseCount('5', 1, 200), 5);
  assert.equal(normalizeBusinessNumber('2208162517'), '220-81-62517');
  assert.equal(normalizeBusinessNumber(''), '');
  assert.equal(normalizeBusinessNumber('12345'), null);
  assert.equal(isValidBusinessNumber('220-81-62517'), true);
  assert.equal(isValidBusinessNumber('123-45-67891'), true);
  assert.equal(isValidBusinessNumber('123-45-67890'), false);
});

test('equal and area fees are split over every unit and vacant shares are not billed', () => {
  const template = [
    { id: 'gen', label: '일반관리비', kind: 'equal' },
    { id: 'clean', label: '청소비', kind: 'area' },
  ];
  const row = (contractId, unitLabel, area) => ({ contractId, unitLabel, area, include: true, locked: false, meters: {}, manual: {} });
  const totals = { gen: { amount: '360000', usage: '' }, clean: { amount: '60000', usage: '' } };
  const rows = [row('a', '101호', 30), row('b', '102호', 60)];
  const vacant = [{ label: '103호', area: 30 }];

  const result = computeFeeBatch(template, rows, totals, vacant);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.rows.map((entry) => entry.items.map((item) => item.amount)), [[120_000, 15_000], [120_000, 30_000]]);
  assert.deepEqual(result.rows[1].items[1], {
    label: '청소비', amount: 30_000, kind: 'area', template_id: 'clean', building_total_amount: 60_000, area: 60, total_area: 120,
  });
  assert.equal(result.rows[0].items[0].share_count, 3);

  // 100,000 over three units: the shares still add up to the bill
  const uneven = computeFeeBatch([template[0]], [row('a', '101호', 1), row('b', '102호', 1), row('c', '103호', 1)], { gen: { amount: '100000', usage: '' } });
  assert.deepEqual(uneven.rows.map((entry) => entry.items[0].amount), [33_334, 33_333, 33_333]);

  const missingArea = computeFeeBatch(template, rows, totals, [{ label: '103호', area: null }]);
  assert.match(missingArea.errors[0], /전용면적이 없는 호실.*103호/);
  assert.match(computeFeeBatch(template, rows, { gen: { amount: '', usage: '' }, clean: totals.clean }).errors[0], /일반관리비: 건물 전체 금액/);
});

test('unit summaries show floor, area in pyeong, rooms and use', () => {
  assert.equal(unitSummary({ floor: 3, exclusive_area: 33.06, rooms: 1, bathrooms: 1, usage: 'residential' }), '3층 · 전용 33.06㎡(10평) · 방 1 · 화장실 1 · 주거');
  assert.equal(unitSummary({ floor: null }), '');
});

test('tenant e-mail is optional, trimmed and lower-cased, and shared across a tenant\'s leases', () => {
  assert.equal(normalizeEmail(''), '');
  assert.equal(normalizeEmail('  Hong.GilDong@Example.COM '), 'hong.gildong@example.com');
  for (const bad of ['hong', 'hong@', 'hong@example', 'a b@example.com', '@example.com']) assert.equal(normalizeEmail(bad), null);
  const lease = { ...contract, tenant_name: '홍길동', tenant_phone: '010-1111-2222' };
  const [tenant] = groupTenants([
    { ...lease, id: 'old', tenant_email: '' },
    { ...lease, id: 'new', tenant_email: 'hong@example.com' },
  ], '2026-12-11');
  assert.equal(tenant.email, 'hong@example.com');
});

test('reminder schedules take one to three increasing day counts and name the last step as the final notice', () => {
  assert.deepEqual(parseReminderSteps(['1', '7', '30']), [1, 7, 30]);
  assert.deepEqual(parseReminderSteps(['3', '', '']), [3]);
  assert.match(parseReminderSteps(['', '', '']), /하나 이상/);
  assert.match(parseReminderSteps(['7', '7', '']), /늦은 날/);
  assert.match(parseReminderSteps(['0']), /1~365/);
  assert.match(parseReminderSteps(['a']), /숫자/);
  assert.equal(reminderStepLabel(1, 3), '1차 안내');
  assert.equal(reminderStepLabel(2, 3), '2차 안내');
  assert.equal(reminderStepLabel(3, 3), '최종 안내');
  assert.equal(reminderStepLabel(1, 1), '1차 안내');
});

test('plan limits shown on the pricing pages match the limits the database enforces', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  // The limits in force are the ones in the last migration that (re)defines account_plan().
  const folder = new URL('../supabase/migrations/', import.meta.url);
  let sql = '';
  for (const name of (await readdir(folder)).filter((file) => file.endsWith('.sql')).sort()) {
    const text = await readFile(new URL(name, folder), 'utf8');
    if (/FUNCTION public\.account_plan\(/.test(text)) sql = text;
  }
  for (const plan of subscriptionPlans.filter((item) => item.capacity)) {
    // free: 'plan', 'free' 분기 / 유료: WHEN 'starter' 등. 저장 공간 한도는 storage_mb.
    const head = plan.id === 'free' ? String.raw`'plan', 'free'[\s\S]*?'limits', ` : String.raw`WHEN '${plan.id}' THEN `;
    const match = sql.match(new RegExp(head + String.raw`jsonb_build_object\('buildings', (\d+), 'units', (\d+), 'members', (\d+), 'storage_gb', (?:\d+|NULL), 'storage_mb', (\d+)\)`));
    assert.ok(match, `${plan.id} limits are defined in the database`);
    assert.deepEqual(plan.capacity, { buildings: Number(match[1]), units: Number(match[2]), members: Number(match[3]), storageMb: Number(match[4]) });
  }
  assert.deepEqual(subscriptionPlans.find((plan) => plan.id === 'free').capacity, { buildings: 3, units: 3, members: 0, storageMb: 100 });
  assert.deepEqual(subscriptionPlans.find((plan) => plan.id === 'starter').capacity, { buildings: 10, units: 100, members: 5, storageMb: 1024 });
  assert.deepEqual(subscriptionPlans.find((plan) => plan.id === 'pro').capacity, { buildings: 20, units: 400, members: 10, storageMb: 10240 });
  assert.equal(formatPlanCapacity({ buildings: 20, units: 400, members: 10, storageMb: 10240 }), '건물 20동 · 호실 400개 · 팀원 10명 · 저장 공간 10GB');
  assert.equal(formatPlanCapacity({ buildings: 3, units: 3, members: 0, storageMb: 100 }), '건물 3동 · 호실 3개 · 저장 공간 100MB');
  assert.equal(formatPlanCapacity(null), '건물·호실·팀원·저장 공간 협의');
});

test('plan usage reads as used over limit, and unlimited plans show no ratio', () => {
  assert.equal(usageText(4, 10, '동'), '4 / 10동');
  assert.equal(usageText(1234, null, '개'), '1,234개 / 제한 없음');
  assert.equal(usageRatio(45, 50), 0.9);
  assert.equal(usageRatio(60, 50), 1);
  assert.equal(usageRatio(3, null), null);
  assert.equal(usageRatio(0, 0), null);
  assert.equal(daysLeft('2026-12-10', '2026-11-30'), 10);
  assert.equal(daysLeft(null, '2026-11-30'), null);
});

test('a free plan comes first, and sign-up still starts with a three-month starter trial', () => {
  assert.deepEqual(subscriptionPlans.map((plan) => plan.id), ['free', 'starter', 'pro', 'enterprise']);
  assert.equal(subscriptionPlans[1].trial, '가입 후 3개월 체험 무료');
});

test('a paid month ends the day before the same date next month, like the trial', () => {
  assert.equal(defaultPaidEndDate('2026-11-30'), '2026-12-29');
  assert.equal(defaultPaidEndDate('2026-12-15'), '2027-01-14');
  assert.equal(defaultPaidEndDate('2027-01-31'), '2027-02-27');
  assert.equal(defaultPaidEndDate('2028-01-31'), '2028-02-28');
});

test('building view policy checks the row itself so insert().select() returns new buildings', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const latest = readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()
    .map((name) => readFileSync(new URL(name, dir), 'utf8'))
    .filter((sql) => sql.includes('CREATE POLICY buildings_view')).at(-1);
  const policy = latest.slice(latest.indexOf('CREATE POLICY buildings_view'), latest.indexOf(';', latest.indexOf('CREATE POLICY buildings_view')));
  assert.match(policy, /building_row_access\(owner_id, id, 'view'\)/);
  assert.doesNotMatch(policy, /building_access\(id/);
});

test('team role permissions match the database role table', async () => {
  const { TEAM_ROLE_PERMISSIONS, teamCanCompanyWide, teamCanCreateBuildings, OWNER_CONTEXT } = await vite.ssrLoadModule('/src/lib/team.ts');
  assert.deepEqual(TEAM_ROLE_PERMISSIONS, {
    admin: ['view', 'payments', 'expenses', 'manage'], cashier: ['view', 'payments'], accountant: ['view', 'expenses'], viewer: ['view'],
  });
  assert.equal(teamCanCreateBuildings(OWNER_CONTEXT), true);
  assert.equal(teamCanCreateBuildings({ is_member: true, owner_id: 'o', role: 'admin', all_buildings: false, permissions: TEAM_ROLE_PERMISSIONS.admin }), false);
  assert.equal(teamCanCompanyWide({ is_member: true, owner_id: 'o', role: 'cashier', all_buildings: true, permissions: TEAM_ROLE_PERMISSIONS.cashier }, 'payments'), true);
  assert.equal(teamCanCompanyWide({ is_member: true, owner_id: 'o', role: 'cashier', all_buildings: false, permissions: TEAM_ROLE_PERMISSIONS.cashier }, 'payments'), false);
});

test('late interest is a reference amount from the day after the due date, rounded down', async () => {
  const { lateInterest } = await vite.ssrLoadModule('/src/lib/tenantNotices.ts');
  assert.deepEqual(lateInterest(500000, '2026-11-05', '2026-11-05', 12), { days: 0, amount: 0 });
  assert.deepEqual(lateInterest(500000, '2026-11-05', '2026-12-05', 12), { days: 30, amount: 4931 });
  assert.deepEqual(lateInterest(500000, '2026-11-05', '2026-12-05', 0), { days: 0, amount: 0 });
  assert.deepEqual(lateInterest(0, '2026-11-05', '2026-12-05', 12), { days: 0, amount: 0 });
  // 2028년 2월(윤년)을 지나도 실제 날짜 차이로 센다.
  assert.equal(lateInterest(1000000, '2028-02-27', '2028-03-01', 20).days, 3);
});

test('VAT report splits taxable rent, computes deemed rent by days, and keeps exempt income apart', async () => {
  const { vatReport, splitVat, periodRange } = await vite.ssrLoadModule('/src/lib/vatReport.ts');
  assert.deepEqual(splitVat(1100000), { supply: 1000000, vat: 100000 });
  assert.deepEqual(periodRange(2026, 'h1'), { months: ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'], start: '2026-01-01', end: '2026-06-30' });
  const building = { id: 'b1', name: '상가동' };
  const units = [{ id: 'u1', building_id: 'b1', room_number: '101' }, { id: 'u2', building_id: 'b1', room_number: '201' }];
  const base = { payment_day: 5, status: 'active', renewal_status: 'pending', memo: '', renewal_history: [] };
  const shop = { ...base, id: 'c1', unit_id: 'u1', tenant_name: '상점', deposit: 36500000, monthly_rent: 1100000, maintenance_fee: 0,
    start_date: '2026-02-01', end_date: '2027-01-31', vat_type: 'taxable' };
  const home = { ...base, id: 'c2', unit_id: 'u2', tenant_name: '주거', deposit: 10000000, monthly_rent: 500000, maintenance_fee: 50000,
    start_date: '2025-01-01', end_date: '2026-12-31', vat_type: 'exempt' };
  const report = vatReport({
    year: 2026, period: 'q1', contracts: [shop, home], units, buildings: [building], buildingId: '', rate: 3.1,
    payments: [{ contract_id: 'c1', period_ym: '2026-03', invoice_rent: 1000000, invoice_fee: 100000 }],
    receipts: [{ contract_id: 'c1', amount_paid: 1100000, paid_at: '2026-02-05' }, { contract_id: 'c2', amount_paid: 550000, paid_at: '2026-04-01' }],
  });
  // 상가: 2·3월 두 달(1월은 계약 전) = 2,200,000 → 공급가액 2,000,000 / 세액 200,000
  assert.equal(report.taxable.charged, 2200000);
  assert.equal(report.taxable.supply, 2000000);
  assert.equal(report.taxable.vat, 200000);
  // 간주임대료: 36,500,000 × 59일(2/1~3/31) × 3.1% ÷ 365 = 182,900, 세액 18,290
  assert.equal(report.taxable.deemedRent, 182900);
  assert.equal(report.taxable.deemedVat, 18290);
  assert.equal(report.taxable.received, 1100000);
  // 주거: 1~3월 550,000 × 3, 기간 밖(4월) 입금은 빼고 부가세 없음
  assert.equal(report.exempt.charged, 1650000);
  assert.equal(report.exempt.received, 0);
  assert.equal(report.exemptRows[0].vat, 0);
  // 건물 필터
  assert.equal(vatReport({ year: 2026, period: 'q1', contracts: [shop], units, buildings: [building], buildingId: 'other', rate: 3.1, payments: [], receipts: [] }).taxableRows.length, 0);
});

test('housing rental income report sums residential rent and fees, and estimates separate taxation', async () => {
  const { rentalIncomeReport, housingDeemedRent, estimateHousingTax } = await vite.ssrLoadModule('/src/lib/rentalIncome.ts');
  const building = { id: 'b1', name: '빌라' };
  const units = [{ id: 'u1', building_id: 'b1', room_number: '101' }, { id: 'u2', building_id: 'b1', room_number: '102' }];
  const base = { payment_day: 5, status: 'active', renewal_status: 'pending', memo: '', renewal_history: [] };
  const home = { ...base, id: 'c1', unit_id: 'u1', tenant_name: '주거', deposit: 10000000, monthly_rent: 500000, maintenance_fee: 50000,
    start_date: '2025-01-01', end_date: '2027-12-31', vat_type: 'exempt' };
  const shop = { ...base, id: 'c2', unit_id: 'u2', tenant_name: '상가', deposit: 0, monthly_rent: 1000000, maintenance_fee: 0,
    start_date: '2026-01-01', end_date: '2027-12-31', vat_type: 'taxable' };
  const report = rentalIncomeReport({ year: 2026, contracts: [home, shop], units, buildings: [building], buildingId: '', payments: [],
    receipts: [{ contract_id: 'c1', amount_paid: 550000, paid_at: '2026-03-05' }, { contract_id: 'c1', amount_paid: 550000, paid_at: '2027-01-05' }] });
  // 과세(상가) 계약은 빼고, 주거 12개월: 월세 6,000,000 / 관리비 600,000, 그 해 입금만 합친다.
  assert.equal(report.rows.length, 1);
  assert.equal(report.rows[0].months, 12);
  assert.equal(report.totals.rent, 6000000);
  assert.equal(report.totals.fee, 600000);
  assert.equal(report.totals.received, 550000);
  // 간주임대료: 3주택 미만이면 0, 3주택 이상이면 3억 초과분 × 60% × 이자율
  assert.equal(housingDeemedRent(400_000_000 * 365, 365, 3.1, false), 0);
  assert.equal(housingDeemedRent(400_000_000 * 365, 365, 3.1, true), 1860000);
  assert.equal(housingDeemedRent(200_000_000 * 365, 365, 3.1, true), 0);
  // 분리과세: 600만 원, 미등록 → (6,000,000 × 50% − 2,000,000) × 14% = 140,000
  assert.deepEqual(estimateHousingTax(6000000, { registered: false }), { kind: 'separate', income: 6000000, expenseRate: 0.5, deduction: 2000000, base: 1000000, tax: 140000, localTax: 14000 });
  // 등록 임대주택: (6,000,000 × 40% − 4,000,000) → 0
  assert.equal(estimateHousingTax(6000000, { registered: true }).tax, 0);
  assert.equal(estimateHousingTax(25000000, { registered: false }).kind, 'comprehensive');
});

test('excel import reads other services\' columns and Korean money, dates and rooms', async () => {
  const m = await vite.ssrLoadModule('/src/lib/importExcel.ts');
  // 열 이름이 달라도 같은 뜻이면 짝짓는다.
  const headers = ['No', '건물명', '호수', '임차인', '휴대폰', '보증금(만원)', '월차임', '관리비', '입주일', '만기일', '결제일', '비고'];
  assert.deepEqual(m.autoMap(headers), ['', 'building', 'room', 'tenant_name', 'tenant_phone', 'deposit', 'monthly_rent', 'maintenance_fee', 'start_date', 'end_date', 'payment_day', 'memo']);
  assert.equal(m.findHeaderRow([['임대 현황'], ['2026.12.01 기준'], headers, ['1', '가온', '101']]), 2);
  // 금액
  assert.equal(m.parseMoney('1,000만원'), 10000000);
  assert.equal(m.parseMoney('1억2천만'), 120000000);
  assert.equal(m.parseMoney('1억 2천'), 120000000);
  assert.equal(m.parseMoney('55만'), 550000);
  assert.equal(m.parseMoney('500,000원'), 500000);
  assert.equal(m.parseMoney(1000, '보증금(만원)'), 10000000);
  assert.equal(m.parseMoney('협의'), null);
  // 날짜
  assert.equal(m.parseDate('2024.3.1'), '2024-03-01');
  assert.equal(m.parseDate('24-03-01'), '2024-03-01');
  assert.equal(m.parseDate('2024년 3월 1일'), '2024-03-01');
  assert.equal(m.parseDate(20240301), '2024-03-01');
  assert.equal(m.parseDate(45352), '2024-03-01');
  assert.equal(m.parseDate('2024.2.30'), null);
  assert.deepEqual(m.parsePeriod('2024.03.01 ~ 2026.02.28'), ['2024-03-01', '2026-02-28']);
  // 호실·층, 전화, 납부일, 부가세, 면적
  assert.deepEqual(m.parseRoom('302호'), { room: '302', floor: 3 });
  assert.deepEqual(m.parseRoom('B101'), { room: 'B101', floor: -1 });
  assert.equal(m.parsePhone('01012345678'), '010-1234-5678');
  assert.equal(m.parsePaymentDay('매월 5일'), 5);
  assert.equal(m.parsePaymentDay('말일'), 28);
  assert.equal(m.parseVat('부가세 별도'), 'taxable');
  assert.equal(m.parseVat('면세'), 'exempt');
  assert.equal(m.parseArea('10평', '면적'), 33.06);
  // CSV (따옴표 안 쉼표)
  assert.deepEqual(m.parseCsv('건물,호수,보증금\r\n가온,101,"10,000,000"\r\n'), [['건물', '호수', '보증금'], ['가온', '101', '10,000,000']]);
  // 줄 만들기와 검사: 파일 안 중복, 날짜 오류, 세입자 없는 줄은 호실만
  const sheet = [headers,
    ['1', '가온', '101호', '김하나', '01011112222', 1000, '50만', '5만', '2025.03.01', '2027.02.28', '매월 5일', ''],
    ['2', '가온', '101', '박둘', '', 500, '40만', '', '2026.01.01', '2026.12.31', '', ''],
    ['3', '가온', '102', '', '', '', '', '', '', '', '', '공실'],
    ['4', '가온', '103', '최셋', '', 500, '40만', '', '2026.05.01', '2026.01.01', '', '']];
  const rows = m.buildRows(sheet, 0, m.autoMap(headers), { defaultBuilding: '' });
  assert.equal(rows[0].deposit, 10000000);
  assert.equal(rows[0].monthly_rent, 500000);
  assert.equal(rows[0].tenant_phone, '010-1111-2222');
  assert.equal(rows[0].floor, 1);
  const checked = m.checkRows(rows, 0, { buildings: [], units: [], contracts: [] });
  assert.deepEqual(checked.map((row) => row.errors.length > 0), [false, true, false, true]);
  assert.match(checked[1].errors[0], /2번째 줄과 같은 호실/);
  assert.equal(checked[2].data.tenant_name, '');
});

test('payment import reads months, wide month columns and matches the right contract', async () => {
  const m = await vite.ssrLoadModule('/src/lib/importExcel.ts');
  assert.equal(m.parseMonth('2026-01'), '2026-01');
  assert.equal(m.parseMonth('2026년 3월분'), '2026-03');
  assert.equal(m.parseMonth('26.11'), '2026-11');
  assert.equal(m.parseMonth(202605), '2026-05');
  assert.equal(m.parseMonth('7월', 2025), '2025-07');
  assert.equal(m.parseMonth('7월'), null);
  assert.deepEqual(m.monthColumns(['호수', '임차인', '1월', '2월', '비고'], 2026).map((item) => item.month), ['2026-01', '2026-02']);
  const building = { id: 'b1', name: '가온빌딩' };
  const units = [{ id: 'u1', building_id: 'b1', room_number: '101' }];
  const contracts = [
    { id: 'old', unit_id: 'u1', tenant_name: '이전', start_date: '2024-01-01', end_date: '2025-12-31', payment_day: 10, status: 'active' },
    { id: 'new', unit_id: 'u1', tenant_name: '김하나', start_date: '2026-01-01', end_date: '2027-12-31', payment_day: 5, status: 'active' },
  ];
  // 한 줄 한 입금: 납부 월이 없으면 입금일의 달
  const long = [['건물명', '호수', '입금일', '입금액'], ['가온빌딩', '101호', '2025.12.10', '55만'], ['가온빌딩', '101', '2026.02.04', 550000], ['가온빌딩', '999', '2026.02.04', 1]];
  const rows = m.buildPaymentRows(long, 0, m.autoMapWith(long[0], m.PAYMENT_FIELDS), { defaultBuilding: '', wideYear: null });
  const checked = m.checkPayments(rows, { buildings: [building], units, contracts }, '2026-12-02');
  assert.deepEqual(checked.map((row) => row.contractId), ['old', 'new', null]);
  assert.deepEqual(checked.map((row) => row.data.month), ['2025-12', '2026-02', '2026-02']);
  assert.match(checked[2].errors[0], /999호가 없습니다/);
  // 월별 열 양식: 금액이 있는 달만, 입금일은 계약 납부일
  const wide = [['건물명', '호수', '임차인', '1월', '2월', '3월'], ['가온빌딩', '101', '김하나', 550000, '', '55만']];
  const wideRows = m.buildPaymentRows(wide, 0, ['building', 'room', 'tenant_name', '', '', ''], { defaultBuilding: '', wideYear: 2026 });
  const wideChecked = m.checkPayments(wideRows, { buildings: [building], units, contracts }, '2026-12-02');
  assert.deepEqual(wideChecked.map((row) => [row.data.month, row.data.paid_at, row.data.amount]), [['2026-01', '2026-01-05', 550000], ['2026-03', '2026-03-05', 550000]]);
  assert.match(wideChecked[0].warnings[0], /납부일로 넣습니다/);
});

test('import formats are recognized by their column titles', async () => {
  const m = await vite.ssrLoadModule('/src/lib/importExcel.ts');
  const homebutton = { name: '임대 현황', source: '홈버튼', columns: { 세대번호: 'room', 계약자명: 'tenant_name', 임대보증금원: 'deposit', 월임대료원: 'monthly_rent' } };
  const ours = { name: '표준 양식', columns: { 건물이름: 'building', 호실: 'room', 세입자이름: 'tenant_name' } };
  const headers = ['No', '세대 번호', '계약자명', '임대보증금(원)', '월 임대료(원)', '비고'];
  const found = m.detectPreset(headers, [ours, homebutton]);
  assert.equal(found.preset.source, '홈버튼');
  assert.equal(found.score, 1);
  assert.deepEqual(m.applyPreset(found.preset, headers), ['', 'room', 'tenant_name', 'deposit', 'monthly_rent', '']);
  // 3/4만 맞아도(75%) 인식, 절반이면 인식하지 않는다.
  assert.ok(m.detectPreset(['세대번호', '계약자명', '임대보증금(원)'], [homebutton]));
  assert.equal(m.detectPreset(['세대번호', '계약자명'], [homebutton]), null);
  assert.deepEqual(m.presetColumns(['세대 번호', '메모 '], ['room', '']), { 세대번호: 'room' });
});
