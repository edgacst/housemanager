import { useEffect, useRef, useState } from 'react';
import { Modal } from '@/components/Modal';
import { Button, Field, Input } from '@/components/forms';
import type { OpenOwnerBackup, OwnerRestoreProgress } from '@/lib/ownerBackupRestore';

const backupDate = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' });

export function OwnerRestoreDialog({ accountId, onClose, onRestore }: {
  accountId: string;
  onClose: () => void;
  onRestore: () => Promise<void>;
}) {
  const prepared = useRef<OpenOwnerBackup | null>(null);
  const pending = useRef<AbortController | null>(null);
  const [filename, setFilename] = useState('');
  const [preview, setPreview] = useState<OpenOwnerBackup['manifest'] | null>(null);
  const [checking, setChecking] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restored, setRestored] = useState<number | null>(null);
  const [progress, setProgress] = useState<OwnerRestoreProgress | null>(null);
  const [error, setError] = useState('');

  useEffect(() => () => {
    pending.current?.abort();
    void prepared.current?.close();
  }, []);

  async function selectFile(file: File | undefined) {
    pending.current?.abort();
    void prepared.current?.close();
    prepared.current = null;
    setFilename(file?.name ?? '');
    setPreview(null);
    setError('');
    setProgress(null);
    setChecking(Boolean(file));
    if (!file) {
      pending.current = null;
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    try {
      const { openOwnerBackup } = await import('@/lib/ownerBackupRestore');
      const backup = await openOwnerBackup(file, accountId, controller.signal);
      if (controller.signal.aborted) {
        await backup.close();
        return;
      }
      prepared.current = backup;
      setPreview(backup.manifest);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : '백업 파일을 확인하지 못했습니다.');
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setChecking(false);
      }
    }
  }

  async function restore() {
    const backup = prepared.current;
    if (!backup || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setRestoring(true);
    setError('');
    setProgress({ percent: 0, message: '복원을 시작하고 있습니다.' });
    try {
      const { restoreOwnerBackup } = await import('@/lib/ownerBackupRestore');
      const count = await restoreOwnerBackup(backup, controller.signal, setProgress);
      if (controller.signal.aborted) return;
      setRestored(count);
      setProgress({ percent: 100, message: '복원이 완료되었습니다.' });
      await onRestore();
    } catch (error) {
      if (controller.signal.aborted) return;
      setError(error instanceof Error ? error.message : '복원하지 못했습니다.');
      setProgress(null);
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setRestoring(false);
    }
  }

  function close() {
    if (!restoring) onClose();
  }

  return (
    <Modal open title="내 임대 자료 복원" onClose={close}>
      <div className="space-y-4">
        {restored === null && (
          <>
            <Field label="백업 ZIP 파일">
              <Input type="file" accept=".zip,application/zip" disabled={restoring}
                onChange={(event) => void selectFile(event.target.files?.[0])} />
            </Field>
            {checking && <p role="status" className="text-sm text-gray-600">백업 파일을 확인하고 있습니다.</p>}
            {preview && (
              <div className="space-y-1 rounded-xl border border-gray-200 p-3 text-sm text-gray-700">
                <p className="break-all font-semibold text-gray-900">{filename}</p>
                <p>{backupDate.format(new Date(preview.exported_at))} 백업</p>
                <p>건물 {preview.buildings.length}동 · 계약 {preview.contracts.length}건 · 계약서 첨부 {preview.contract_files.length}개</p>
              </div>
            )}
            <p className="break-keep rounded-lg bg-blue-50 p-3 text-sm text-blue-950">
              백업에서 누락된 자료를 복원합니다. 복원한 계약의 세입자 계정 연결과 첨부 공유는 계약 상세에서 설정할 수 있습니다.
            </p>
          </>
        )}
        {progress && (
          <div className="space-y-2 rounded-xl border border-gray-200 p-3">
            <div className="flex justify-between gap-2 text-sm font-semibold">
              <span>복원 진행률</span><span className="tabular-nums">{progress.percent}%</span>
            </div>
            <div role="progressbar" aria-label="복원 진행률" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}
              className="h-3 overflow-hidden rounded-full bg-gray-200">
              <div className={`h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none ${restored === null ? 'bg-blue-600' : 'bg-emerald-600'}`}
                style={{ width: `${progress.percent}%` }} />
            </div>
            <p role="status" className={`text-sm ${restored === null ? 'text-gray-700' : 'font-semibold text-emerald-700'}`}>{progress.message}</p>
            {restored !== null && <p className="text-xs text-gray-600">{restored ? `누락된 자료 ${restored.toLocaleString('ko-KR')}건을 복원했습니다.` : '복원할 누락 자료가 없었습니다.'}</p>}
          </div>
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant={restored === null ? 'ghost' : 'primary'} disabled={restoring} onClick={close}>
            {restored === null ? '닫기' : '확인'}
          </Button>
          {restored === null && <Button type="button" disabled={!preview || restoring} onClick={() => void restore()}>
            {restoring ? '복원 중…' : '복원 시작'}
          </Button>}
        </div>
      </div>
    </Modal>
  );
}
