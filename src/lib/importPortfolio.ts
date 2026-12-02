import { supabase } from '@/lib/supabase';

export interface ImportResult { batch_id: string; rows: number; buildings: number; units: number; contracts: number; reused_buildings: number; reused_units: number }
export interface ImportBatch {
  kind?: 'portfolio' | 'payments';
  id: string;
  label: string;
  summary: Partial<ImportResult> & { receipts?: number; total?: number };
  created_at: string;
  undone_at: string | null;
  can_undo: boolean;
}

/**
 * 검사한 줄을 한 번에 가져온다. 서버가 "3번째 줄: …"처럼 보낸 줄 번호는 엑셀의 실제 줄 번호로 바꿔 보여 준다.
 * lines[i] = 보낸 i번째 줄의 엑셀 줄 번호
 */
export async function importPortfolio(rows: Record<string, unknown>[], label: string, lines: number[]): Promise<ImportResult> {
  const { data, error } = await supabase.rpc('owner_import_portfolio', { p_rows: rows, p_label: label });
  if (error) {
    if (error.code !== 'P0001' && error.code !== '42501') throw new Error('가져오지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    throw new Error(error.message.replace(/^(\d+)번째 줄/, (_, index: string) => `엑셀 ${lines[Number(index) - 1] ?? index}번째 줄`));
  }
  return data as ImportResult;
}

export async function fetchImportBatches(): Promise<ImportBatch[]> {
  const { data, error } = await supabase.rpc('owner_import_batches');
  if (error) throw new Error('가져오기 기록을 불러오지 못했습니다.');
  return (data ?? []) as ImportBatch[];
}

export async function undoImport(batchId: string): Promise<{ contracts: number; units: number; buildings: number }> {
  const { data, error } = await supabase.rpc('owner_undo_import', { p_batch: batchId });
  if (error) throw new Error(error.code === 'P0001' || error.code === '42501' ? error.message : '되돌리지 못했습니다.');
  return data as { contracts: number; units: number; buildings: number };
}

export interface PaymentImportCheck { dry_run: true; rows: number; ok: number; total: number; errors: { index: number; message: string }[] }
export interface PaymentImportResult { batch_id: string; rows: number; receipts: number; total: number }

/** 입금 줄 가져오기. dryRun이면 실제로 넣어 본 뒤 모두 되돌리고 줄마다 오류만 알려 준다. */
export async function importPayments(rows: { contract_id: string; month: string; amount: number; paid_at: string; memo: string }[], label: string, dryRun: boolean, lines: number[]) {
  const { data, error } = await supabase.rpc('owner_import_payments', { p_rows: rows, p_label: label, p_dry_run: dryRun });
  if (error) {
    if (error.code !== 'P0001' && error.code !== '42501') throw new Error('수납 내역을 가져오지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    throw new Error(error.message.replace(/^(\d+)번째 줄/, (_, index: string) => `엑셀 ${lines[Number(index) - 1] ?? index}번째 줄`));
  }
  return data as PaymentImportCheck | PaymentImportResult;
}
