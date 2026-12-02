import { expectedMonthly } from '@/lib/billing';
import { contractTermsAt } from '@/lib/contracts';
import { supabase } from '@/lib/supabase';
import { fetchAll } from '@/lib/renterQueries';
import type { Building, Contract, Payment, Unit } from '@/lib/types';

/**
 * 주택 임대소득(종합소득세) 신고 참고 자료.
 * - 대상: 부가세 면세(주거용) 계약
 * - 수입: 약정 납부일(청구 월) 기준 월세·관리비. 입금 기준 금액도 함께 보여 준다.
 * - 간주임대료: 주택 3채 이상(소형주택 제외) 보유이고 보증금 합계가 3억 원을 넘을 때만
 *   (보증금 적수 − 3억 원 × 일수) × 60% × 정기예금이자율 ÷ 365(윤년 366)
 * - 분리과세 예상: 주택 임대 수입이 2천만 원 이하일 때 (수입 × (1 − 필요경비율) − 기본공제) × 14%
 *   필요경비율 50%·기본공제 200만 원, 등록 임대주택은 60%·400만 원 (기본공제는 임대 외 종합소득금액이 2천만 원 이하일 때)
 * 실제 신고 금액은 주택 수, 감면, 다른 소득에 따라 달라지므로 세무사와 확인하도록 안내한다.
 */
export const HOUSING_DEPOSIT_THRESHOLD = 300_000_000;
export const SEPARATE_TAX_LIMIT = 20_000_000;

const pad = (value: number) => String(value).padStart(2, '0');
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

export interface RentalIncomeInput {
  year: number;
  contracts: Contract[];
  units: Unit[];
  buildings: Building[];
  payments: Payment[];
  receipts: { contract_id: string; amount_paid: number; paid_at: string | null }[];
  buildingId: string;
}

export function rentalIncomeReport({ year, contracts, units, buildings, payments, receipts, buildingId }: RentalIncomeInput) {
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const daysInYear = lastDay(year, 2) === 29 ? 366 : 365;
  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  const buildingById = new Map(buildings.map((building) => [building.id, building]));
  const paymentKey = new Map(payments.map((payment) => [`${payment.contract_id}|${payment.period_ym}`, payment]));

  const rows = contracts.flatMap((contract) => {
    if (contract.vat_type === 'taxable') return [];
    const unit = unitById.get(contract.unit_id);
    const building = unit ? buildingById.get(unit.building_id) : undefined;
    if (!unit || !building || (buildingId && building.id !== buildingId)) return [];
    const contractEnd = contract.status === 'terminated' && contract.terminated_on && contract.terminated_on < contract.end_date ? contract.terminated_on : contract.end_date;
    if (contract.start_date > end || contractEnd < start) return [];
    let charged = 0;
    let fee = 0;
    let months = 0;
    let depositDays = 0;
    let days = 0;
    for (let month = 1; month <= 12; month += 1) {
      const ym = `${year}-${pad(month)}`;
      const monthStart = `${ym}-01`;
      const monthDays = lastDay(year, month);
      const monthEnd = `${ym}-${pad(monthDays)}`;
      if (contract.start_date > monthEnd || contractEnd < monthStart) continue;
      const payment = paymentKey.get(`${contract.id}|${ym}`) ?? null;
      const terms = contractTermsAt(contract, monthStart);
      const from = contract.start_date > monthStart ? contract.start_date : monthStart;
      const to = contractEnd < monthEnd ? contractEnd : monthEnd;
      const overlap = dayNumber(to) - dayNumber(from) + 1;
      const monthCharge = expectedMonthly(contract, payment, ym);
      charged += monthCharge;
      fee += Math.min(monthCharge, Math.round((terms.maintenance_fee * overlap) / monthDays));
      months += 1;
      days += overlap;
      depositDays += terms.deposit * overlap;
    }
    const received = receipts.filter((receipt) => receipt.contract_id === contract.id && receipt.paid_at && receipt.paid_at >= start && receipt.paid_at <= end)
      .reduce((sum, receipt) => sum + Math.max(0, receipt.amount_paid), 0);
    const deposit = contractTermsAt(contract, start > contract.start_date ? start : contract.start_date).deposit;
    return [{ contract, building, unit, months, days, rent: Math.max(charged - fee, 0), fee, charged, received, deposit, depositDays }];
  }).sort((a, b) => a.building.name.localeCompare(b.building.name, 'ko') || a.unit.room_number.localeCompare(b.unit.room_number, 'ko', { numeric: true }));

  const sum = (key: 'rent' | 'fee' | 'charged' | 'received' | 'depositDays') => rows.reduce((total, row) => total + row[key], 0);
  return {
    year, daysInYear, rows,
    totals: { rent: sum('rent'), fee: sum('fee'), charged: sum('charged'), received: sum('received'), depositDays: sum('depositDays'),
      deposit: rows.filter((row) => row.contract.status === 'active').reduce((total, row) => total + row.deposit, 0) },
  };
}
export type RentalIncomeReport = ReturnType<typeof rentalIncomeReport>;

/** 주택 간주임대료: 보증금 적수가 3억 원 × 일수를 넘는 부분만, 주택 3채 이상(소형주택 제외)일 때 */
export function housingDeemedRent(depositDays: number, daysInYear: number, rate: number, threeOrMoreHouses: boolean) {
  if (!threeOrMoreHouses) return 0;
  const excess = depositDays - HOUSING_DEPOSIT_THRESHOLD * daysInYear;
  if (excess <= 0) return 0;
  return Math.floor((excess * 0.6 * rate) / 100 / daysInYear);
}

export interface HousingTaxOptions { includeFee: boolean; registered: boolean }

/** 분리과세 예상 세액 (주택 임대 수입 2천만 원 이하). 넘으면 종합과세 대상으로 알린다. */
export function estimateHousingTax(income: number, { registered }: Pick<HousingTaxOptions, 'registered'>) {
  if (income > SEPARATE_TAX_LIMIT) return { kind: 'comprehensive' as const, income };
  const expenseRate = registered ? 0.6 : 0.5;
  const deduction = registered ? 4_000_000 : 2_000_000;
  const base = Math.max(0, Math.floor(income * (1 - expenseRate)) - deduction);
  const tax = Math.floor(base * 0.14);
  return { kind: 'separate' as const, income, expenseRate, deduction, base, tax, localTax: Math.floor(tax / 10) };
}

/** 한 해의 청구 기록과 입금 기록을 불러온다. */
export async function fetchYearData(year: number, signal: AbortSignal) {
  const [payments, receipts] = await Promise.all([
    fetchAll<Payment>((from, to) => supabase.from('payments').select('*')
      .gte('period_ym', `${year}-01`).lte('period_ym', `${year}-12`).order('id').range(from, to).abortSignal(signal)),
    fetchAll<{ contract_id: string; amount_paid: number; paid_at: string | null }>((from, to) => supabase.from('payment_cash_receipts')
      .select('contract_id,amount_paid,paid_at').gte('paid_at', `${year}-01-01`).lte('paid_at', `${year}-12-31`)
      .order('id').range(from, to).abortSignal(signal)),
  ]);
  return { payments, receipts };
}
