import { compressImage, isCompressibleImage, RAW_PHOTO_MAX_BYTES } from '@/lib/imageCompress';
import { supabase } from '@/lib/supabase';

/** 수리 사진·지출 증빙 파일의 목록 정보 */
export interface AttachmentMeta {
  id: string;
  file_name: string;
  content_type: string;
  byte_size: number;
  created_at: string;
}

const types: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };

export const REPAIR_PHOTO_LIMIT = { count: 3, bytes: 5 * 1024 * 1024, accept: '.jpg,.jpeg,.png', label: 'JPG·PNG 사진 3장까지 (자동으로 줄여서 저장)' };
export const EXPENSE_FILE_LIMIT = { count: 5, bytes: 10 * 1024 * 1024, accept: '.pdf,.jpg,.jpeg,.png', label: 'PDF·JPG·PNG, 5개까지 (PDF는 10MB, 사진은 자동으로 줄여서 저장)' };

function contentTypeOf(file: File, allowed: string[]) {
  const extension = file.name.trim().split('.').pop()?.toLowerCase() ?? '';
  const type = Object.prototype.hasOwnProperty.call(types, extension) ? types[extension] : undefined;
  return type && allowed.includes(type) ? type : undefined;
}

/** 올리기 전에 형식·크기·개수를 확인한다. 문제가 있으면 안내 문구를 돌려준다. */
export function checkFiles(files: File[], limit: { count: number; bytes: number; label: string }, existing = 0, photosOnly = false) {
  const allowed = photosOnly ? ['image/jpeg', 'image/png'] : ['application/pdf', 'image/jpeg', 'image/png'];
  if (existing + files.length > limit.count) return `${limit.label}만 올릴 수 있습니다.`;
  // 사진은 올리기 전에 줄이므로 원본은 더 커도 받는다. 줄인 뒤 크기는 서버가 다시 확인한다.
  const maxOf = (file: File) => isCompressibleImage(file) ? Math.max(limit.bytes, RAW_PHOTO_MAX_BYTES) : limit.bytes;
  const bad = files.find((file) => !contentTypeOf(file, allowed) || file.size === 0 || file.size > maxOf(file) || file.name.trim().length > 160);
  return bad ? `"${bad.name}" 파일은 올릴 수 없습니다. ${limit.label}입니다.` : '';
}

function base64Of(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('선택한 파일을 읽지 못했습니다.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(file);
  });
}

function failure(error: { code?: string; message: string }, fallback: string) {
  return new Error(error.code === 'P0001' || error.code === '42501' ? error.message : fallback);
}

async function upload(rpc: string, idParam: string, id: string, original: File, photosOnly: boolean) {
  const file = await compressImage(original, photosOnly ? 'photo' : 'document');
  const type = contentTypeOf(file, photosOnly ? ['image/jpeg', 'image/png'] : ['application/pdf', 'image/jpeg', 'image/png']);
  if (!type) throw new Error(`"${file.name}" 파일 형식을 올릴 수 없습니다.`);
  const { error } = await supabase.rpc(rpc, { [idParam]: id, p_file_name: file.name.trim(), p_content_type: type, p_base64: await base64Of(file) });
  if (error) throw failure(error, `"${file.name}" 파일을 올리지 못했습니다. 다시 시도해 주세요.`);
}

async function list(rpc: string, idParam: string, id: string) {
  const { data, error } = await supabase.rpc(rpc, { [idParam]: id });
  if (error) throw failure(error, '첨부 파일 목록을 불러오지 못했습니다.');
  return (data ?? []) as AttachmentMeta[];
}

/** 파일 내용을 받아 화면에서 열 수 있는 주소(blob URL)를 만든다. 다 쓰면 URL.revokeObjectURL로 정리한다. */
async function objectUrl(rpc: string, idParam: string, file: AttachmentMeta) {
  const { data, error } = await supabase.rpc(rpc, { [idParam]: file.id });
  if (error || typeof data !== 'string') throw error ? failure(error, '파일을 열지 못했습니다.') : new Error('파일을 열지 못했습니다.');
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: file.content_type }));
}

export const repairPhotos = {
  list: (repairId: string) => list('repair_photo_list', 'p_repair', repairId),
  upload: (repairId: string, file: File) => upload('tenant_add_repair_photo', 'p_repair', repairId, file, true),
  url: (file: AttachmentMeta) => objectUrl('repair_photo_download', 'p_photo', file),
};

export const expenseFiles = {
  list: (expenseId: string) => list('expense_file_list', 'p_expense', expenseId),
  upload: (expenseId: string, file: File) => upload('owner_upload_expense_file', 'p_expense', expenseId, file, false),
  url: (file: AttachmentMeta) => objectUrl('expense_file_download', 'p_file', file),
  async remove(fileId: string) {
    const { error } = await supabase.rpc('owner_delete_expense_file', { p_file: fileId });
    if (error) throw failure(error, '증빙 파일을 지우지 못했습니다.');
  },
};

export function fileSizeText(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
}
