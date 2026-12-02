import { supabase } from '@/lib/supabase';
import { presetColumns, type CellValue, type ImportKind, type ImportPreset } from '@/lib/importExcel';

/** 공식 가져오기 양식: 운영자가 공개한 열 제목 → 항목 짝짓기 (자료 내용은 없다) */
export async function fetchPublishedPresets(kind: ImportKind): Promise<ImportPreset[]> {
  const { data, error } = await supabase.rpc('import_presets_published', { p_kind: kind });
  if (error) return [];
  return (data ?? []) as ImportPreset[];
}

/** 내가 짝지은 양식을 공식 양식으로 등록해 달라고 요청한다. 열 제목과 짝짓기만 보낸다. */
export async function requestPreset(kind: ImportKind, name: string, source: string, headers: CellValue[], mapping: string[]) {
  const { error } = await supabase.rpc('request_import_preset', { p_name: name.trim(), p_source: source.trim(), p_kind: kind, p_columns: presetColumns(headers, mapping) });
  if (error) throw new Error(error.code === 'P0001' || error.code === '42501' ? error.message : '요청을 보내지 못했습니다.');
}

export interface AdminPreset extends ImportPreset {
  id: string;
  kind: ImportKind;
  status: 'published' | 'requested' | 'rejected';
  note: string;
  created_at: string;
  requested_by: string | null;
}

export async function fetchAdminPresets(): Promise<AdminPreset[]> {
  const { data, error } = await supabase.rpc('site_admin_import_presets');
  if (error) throw new Error('가져오기 양식 목록을 불러오지 못했습니다.');
  return (data ?? []) as AdminPreset[];
}

export async function saveAdminPreset(preset: Pick<AdminPreset, 'id' | 'name' | 'source' | 'status' | 'note'>) {
  const { error } = await supabase.rpc('site_admin_set_import_preset', { p_id: preset.id, p_name: preset.name, p_source: preset.source ?? '', p_status: preset.status, p_note: preset.note });
  if (error) throw new Error(error.code === 'P0001' ? error.message : '양식을 저장하지 못했습니다.');
}

export async function deleteAdminPreset(id: string) {
  const { error } = await supabase.rpc('site_admin_delete_import_preset', { p_id: id });
  if (error) throw new Error('양식을 지우지 못했습니다.');
}
