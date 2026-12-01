import { compressImage } from '@/lib/imageCompress';
import { supabase } from '@/lib/supabase';

/** 휴대폰 검침 (엔터프라이즈): 호실별 검침값과 계량기 사진 */
export interface MeterItem { id: string; label: string; unit: string }
export interface MeterReading {
  current: number | null;
  read_at: string | null;
  has_photo: boolean;
  previous: number | null;
  previous_month: string | null;
}
export interface MeterUnit {
  id: string;
  room_number: string;
  floor: number | null;
  tenant_name: string | null;
  readings: Record<string, MeterReading>;
}
export interface MeterSheet { items: MeterItem[]; units: MeterUnit[] }

function failure(error: { code?: string; message: string }, fallback: string) {
  return new Error(error.code === 'P0001' || error.code === '42501' ? error.message : fallback);
}

export async function fetchMeterSheet(buildingId: string, month: string): Promise<MeterSheet> {
  const { data, error } = await supabase.rpc('meter_sheet', { p_building: buildingId, p_month: month });
  if (error || !data) throw error ? failure(error, '검침표를 불러오지 못했습니다.') : new Error('검침표를 불러오지 못했습니다.');
  return data as MeterSheet;
}

/** 검침값을 "1,234.5" 같은 입력에서 숫자로 바꾼다. 비었거나 형식이 틀리면 null */
export function parseMeterValue(text: string) {
  const clean = text.replace(/,/g, '').trim();
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(clean)) return null;
  return Number(clean);
}

function base64Of(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('사진을 읽지 못했습니다.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(file);
  });
}

/** 검침값 저장. 사진을 주면 자동으로 줄여서 함께 저장한다. */
export async function saveMeterReading(input: { unitId: string; itemId: string; month: string; reading: number; photo?: File }) {
  let photo: { base64: string; type: string } | null = null;
  if (input.photo) {
    const small = await compressImage(input.photo, 'photo');
    const type = small.type === 'image/png' ? 'image/png' : 'image/jpeg';
    photo = { base64: await base64Of(small), type };
  }
  const { data, error } = await supabase.rpc('save_meter_reading', {
    p_unit: input.unitId, p_item: input.itemId, p_month: input.month, p_reading: input.reading,
    p_photo_base64: photo?.base64 ?? null, p_photo_type: photo?.type ?? null,
  });
  if (error || !data) throw error ? failure(error, '검침값을 저장하지 못했습니다. 다시 시도해 주세요.') : new Error('검침값을 저장하지 못했습니다.');
  return data as Pick<MeterReading, 'current' | 'read_at' | 'has_photo'>;
}

export async function deleteMeterReading(unitId: string, itemId: string, month: string) {
  const { error } = await supabase.rpc('delete_meter_reading', { p_unit: unitId, p_item: itemId, p_month: month });
  if (error) throw failure(error, '검침값을 지우지 못했습니다.');
}

/** 계량기 사진을 화면에서 열 수 있는 주소로. 다 쓰면 URL.revokeObjectURL */
export async function meterPhotoUrl(unitId: string, itemId: string, month: string) {
  const { data, error } = await supabase.rpc('meter_reading_photo', { p_unit: unitId, p_item: itemId, p_month: month });
  if (error || !data) throw error ? failure(error, '사진을 열지 못했습니다.') : new Error('사진을 열지 못했습니다.');
  const { type, base64 } = data as { type: string; base64: string };
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type }));
}

/** 고지서 일괄 발행에 넣을 호실별 검침값: unitId → itemId → {previous, current} */
export function readingsForNotices(sheet: MeterSheet) {
  return new Map(sheet.units.map((unit) => [unit.id, Object.fromEntries(Object.entries(unit.readings)
    .map(([itemId, reading]) => [itemId, { previous: reading.previous, current: reading.current }]))]));
}
export type NoticeMeterReadings = ReturnType<typeof readingsForNotices>;
