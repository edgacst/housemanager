import { useEffect, useState } from 'react';
import { fetchMonthlyReceipts, type DatedReceipt } from '@/lib/renterQueries';

export function useMonthlyReceipts(month: string, today: string) {
  const [result, setResult] = useState<{ month: string; today: string; receipts: DatedReceipt[] | null }>();
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchMonthlyReceipts(month, today, controller.signal)
      .then((receipts) => {
        if (!controller.signal.aborted) setResult({ month, today, receipts });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ month, today, receipts: null });
      });
    return () => controller.abort();
  }, [month, today, refresh]);

  function reloadReceipts() {
    setResult(undefined);
    setRefresh((value) => value + 1);
  }

  const receipts = result?.month === month && result.today === today ? result.receipts : undefined;
  return { receipts, reloadReceipts };
}
