import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { fetchAll, fetchMonthlyPayments } from '@/lib/renterQueries';
import type { Building, Contract, Payment, Unit } from '@/lib/types';

export interface RenterData {
  buildings: Building[];
  units: Unit[];
  contracts: Contract[];
  payments: Payment[];
}

const EMPTY: RenterData = { buildings: [], units: [], contracts: [], payments: [] };

export function useRenterData(ym: string) {
  const { session } = useAuth();
  const [data, setData] = useState<RenterData>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadedMonth, setLoadedMonth] = useState<string | null>(null);
  const request = useRef(0);
  const userId = session?.user.id;

  const reload = useCallback(async (showLoading = true) => {
    if (!userId) return;
    const requestId = ++request.current;
    if (showLoading) setLoading(true);
    setError(null);
    try {
      const [buildings, units, contracts, payments] = await Promise.all([
        fetchAll<Building>((from, to) => supabase.from('buildings').select('*')
          .order('created_at').order('id').range(from, to)),
        fetchAll<Unit>((from, to) => supabase.from('units').select('*')
          .order('room_number').order('id').range(from, to)),
        fetchAll<Contract>((from, to) => supabase.from('contracts').select('*')
          .order('end_date').order('id').range(from, to)),
        fetchMonthlyPayments(ym),
      ]);
      if (request.current === requestId) setData({ buildings, units, contracts, payments });
    } catch (err) {
      if (request.current === requestId) {
        setError(err instanceof Error ? err.message : '데이터 조회에 실패했습니다.');
      }
    } finally {
      if (request.current === requestId) {
        setLoadedMonth(ym);
        setLoading(false);
      }
    }
  }, [userId, ym]);

  useEffect(() => {
    if (!userId) {
      setData(EMPTY);
      setLoading(false);
      return;
    }
    void reload();
    return () => { request.current += 1; };
  }, [userId, reload]);

  return { ...data, loading: loading || (Boolean(userId) && loadedMonth !== ym), error, reload };
}
