import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
});
after(() => vite.close());

const { acquisitionCost, depositTotal, formatWonShort, latestValuation, portfolioTotals, summarizeBuilding, yearlyValues } = await vite.ssrLoadModule('/src/lib/assets.ts');

const today = '2026-12-03';
const villa = { id: 'b1', name: '빌라' };
const shop = { id: 'b2', name: '상가' };
const units = [{ id: 'u1', building_id: 'b1' }, { id: 'u2', building_id: 'b1' }, { id: 'u3', building_id: 'b2' }];
const lease = (id, unit, deposit, extra = {}) => ({ id, unit_id: unit, status: 'active', start_date: '2025-01-01', end_date: '2027-12-31', deposit, monthly_rent: 500_000, maintenance_fee: 0, ...extra });
const contracts = [
  lease('c1', 'u1', 100_000_000),
  lease('c2', 'u2', 50_000_000, { end_date: '2026-11-30' }), // 만료: 보증금 합계에서 뺀다
  lease('c3', 'u3', 30_000_000),
];
const records = {
  assets: [{ building_id: 'b1', acquired_on: '2019-05-20', purchase_price: 1_000_000_000, acquisition_tax: 40_000_000, brokerage_fee: 9_000_000, other_costs: 1_000_000, memo: '' }],
  valuations: [
    { id: 'v1', building_id: 'b1', kind: 'market', valued_on: '2022-06-01', amount: 1_200_000_000, memo: '' },
    { id: 'v2', building_id: 'b1', kind: 'market', valued_on: '2025-06-01', amount: 1_300_000_000, memo: '' },
    { id: 'v3', building_id: 'b1', kind: 'market', valued_on: '2027-01-01', amount: 9_000_000_000, memo: '' }, // 미래 날짜는 쓰지 않는다
    { id: 'v4', building_id: 'b1', kind: 'official', valued_on: '2026-01-01', amount: 800_000_000, memo: '' },
  ],
  loans: [{ id: 'l1', building_id: 'b1', lender: '은행', principal: 600_000_000, balance: 500_000_000, annual_rate: 4, started_on: null, matures_on: null, memo: '' }],
};
const flows = { income: new Map([['b1', 60_000_000], ['b2', 18_000_000]]), expense: new Map([['b1', 5_000_000]]), from: '2025-12-04' };

test('acquisition cost adds the price and the costs of buying', () => {
  assert.equal(acquisitionCost(records.assets[0]), 1_050_000_000);
  assert.equal(acquisitionCost(undefined), 0);
});

test('the latest valuation up to today is used, never a future one', () => {
  assert.equal(latestValuation(records.valuations, 'b1', 'market', today).amount, 1_300_000_000);
  assert.equal(latestValuation(records.valuations, 'b1', 'official', today).amount, 800_000_000);
  assert.equal(latestValuation(records.valuations, 'b2', 'market', today), null);
});

test('deposits count only leases that are current today', () => {
  assert.equal(depositTotal(contracts, units, 'b1', today), 100_000_000);
});

test('net assets, invested money, yield and gain follow the documented formulas', () => {
  const row = summarizeBuilding(villa, records, contracts, units, flows, today);
  assert.equal(row.value, 1_300_000_000);
  assert.equal(row.annualInterest, 20_000_000);
  assert.equal(row.netAssets, 1_300_000_000 - 500_000_000 - 100_000_000);
  assert.equal(row.invested, 1_050_000_000 - 500_000_000 - 100_000_000);
  assert.equal(row.netIncome, 60_000_000 - 5_000_000 - 20_000_000);
  assert.equal(row.yieldRate.toFixed(4), ((35_000_000 / 450_000_000) * 100).toFixed(4));
  assert.equal(row.gain, 250_000_000);
});

test('without a market value the building is valued at cost and has no gain', () => {
  const row = summarizeBuilding(villa, { ...records, valuations: [] }, contracts, units, flows, today);
  assert.equal(row.value, 1_050_000_000);
  assert.equal(row.valueIsCost, true);
  assert.equal(row.gain, null);
});

test('no yield when the loans and deposits cover the whole cost', () => {
  const heavy = { ...records, loans: [{ ...records.loans[0], principal: 1_000_000_000, balance: 1_000_000_000 }] };
  assert.equal(summarizeBuilding(villa, heavy, contracts, units, flows, today).yieldRate, null);
});

test('totals leave out buildings with no asset information', () => {
  const rows = [villa, shop].map((building) => summarizeBuilding(building, records, contracts, units, flows, today));
  const totals = portfolioTotals(rows);
  assert.equal(totals.withInfo, 1);
  assert.equal(totals.deposits, 100_000_000);
  assert.equal(totals.income, 60_000_000);
  assert.equal(totals.netAssets, 700_000_000);
});

test('yearly values start at acquisition and step up with each market value', () => {
  const years = yearlyValues([villa, shop], records, today);
  assert.deepEqual(years.map((row) => [row.year, row.value]), [
    [2019, 1_050_000_000], [2020, 1_050_000_000], [2021, 1_050_000_000], [2022, 1_200_000_000],
    [2023, 1_200_000_000], [2024, 1_200_000_000], [2025, 1_300_000_000], [2026, 1_300_000_000],
  ]);
});

test('short won amounts read in 억 and 만', () => {
  assert.equal(formatWonShort(1_266_000_000), '12.66억원');
  assert.equal(formatWonShort(-19_530_000), '−1,953만원');
  assert.equal(formatWonShort(9_000), '9,000원');
});
