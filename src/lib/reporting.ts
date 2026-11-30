import type { User } from '@supabase/supabase-js';
import { receivedAmount } from '@/lib/billing';
import { expenseCategoryLabels } from '@/lib/expenses';
import type { Building, Contract, Expense, Payment, Unit } from '@/lib/types';

export type ReportPayment = Pick<Payment, 'contract_id' | 'period_ym' | 'status' | 'amount_paid' | 'paid_at'> & { memo?: string };

export function reportIssuer(user?: User): string {
  const metadata = user?.user_metadata;
  const companyName = metadata?.account_type === 'personal' ? undefined : metadata?.company_name;
  const loginId = user?.email?.split('@')[0];
  return [companyName, metadata?.full_name, metadata?.display_name, metadata?.name, loginId]
    .find((name): name is string => typeof name === 'string' && name.trim().length > 0)?.trim() ?? '계정 정보 없음';
}

interface ReportRow {
  kind: '수납' | '지출';
  date: string;
  period: string;
  building: string;
  room: string;
  category: string;
  memo: string;
  amount: number;
}

function cashLedgerRows(
  buildings: Building[], units: Unit[], contracts: Contract[], payments: ReportPayment[], expenses: Expense[], buildingId: string,
) {
  const contractById = new Map(contracts.map((item) => [item.id, item]));
  const unitById = new Map(units.map((item) => [item.id, item]));
  const buildingById = new Map(buildings.map((item) => [item.id, item.name]));
  const rows: ReportRow[] = [];

  for (const payment of payments) {
    const contract = contractById.get(payment.contract_id);
    const unit = unitById.get(contract?.unit_id ?? '');
    const amount = receivedAmount(payment);
    if (!unit || (buildingId && unit.building_id !== buildingId) || amount === 0) continue;
    rows.push({ kind: '수납', date: payment.paid_at ?? '', period: payment.period_ym, building: buildingById.get(unit.building_id) ?? '', room: unit.room_number, category: '월세·관리비', memo: payment.memo ?? '', amount });
  }

  for (const expense of expenses) {
    if (buildingId && expense.building_id !== buildingId) continue;
    const unit = unitById.get(expense.unit_id ?? '');
    rows.push({ kind: '지출', date: expense.expense_date, period: '', building: buildingById.get(expense.building_id) ?? '', room: unit?.room_number ?? '', category: expenseCategoryLabels[expense.category], memo: expense.memo, amount: expense.amount });
  }

  return rows.sort((a, b) => (a.date || a.period).localeCompare(b.date || b.period) || a.building.localeCompare(b.building, 'ko-KR'));
}

export function dailyCashReport(
  buildings: Building[], units: Unit[], contracts: Contract[], payments: ReportPayment[], expenses: Expense[], day: string, buildingId: string,
) {
  const rows = cashLedgerRows(buildings, units, contracts, payments, expenses, buildingId).filter((row) => row.date === day);
  let income = 0;
  let expense = 0;
  for (const row of rows) {
    if (row.kind === '수납') income += row.amount;
    else expense += row.amount;
  }
  return { rows, income, expense, net: income - expense };
}

export function operatingReport(
  buildings: Building[], units: Unit[], contracts: Contract[], payments: ReportPayment[], expenses: Expense[], year: number, buildingId: string,
) {
  const months = Array.from({ length: 12 }, (_, index) => ({
    month: `${year}-${String(index + 1).padStart(2, '0')}`, income: 0, expense: 0,
  }));
  const byMonth = new Map(months.map((item) => [item.month, item]));
  const rows: ReportRow[] = [];
  let undated = 0;
  for (const row of cashLedgerRows(buildings, units, contracts, payments, expenses, buildingId)) {
    const month = byMonth.get(row.date ? row.date.slice(0, 7) : row.period);
    if (!month) continue;
    rows.push(row);
    if (row.kind === '지출') month.expense += row.amount;
    else if (row.date) month.income += row.amount;
    else undated += 1;
  }
  const income = months.reduce((sum, month) => sum + month.income, 0);
  const expense = months.reduce((sum, month) => sum + month.expense, 0);
  return { months, income, expense, net: income - expense, undated, rows };
}

function csvText(value: string): string {
  const formula = /^[=+@＝＋＠－-]/u.test(value.trimStart()) || value.charCodeAt(0) < 32;
  const safe = formula ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function taxLedgerCsv(rows: ReportRow[]): string {
  const header = ['구분', '실제 일자', '납부 대상 월', '건물', '호실', '항목', '금액(원)', '확인 사항'];
  const lines = rows.map((row) => [
    ...[row.kind, row.date, row.period, row.building, row.room, row.category].map(csvText),
    String(row.amount), csvText(row.date ? '' : '납부일 미입력'),
  ].join(','));
  return `\ufeff${[header.map(csvText).join(','), ...lines].join('\r\n')}\r\n`;
}
