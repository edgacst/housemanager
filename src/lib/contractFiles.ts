import { compressImage, isCompressibleImage, RAW_PHOTO_MAX_BYTES } from '@/lib/imageCompress';
import { supabase } from '@/lib/supabase';

export interface ContractFileMetadata {
  id: string;
  version: number;
  file_name: string;
  byte_size: number;
  created_at: string;
}

const fileTypes: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
const maxSize = 10 * 1024 * 1024;

export async function uploadContractFile(contractId: string, original: File) {
  if (isCompressibleImage(original) && original.size > RAW_PHOTO_MAX_BYTES) throw new Error('사진은 30MB 이하로 선택해 주세요.');
  // 계약서를 찍은 사진은 글자가 읽히는 크기로 줄여서 저장한다.
  const file = await compressImage(original, 'document');
  const fileName = file.name.trim();
  const extension = fileName.split('.').pop()?.toLowerCase() ?? '';
  const contentType = Object.prototype.hasOwnProperty.call(fileTypes, extension) ? fileTypes[extension] : undefined;
  if (!contentType || file.size > maxSize || file.size === 0 || fileName.length > 160) {
    throw new Error('파일명이 160자 이내인 PDF, JPG, PNG 파일을 선택해 주세요. 파일당 최대 10MB입니다.');
  }
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('선택한 파일을 읽지 못했습니다.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(file);
  });
  const { error } = await supabase.rpc('owner_upload_contract_file', {
    p_contract_id: contractId, p_file_name: fileName, p_content_type: contentType, p_base64: base64,
  });
  if (error) throw new Error(error.code === 'P0001' ? error.message : '계약서 파일을 저장하지 못했습니다. 다시 시도해 주세요.');
}

export async function readContractFileBytes(fileId: string, scope: 'owner' | 'tenant', signal?: AbortSignal) {
  const rpc = scope === 'owner' ? 'owner_download_contract_file' : 'tenant_download_contract_file';
  const request = supabase.rpc(rpc, { p_file_id: fileId });
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error || typeof data !== 'string') throw error ?? new Error('Download failed');
  return Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
}

export async function downloadContractFile(file: ContractFileMetadata, scope: 'owner' | 'tenant') {
  const bytes = await readContractFileBytes(file.id, scope);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.file_name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
