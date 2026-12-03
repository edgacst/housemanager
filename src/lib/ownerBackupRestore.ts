import { BlobReader, Uint8ArrayWriter, ZipReader, type FileEntry } from '@zip.js/zip.js';
import { contractArchivePath, ownerBackupFormat, ownerBackupVersion, type BackupFile } from '@/lib/ownerBackup';
import { supabase } from '@/lib/supabase';

const sections = ['buildings', 'units', 'contracts', 'payments', 'payment_receipts', 'expenses',
  'contract_checklists', 'contract_deposit_settlements', 'tenant_repairs', 'contract_files'] as const;
const corruptArchive = '하우스매니저 백업 ZIP 파일을 읽을 수 없습니다.';
const maxManifestSize = 32 * 1024 * 1024;

type BackupManifest = Record<Exclude<(typeof sections)[number], 'contract_files'>, unknown[]> & {
  format: string;
  version: number;
  account_id: string;
  exported_at: string;
  contract_files: (BackupFile & { archive_path: string })[];
};

function readManifest(bytes: Uint8Array, accountId: string): BackupManifest {
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as BackupManifest;
  } catch {
    throw new Error(corruptArchive);
  }
  if (!manifest || manifest.format !== ownerBackupFormat || manifest.version !== ownerBackupVersion
    || !Number.isFinite(Date.parse(manifest.exported_at)) || !sections.every((key) => Array.isArray(manifest[key]))) {
    throw new Error('하우스매니저의 내 백업 다운로드에서 저장한 ZIP 파일을 선택해 주세요.');
  }
  if (manifest.account_id !== accountId) {
    throw new Error('이 계정에서 만든 백업 파일을 선택해 주세요.');
  }
  return manifest;
}

async function extract(entry: FileEntry, signal: AbortSignal) {
  try {
    const bytes = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true, signal });
    if (bytes.byteLength !== entry.uncompressedSize) throw new Error(corruptArchive);
    return bytes;
  } catch {
    signal.throwIfAborted();
    throw new Error(corruptArchive);
  }
}

export async function openOwnerBackup(file: File, accountId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (file.size > 0xffffffff) throw new Error('ZIP 파일 크기를 확인해 주세요.');
  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false });
  try {
    const entries = new Map<string, FileEntry>();
    try {
      for await (const entry of reader.getEntriesGenerator()) {
        signal.throwIfAborted();
        // HouseManager backups store files without compression. Limit extraction to that format.
        if (entry.directory || entry.encrypted || entry.compressionMethod !== 0 || entries.has(entry.filename)
          || entry.compressedSize !== entry.uncompressedSize || entries.size === 65535) throw new Error(corruptArchive);
        entries.set(entry.filename, entry);
      }
    } catch {
      signal.throwIfAborted();
      throw new Error(corruptArchive);
    }
    const record = entries.get('backup.json');
    if (!record || record.uncompressedSize < 1) throw new Error(corruptArchive);
    if (record.uncompressedSize > maxManifestSize) throw new Error('백업의 임대 기록이 복원 한도인 32MB를 초과했습니다.');
    const manifest = readManifest(await extract(record, signal), accountId);
    const attachmentPaths = new Set<string>();
    const attachments = manifest.contract_files.map((attachment) => {
      if (!attachment || typeof attachment !== 'object') throw new Error('백업의 계약서 첨부 정보를 확인해 주세요.');
      const path = contractArchivePath(attachment);
      const entry = entries.get(path);
      if (path !== attachment.archive_path || !entry || attachmentPaths.has(path) || entry.uncompressedSize !== attachment.byte_size) {
        throw new Error('백업의 계약서 첨부 정보를 확인해 주세요.');
      }
      attachmentPaths.add(path);
      return { id: attachment.id, entry };
    });
    if (entries.size !== attachmentPaths.size + 2 || !entries.has('안내.txt')) throw new Error(corruptArchive);
    return { manifest, attachments, close: () => reader.close() };
  } catch (error) {
    await reader.close();
    throw error;
  }
}

export type OpenOwnerBackup = Awaited<ReturnType<typeof openOwnerBackup>>;
export type OwnerRestoreProgress = { percent: number; message: string };

function readBase64(bytes: Uint8Array) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('계약서 첨부를 준비하지 못했습니다.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(new Blob([bytes]));
  });
}

export async function restoreOwnerBackup(
  { manifest, attachments }: OpenOwnerBackup,
  signal: AbortSignal,
  onProgress: (progress: OwnerRestoreProgress) => void,
) {
  signal.throwIfAborted();
  onProgress({ percent: 5, message: '백업 자료를 확인하고 있습니다.' });
  const { data: restoreId, error: beginError } = await supabase.rpc('owner_begin_backup_restore', { p_backup: manifest });
  if (beginError || typeof restoreId !== 'string') {
    throw new Error(beginError?.code === 'P0001' || beginError?.code === '42501'
      ? beginError.message : '복원을 시작하지 못했습니다. 다시 시도해 주세요.');
  }
  let applied = false;
  try {
    for (const [index, attachment] of attachments.entries()) {
      signal.throwIfAborted();
      onProgress({ percent: 10 + Math.floor(index * 75 / attachments.length), message: `계약서 첨부를 준비하고 있습니다. ${index}/${attachments.length}개` });
      const base64 = await readBase64(await extract(attachment.entry, signal));
      signal.throwIfAborted();
      const { error } = await supabase.rpc('owner_stage_backup_file', {
        p_restore: restoreId, p_file: attachment.id, p_base64: base64,
      });
      if (error) throw new Error('계약서 첨부를 복원할 수 없습니다. 백업 파일을 확인하고 다시 시도해 주세요.');
    }
    signal.throwIfAborted();
    onProgress({ percent: 90, message: '누락된 자료를 저장하고 있습니다.' });
    const { data: inserted, error } = await supabase.rpc('owner_apply_backup_restore', { p_restore: restoreId });
    if (error || typeof inserted !== 'number') {
      throw new Error(error?.code === 'P0001' || error?.code === '42501'
        ? error.message : '복원 결과를 확인하지 못했습니다. 자료를 확인하고 필요하면 같은 백업으로 다시 시도해 주세요.');
    }
    applied = true;
    // 자산 정보(취득·시세·대출)는 건물이 복원된 뒤에 채운다. 예전 백업에는 없으므로 건너뛴다.
    let assets = 0;
    if (['building_assets', 'building_valuations', 'building_loans'].some((key) => Array.isArray((manifest as Record<string, unknown>)[key]))) {
      const { data: added, error: assetError } = await supabase.rpc('owner_restore_building_assets', { p_backup: manifest });
      if (assetError) throw new Error('임대 자료는 복원했지만 자산 정보를 복원하지 못했습니다. 같은 백업으로 다시 시도해 주세요.');
      assets = typeof added === 'number' ? added : 0;
    }
    return inserted + assets;
  } finally {
    if (!applied) await supabase.rpc('owner_cancel_backup_restore', { p_restore: restoreId });
  }
}
