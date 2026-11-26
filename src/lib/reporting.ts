import { receivedAmount } from '@/lib/billing';
import { expenseCategoryLabels } from '@/lib/expenses';
import type { Building, Contract, Expense, Payment, Unit } from '@/lib/types';

export type ReportPayment = Pick<Payment, 'contract_id' | 'period_ym' | 'status' | 'amount_paid' | 'paid_at'>;

interface ReportRow {
  kind: '수납' | '지출';
  date: string;
  period: string;
  building: string;
  room: string;
  category: string;
  amount: number;
}

export function operatingReport(
  buildings: Building[], units: Unit[], contracts: Contract[], payments: ReportPayment[], expenses: Expense[], year: number, buildingId: string,
) {
  const contractById = new Map(contracts.map((item) => [item.id, item]));
  const unitById = new Map(units.map((item) => [item.id, item]));
  const buildingById = new Map(buildings.map((item) => [item.id, item.name]));
  const months = Array.from({ length: 12 }, (_, index) => ({
    month: `${year}-${String(index + 1).padStart(2, '0')}`, income: 0, expense: 0,
  }));
  const byMonth = new Map(months.map((item) => [item.month, item]));
  const rows: ReportRow[] = [];
  let undated = 0;

  for (const payment of payments) {
    const contract = contractById.get(payment.contract_id);
    const unit = unitById.get(contract?.unit_id ?? '');
    const amount = receivedAmount(payment);
    if (!unit || (buildingId && unit.building_id !== buildingId) || amount === 0) continue;
    const month = byMonth.get(payment.paid_at?.slice(0, 7) ?? payment.period_ym);
    if (!month) continue;
    if (payment.paid_at) month.income += amount;
    else undated += 1;
    rows.push({ kind: '수납', date: payment.paid_at ?? '', period: payment.period_ym, building: buildingById.get(unit.building_id) ?? '', room: unit.room_number, category: '월세·관리비', amount });
  }

  for (const expense of expenses) {
    if (buildingId && expense.building_id !== buildingId) continue;
    const month = byMonth.get(expense.expense_date.slice(0, 7));
    if (!month) continue;
    month.expense += expense.amount;
    rows.push({ kind: '지출', date: expense.expense_date, period: '', building: buildingById.get(expense.building_id) ?? '', room: '', category: expenseCategoryLabels[expense.category], amount: expense.amount });
  }

  rows.sort((a, b) => (a.date || a.period).localeCompare(b.date || b.period) || a.building.localeCompare(b.building, 'ko-KR'));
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
