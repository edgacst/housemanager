import { useEffect, useState } from 'react';
import { fetchMonthlyExpenses } from '@/lib/renterQueries';
import type { Expense } from '@/lib/types';

export function useMonthlyExpenses(month: string) {
  const [result, setResult] = useState<{ month: string; expenses: Expense[] | null }>();
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchMonthlyExpenses(month, controller.signal)
      .then((expenses) => {
        if (!controller.signal.aborted) setResult({ month, expenses });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ month, expenses: null });
      });
    return () => controller.abort();
  }, [month, refresh]);

  function reloadExpenses() {
    setResult(undefined);
    setRefresh((value) => value + 1);
  }

  return { expenses: result?.month === month ? result.expenses : undefined, reloadExpenses };
}
