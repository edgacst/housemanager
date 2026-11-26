import type { Expense, ExpenseCategory } from '@/lib/types';

export const expenseCategoryLabels: Record<ExpenseCategory, string> = {
  repair: '수리비',
  maintenance: '유지관리비',
  tax: '세금',
  other: '기타',
};

export function parseExpenseAmount(input: string): number | null {
  const amount = input.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(amount)) return null;
  const value = Number(amount.replace(/,/g, ''));
  return value > 0 && value <= 999_999_999_999 ? value : null;
}

export function expenseSummary(expenses: Expense[], buildingId: string) {
  const rows = buildingId ? expenses.filter((expense) => expense.building_id === buildingId) : expenses;
  return { rows, total: rows.reduce((sum, expense) => sum + expense.amount, 0) };
}
