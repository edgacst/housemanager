import { Zip, ZipPassThrough } from 'fflate';
import { readContractFileBytes } from '@/lib/contractFiles';
import { supabase } from '@/lib/supabase';

export interface BackupFile {
  id: string;
  file_name: string;
  content_type: string;
  byte_size: number;
}

interface BackupSnapshot {
  account_id: string;
  exported_at: string;
  buildings: unknown[];
  contract_files: BackupFile[];
}

export const ownerBackupFormat = 'housemanager.owner-backup';
export const ownerBackupVersion = 1;
const extensions = new Map([['application/pdf', 'pdf'], ['image/jpeg', 'jpg'], ['image/png', 'png']]);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const zipMime = 'application/zip';

export function contractArchivePath(file: BackupFile) {
  const extension = extensions.get(file.content_type);
  if (!uuid.test(file.id) || !extension || !Number.isSafeInteger(file.byte_size) || file.byte_size < 1 || file.byte_size > 10 * 1024 * 1024) {
    throw new Error('계약서 첨부 파일 정보를 확인할 수 없습니다.');
  }
  return `contract-files/${file.id}.${extension}`;
}

export async function exportOwnerBackup(
  accountId: string,
  accountName: string,
  handle: FileSystemFileHandle | undefined,
  signal: AbortSignal,
  onProgress: (completed: number, total: number) => void,
) {
  const { data, error } = await supabase.rpc('owner_backup_snapshot').abortSignal(signal);
  signal.throwIfAborted();
  if (error || !data || data.account_id !== accountId || !Array.isArray(data.buildings) || !Array.isArray(data.contract_files) || typeof data.exported_at !== 'string') {
    throw new Error('내 임대 자료를 불러오지 못했습니다. 로그인 상태를 확인하고 다시 시도해 주세요.');
  }
  const { account_id: confirmedAccountId, ...snapshot } = data as BackupSnapshot;
  const files = snapshot.contract_files.map((file) => ({ ...file, archive_path: contractArchivePath(file) }));
  const encoder = new TextEncoder();
  const manifest = encoder.encode(JSON.stringify({
    format: ownerBackupFormat, version: ownerBackupVersion, account_id: confirmedAccountId, account_name: accountName,
    ...snapshot, contract_files: files,
  }, null, 2));
  const guide = encoder.encode([
    '하우스매니저 내 임대 자료 백업',
    '',
    'backup.json에 건물·호실(상세 정보와 관리비 항목표 포함), 계약, 청구·입금, 관리비 고지서, 지출, 입주·퇴거 기록, 보증금 정산, 수리 요청과 건물 자산 정보(취득·시세·대출)가 있습니다.',
    'contract-files 폴더에는 계약서 첨부 원본이 있습니다. backup.json의 contract_files에서 파일명과 보관 경로를 확인할 수 있습니다.',
    '하우스매니저 운영 도구의 복원하기에서 이 ZIP 파일로 누락된 자료를 복원할 수 있습니다.',
  ].join('\r\n'));
  const totalBytes = files.reduce((sum, file) => sum + file.byte_size, manifest.byteLength + guide.byteLength);
  if (files.length + 2 > 0xffff || totalBytes + (files.length + 2) * 256 > 0xffffffff) {
    throw new Error('자료가 단일 ZIP 파일의 크기 한도를 초과했습니다.');
  }

  signal.throwIfAborted();
  const writable = handle ? await handle.createWritable() : null;
  const chunks: ArrayBuffer[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(new Uint8Array(chunk).buffer);
  });

  async function flush() {
    if (!writable) return;
    for (const chunk of chunks) {
      signal.throwIfAborted();
      await writable.write(chunk);
    }
    chunks.length = 0;
  }

  async function append(path: string, bytes: Uint8Array) {
    const entry = new ZipPassThrough(path);
    zip.add(entry);
    entry.push(bytes, true);
    await flush();
  }

  try {
    onProgress(0, files.length);
    await append('backup.json', manifest);
    await append('안내.txt', guide);
    for (const [index, file] of files.entries()) {
      signal.throwIfAborted();
      const bytes = await readContractFileBytes(file.id, 'owner', signal).catch(() => {
        throw new Error(`‘${file.file_name}’ 첨부를 읽지 못해 백업을 중단했습니다. 다시 시도해 주세요.`);
      });
      if (bytes.byteLength !== file.byte_size) throw new Error('계약서 첨부가 변경되었습니다. 백업을 다시 만들어 주세요.');
      await append(file.archive_path, bytes);
      onProgress(index + 1, files.length);
    }
    signal.throwIfAborted();
    zip.end();
    await flush();
    if (writable) await writable.close();
    return {
      download: writable ? null : new Blob(chunks, { type: zipMime }),
      buildingCount: snapshot.buildings.length,
      fileCount: files.length,
    };
  } catch (error) {
    zip.terminate();
    await writable?.abort().catch(() => {});
    throw error;
  }
}
