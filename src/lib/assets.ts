import { supabase } from '@/lib/supabase';
import { contractPhase, contractTermsAt } from '@/lib/contracts';
import type { Building, Contract, Unit } from '@/lib/types';

/** 건물 취득 정보 (대표만 볼 수 있음) */
export interface BuildingAsset {
  building_id: string;
  acquired_on: string | null;
  purchase_price: number;
  acquisition_tax: number;
  brokerage_fee: number;
  other_costs: number;
  memo: string;
}

export type ValuationKind = 'market' | 'official';

export interface BuildingValuation {
  id: string;
  building_id: string;
  kind: ValuationKind;
  valued_on: string;
  amount: number;
  memo: string;
}

export interface BuildingLoan {
  id: string;
  building_id: string;
  lender: string;
  principal: number;
  balance: number;
  annual_rate: number;
  started_on: string | null;
  matures_on: string | null;
  memo: string;
}

export const valuationLabels: Record<ValuationKind, string> = { market: '시세', official: '공시가격' };

export interface AssetRecords {
  assets: BuildingAsset[];
  valuations: BuildingValuation[];
  loans: BuildingLoan[];
}

const toNumber = (value: unknown) => Number(value ?? 0);

export async function fetchAssetRecords(buildingId?: string): Promise<AssetRecords> {
  // 건물 하나만 볼 때는 그 건물만, 아니면 대표의 모든 건물 (권한은 DB가 대표로 제한)
  const ids = buildingId ? [buildingId] : null;
  let assetQuery = supabase.from('building_assets').select('building_id, acquired_on, purchase_price, acquisition_tax, brokerage_fee, other_costs, memo');
  let valuationQuery = supabase.from('building_valuations').select('id, building_id, kind, valued_on, amount, memo');
  let loanQuery = supabase.from('building_loans').select('id, building_id, lender, principal, balance, annual_rate, started_on, matures_on, memo');
  if (ids) {
    assetQuery = assetQuery.in('building_id', ids);
    valuationQuery = valuationQuery.in('building_id', ids);
    loanQuery = loanQuery.in('building_id', ids);
  }
  const [assets, valuations, loans] = await Promise.all([
    assetQuery,
    valuationQuery.order('valued_on', { ascending: false }),
    loanQuery.order('created_at'),
  ]);
  const error = assets.error ?? valuations.error ?? loans.error;
  if (error) throw error;
  return {
    assets: (assets.data ?? []).map((row) => ({ ...row, purchase_price: toNumber(row.purchase_price), acquisition_tax: toNumber(row.acquisition_tax),
      brokerage_fee: toNumber(row.brokerage_fee), other_costs: toNumber(row.other_costs) })) as BuildingAsset[],
    valuations: (valuations.data ?? []).map((row) => ({ ...row, amount: toNumber(row.amount) })) as BuildingValuation[],
    loans: (loans.data ?? []).map((row) => ({ ...row, principal: toNumber(row.principal), balance: toNumber(row.balance),
      annual_rate: toNumber(row.annual_rate) })) as BuildingLoan[],
  };
}

/** 최근 12개월 실제 입금과 지출 (건물별). 수익률 계산에 쓴다. */
export interface YearFlows { income: Map<string, number>; expense: Map<string, number>; from: string }

export async function fetchYearFlows(units: Unit[], contracts: Contract[], today: string): Promise<YearFlows> {
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCFullYear(start.getUTCFullYear() - 1);
  start.setUTCDate(start.getUTCDate() + 1);
  const from = start.toISOString().slice(0, 10);
  const [receipts, expenses] = await Promise.all([
    supabase.from('payment_receipts').select('amount_paid, paid_at, payments!inner(contract_id)').gte('paid_at', from).lte('paid_at', today),
    supabase.from('expenses').select('building_id, amount').gte('expense_date', from).lte('expense_date', today),
  ]);
  const error = receipts.error ?? expenses.error;
  if (error) throw error;
  const buildingByUnit = new Map(units.map((unit) => [unit.id, unit.building_id]));
  const buildingByContract = new Map(contracts.map((contract) => [contract.id, buildingByUnit.get(contract.unit_id)]));
  const income = new Map<string, number>();
  for (const row of receipts.data ?? []) {
    const payment = (Array.isArray(row.payments) ? row.payments[0] : row.payments) as { contract_id: string } | null;
    const building = payment ? buildingByContract.get(payment.contract_id) : undefined;
    if (building) income.set(building, (income.get(building) ?? 0) + toNumber(row.amount_paid));
  }
  const expense = new Map<string, number>();
  for (const row of expenses.data ?? []) expense.set(row.building_id, (expense.get(row.building_id) ?? 0) + toNumber(row.amount));
  return { income, expense, from };
}

export function acquisitionCost(asset: BuildingAsset | undefined) {
  return asset ? asset.purchase_price + asset.acquisition_tax + asset.brokerage_fee + asset.other_costs : 0;
}

/** 기준일까지의 가장 최근 평가액 */
export function latestValuation(valuations: BuildingValuation[], buildingId: string, kind: ValuationKind, day: string) {
  return valuations.filter((v) => v.building_id === buildingId && v.kind === kind && v.valued_on <= day)
    .sort((a, b) => b.valued_on.localeCompare(a.valued_on))[0] ?? null;
}

/** 지금 입주 중인 계약의 보증금 합계 (세입자에게 돌려줘야 할 돈) */
export function depositTotal(contracts: Contract[], units: Unit[], buildingId: string, today: string) {
  const unitIds = new Set(units.filter((unit) => unit.building_id === buildingId).map((unit) => unit.id));
  return contracts.filter((contract) => unitIds.has(contract.unit_id) && contractPhase(contract, today) === 'current')
    .reduce((sum, contract) => sum + Number(contractTermsAt(contract, today).deposit ?? 0), 0);
}

export interface BuildingAssetSummary {
  building: Building;
  acquiredOn: string | null;
  cost: number;
  market: BuildingValuation | null;
  official: BuildingValuation | null;
  /** 평가 기준: 시세가 없으면 취득원가로 본다 */
  value: number;
  valueIsCost: boolean;
  loanBalance: number;
  annualInterest: number;
  deposits: number;
  netAssets: number;
  invested: number;
  income: number;
  expense: number;
  netIncome: number;
  /** 실투자금 대비 연 수익률(%). 실투자금이 0 이하이면 계산하지 않는다 */
  yieldRate: number | null;
  gain: number | null;
  hasAssetInfo: boolean;
}

export function summarizeBuilding(building: Building, records: AssetRecords, contracts: Contract[], units: Unit[], flows: YearFlows | null, today: string): BuildingAssetSummary {
  const asset = records.assets.find((row) => row.building_id === building.id);
  const cost = acquisitionCost(asset);
  const market = latestValuation(records.valuations, building.id, 'market', today);
  const official = latestValuation(records.valuations, building.id, 'official', today);
  const loans = records.loans.filter((loan) => loan.building_id === building.id);
  const loanBalance = loans.reduce((sum, loan) => sum + loan.balance, 0);
  const annualInterest = Math.round(loans.reduce((sum, loan) => sum + loan.balance * loan.annual_rate / 100, 0));
  const deposits = depositTotal(contracts, units, building.id, today);
  const value = market?.amount ?? cost;
  const income = flows?.income.get(building.id) ?? 0;
  const expense = flows?.expense.get(building.id) ?? 0;
  const netIncome = income - expense - annualInterest;
  const invested = cost - loanBalance - deposits;
  return {
    building, acquiredOn: asset?.acquired_on ?? null, cost, market, official, value, valueIsCost: !market,
    loanBalance, annualInterest, deposits, netAssets: value - loanBalance - deposits, invested,
    income, expense, netIncome,
    yieldRate: cost > 0 && invested > 0 ? (netIncome / invested) * 100 : null,
    gain: market && cost > 0 ? market.amount - cost : null,
    hasAssetInfo: Boolean(asset || market || loans.length),
  };
}

export interface PortfolioTotals {
  value: number; cost: number; loanBalance: number; deposits: number; netAssets: number;
  annualInterest: number; income: number; expense: number; netIncome: number; invested: number;
  yieldRate: number | null; gain: number | null; withInfo: number;
}

/** 자산 정보를 넣은 건물만 합친다 (넣지 않은 건물의 보증금·수입이 섞이면 순자산·수익률이 틀어진다). */
export function portfolioTotals(allRows: BuildingAssetSummary[]): PortfolioTotals {
  const rows = allRows.filter((row) => row.hasAssetInfo);
  const sum = (pick: (row: BuildingAssetSummary) => number) => rows.reduce((total, row) => total + pick(row), 0);
  const withCost = rows.filter((row) => row.cost > 0);
  const invested = sum((row) => row.invested);
  const netIncome = sum((row) => row.netIncome);
  const gains = rows.filter((row) => row.gain !== null);
  return {
    value: sum((row) => row.value), cost: sum((row) => row.cost), loanBalance: sum((row) => row.loanBalance),
    deposits: sum((row) => row.deposits), netAssets: sum((row) => row.netAssets), annualInterest: sum((row) => row.annualInterest),
    income: sum((row) => row.income), expense: sum((row) => row.expense), netIncome, invested,
    yieldRate: withCost.length && invested > 0 ? (netIncome / invested) * 100 : null,
    gain: gains.length ? gains.reduce((total, row) => total + (row.gain ?? 0), 0) : null,
    withInfo: rows.length,
  };
}

/** 연도별 자산 가치 합계: 그해 말까지의 마지막 시세(없으면 취득원가, 취득 전이면 0) */
export function yearlyValues(buildings: Building[], records: AssetRecords, today: string) {
  const years = new Set<number>();
  const currentYear = Number(today.slice(0, 4));
  for (const asset of records.assets) if (asset.acquired_on) years.add(Number(asset.acquired_on.slice(0, 4)));
  for (const valuation of records.valuations) if (valuation.kind === 'market') years.add(Number(valuation.valued_on.slice(0, 4)));
  if (!years.size) return [];
  const first = Math.max(Math.min(...years), currentYear - 14);
  const result: { year: number; value: number; cost: number }[] = [];
  for (let year = first; year <= currentYear; year += 1) {
    const day = year === currentYear ? today : `${year}-12-31`;
    let value = 0;
    let cost = 0;
    for (const building of buildings) {
      const asset = records.assets.find((row) => row.building_id === building.id);
      const owned = !asset?.acquired_on || asset.acquired_on <= day;
      const market = latestValuation(records.valuations, building.id, 'market', day);
      if (!owned && !market) continue;
      const buildingCost = owned ? acquisitionCost(asset) : 0;
      cost += buildingCost;
      value += market?.amount ?? buildingCost;
    }
    result.push({ year, value, cost });
  }
  return result.filter((row) => row.value > 0 || row.cost > 0);
}

export function formatRate(rate: number | null) {
  return rate === null ? '—' : `${rate.toFixed(1)}%`;
}

/** 억·만 단위로 짧게 (음수 지원) */
export function formatWonShort(amount: number) {
  const sign = amount < 0 ? '−' : '';
  const value = Math.abs(amount);
  if (value >= 100_000_000) return `${sign}${Number((value / 100_000_000).toFixed(2)).toLocaleString('ko-KR')}억원`;
  if (value >= 10_000) return `${sign}${Math.round(value / 10_000).toLocaleString('ko-KR')}만원`;
  return `${sign}${value.toLocaleString('ko-KR')}원`;
}
