import { expectedMonthly } from '@/lib/billing';
import { contractTermsAt } from '@/lib/contracts';
import { supabase } from '@/lib/supabase';
import { fetchAll } from '@/lib/renterQueries';
import type { Building, Contract, Payment, Unit } from '@/lib/types';

/** 신고 기간: 분기(1~4) 또는 반기(1기 1~6월, 2기 7~12월) */
export const VAT_PERIODS = {
  q1: { label: '1분기 (1~3월)', from: 1, to: 3 },
  q2: { label: '2분기 (4~6월)', from: 4, to: 6 },
  q3: { label: '3분기 (7~9월)', from: 7, to: 9 },
  q4: { label: '4분기 (10~12월)', from: 10, to: 12 },
  h1: { label: '1기 (1~6월)', from: 1, to: 6 },
  h2: { label: '2기 (7~12월)', from: 7, to: 12 },
} as const;
export type VatPeriod = keyof typeof VAT_PERIODS;

/** 간주임대료 계산에 쓰는 정기예금이자율 기본값(%). 2025년 귀속분부터 3.1%(국세청). 매년 바뀔 수 있어 화면에서 고칠 수 있다. */
export const DEFAULT_DEEMED_RENT_RATE = 3.1;

const pad = (value: number) => String(value).padStart(2, '0');
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

export function periodRange(year: number, period: VatPeriod) {
  const { from, to } = VAT_PERIODS[period];
  const months = Array.from({ length: to - from + 1 }, (_, index) => `${year}-${pad(from + index)}`);
  return { months, start: `${year}-${pad(from)}-01`, end: `${year}-${pad(to)}-${pad(lastDay(year, to))}` };
}

/** 부가세가 포함된 금액을 공급가액과 세액으로 나눈다(공급가액 = 금액 ÷ 1.1, 원 단위 반올림). */
export function splitVat(total: number) {
  const supply = Math.round(total / 1.1);
  return { supply, vat: total - supply };
}

export interface VatReportInput {
  year: number;
  period: VatPeriod;
  contracts: Contract[];
  units: Unit[];
  buildings: Building[];
  payments: Payment[];
  receipts: { contract_id: string; amount_paid: number; paid_at: string | null }[];
  buildingId: string;
  rate: number;
}

export function vatReport({ year, period, contracts, units, buildings, payments, receipts, buildingId, rate }: VatReportInput) {
  const range = periodRange(year, period);
  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  const buildingById = new Map(buildings.map((building) => [building.id, building]));
  const paymentKey = new Map(payments.map((payment) => [`${payment.contract_id}|${payment.period_ym}`, payment]));
  const daysInYear = lastDay(year, 2) === 29 ? 366 : 365;

  const rows = contracts.flatMap((contract) => {
    const unit = unitById.get(contract.unit_id);
    const building = unit ? buildingById.get(unit.building_id) : undefined;
    if (!unit || !building || (buildingId && building.id !== buildingId)) return [];
    const end = contract.status === 'terminated' && contract.terminated_on && contract.terminated_on < contract.end_date ? contract.terminated_on : contract.end_date;
    if (contract.start_date > range.end || end < range.start) return [];
    let charged = 0;
    let depositDays = 0;
    let days = 0;
    for (const month of range.months) {
      const monthStart = `${month}-01`;
      const monthEnd = `${month}-${pad(lastDay(Number(month.slice(0, 4)), Number(month.slice(5, 7))))}`;
      if (contract.start_date > monthEnd || end < monthStart) continue;
      const payment = paymentKey.get(`${contract.id}|${month}`) ?? null;
      charged += expectedMonthly(contract, payment, month);
      const from = contract.start_date > monthStart ? contract.start_date : monthStart;
      const to = end < monthEnd ? end : monthEnd;
      const overlap = dayNumber(to) - dayNumber(from) + 1;
      days += overlap;
      depositDays += contractTermsAt(contract, monthStart).deposit * overlap;
    }
    const received = receipts.filter((receipt) => receipt.contract_id === contract.id && receipt.paid_at && receipt.paid_at >= range.start && receipt.paid_at <= range.end)
      .reduce((sum, receipt) => sum + Math.max(0, receipt.amount_paid), 0);
    const taxable = contract.vat_type === 'taxable';
    const { supply, vat } = taxable ? splitVat(charged) : { supply: charged, vat: 0 };
    const deemedRent = taxable ? Math.floor((depositDays * rate) / 100 / daysInYear) : 0;
    return [{
      contract, building, unit, taxable, charged, supply, vat, received, days,
      deposit: contractTermsAt(contract, range.start > contract.start_date ? range.start : contract.start_date).deposit,
      deemedRent, deemedVat: Math.floor(deemedRent / 10),
    }];
  }).sort((a, b) => a.building.name.localeCompare(b.building.name, 'ko') || a.unit.room_number.localeCompare(b.unit.room_number, 'ko', { numeric: true }));

  const taxableRows = rows.filter((row) => row.taxable);
  const exemptRows = rows.filter((row) => !row.taxable);
  const sum = (list: typeof rows, key: 'charged' | 'supply' | 'vat' | 'received' | 'deemedRent' | 'deemedVat') => list.reduce((total, row) => total + row[key], 0);
  return {
    range, taxableRows, exemptRows,
    taxable: {
      charged: sum(taxableRows, 'charged'), supply: sum(taxableRows, 'supply'), vat: sum(taxableRows, 'vat'), received: sum(taxableRows, 'received'),
      deemedRent: sum(taxableRows, 'deemedRent'), deemedVat: sum(taxableRows, 'deemedVat'),
    },
    exempt: { charged: sum(exemptRows, 'charged'), received: sum(exemptRows, 'received') },
  };
}
export type VatReport = ReturnType<typeof vatReport>;

/** 신고 기간의 청구 기록(청구서 금액)과 입금 기록을 불러온다. */
export async function fetchVatPeriodData(year: number, period: VatPeriod, signal: AbortSignal) {
  const range = periodRange(year, period);
  const [payments, receipts] = await Promise.all([
    fetchAll<Payment>((from, to) => supabase.from('payments').select('*')
      .gte('period_ym', range.months[0]).lte('period_ym', range.months[range.months.length - 1])
      .order('id').range(from, to).abortSignal(signal)),
    fetchAll<{ contract_id: string; amount_paid: number; paid_at: string | null }>((from, to) => supabase.from('payment_cash_receipts')
      .select('contract_id,amount_paid,paid_at').gte('paid_at', range.start).lte('paid_at', range.end)
      .order('id').range(from, to).abortSignal(signal)),
  ]);
  return { payments, receipts };
}
