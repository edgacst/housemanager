import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { RepairRequest } from '@/lib/tenantPortal';

export type RepairHistoryStatus = 'all' | 'open' | RepairRequest['status'];
type RepairHistoryItem = RepairRequest & { building_name: string; room_number: string };

interface RepairHistory {
  counts: Record<RepairRequest['status'], number>;
  items: RepairHistoryItem[];
  total: number;
  page: number;
  pages: number;
}

export function useRepairHistory(buildingId = '', status: RepairHistoryStatus | 'summary' = 'summary', page = 1) {
  const [result, setResult] = useState<{ key: string; revision: number; history: RepairHistory | null }>();
  const [revision, setRevision] = useState(0);
  const key = `${buildingId}:${status}:${page}`;
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const history = result?.key === key ? result.history : undefined;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const { data, error } = await supabase.rpc('owner_repair_overview', {
        p_building_id: buildingId || null, p_status: status, p_page: page,
      }).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      setResult({ key, revision, history: error ? null : data as RepairHistory | null });
    }
    void load();
    return () => controller.abort();
  }, [buildingId, status, page, key, revision]);

  useEffect(() => {
    const onPush = (event: MessageEvent) => {
      if (event.data?.type === 'housemanager-device-push') refresh();
    };
    window.addEventListener('focus', refresh);
    navigator.serviceWorker?.addEventListener('message', onPush);
    return () => {
      window.removeEventListener('focus', refresh);
      navigator.serviceWorker?.removeEventListener('message', onPush);
    };
  }, [refresh]);

  return { history, loading: result?.key !== key || result.revision !== revision, refresh };
}
