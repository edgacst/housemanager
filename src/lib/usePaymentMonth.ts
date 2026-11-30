import { useEffect, useState } from 'react';
import { fetchMonthlyPayments } from '@/lib/renterQueries';
import type { Payment } from '@/lib/types';

export function usePaymentMonth(currentMonth: string, currentPayments: Payment[]) {
  const [selectedMonth, setSelectedMonth] = useState('');
  const [history, setHistory] = useState<{ month: string; payments: Payment[] | null }>();
  const [refresh, setRefresh] = useState(0);
  const month = selectedMonth || currentMonth;
  const isCurrentMonth = month === currentMonth;

  useEffect(() => {
    if (isCurrentMonth) return;
    const controller = new AbortController();
    fetchMonthlyPayments(month, controller.signal)
      .then((payments) => {
        if (!controller.signal.aborted) setHistory({ month, payments });
      })
      .catch(() => {
        if (!controller.signal.aborted) setHistory({ month, payments: null });
      });
    return () => controller.abort();
  }, [isCurrentMonth, month, refresh]);

  function changeMonth(value: string) {
    if (value && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || value > currentMonth)) return;
    const nextMonth = value === currentMonth ? '' : value;
    if (nextMonth === selectedMonth) return;
    setHistory(undefined);
    setSelectedMonth(nextMonth);
  }

  function reloadHistory() {
    setHistory(undefined);
    setRefresh((value) => value + 1);
  }

  const payments = isCurrentMonth ? currentPayments : history?.month === month ? history.payments : undefined;
  return { month, isCurrentMonth, payments, changeMonth, reloadHistory };
}
