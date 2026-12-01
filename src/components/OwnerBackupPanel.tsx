import { useEffect, useRef, useState } from 'react';
import { Download, RotateCcw } from 'lucide-react';
import { Button } from '@/components/forms';
import { OwnerRestoreDialog } from '@/components/OwnerRestoreDialog';
import { useAuth } from '@/lib/auth';
import { reportIssuer } from '@/lib/reporting';

type BackupPicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandle>;

export function OwnerBackupPanel({ today, onRestore }: { today: string; onRestore: () => Promise<void> }) {
  const { session } = useAuth();
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [restoreOpen, setRestoreOpen] = useState(false);

  useEffect(() => () => active.current?.abort(), []);

  async function saveBackup() {
    if (active.current || !session) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const accountName = reportIssuer(session.user);
    const safeName = accountName.replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, ' ').slice(0, 80).trim();
    const filename = `${safeName}_임대자료백업_${today}.zip`;
    setBusy(true);
    setNotice('');
    setError('');
    setProgress('백업을 준비하고 있습니다.');
    try {
      const picker = (window as Window & { showSaveFilePicker?: BackupPicker }).showSaveFilePicker;
      let handle: FileSystemFileHandle | undefined;
      if (typeof picker === 'function') {
        try {
          handle = await picker.call(window, { suggestedName: filename, types: [{ description: 'ZIP 백업', accept: { 'application/zip': ['.zip'] } }] });
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') return;
          if (!(error instanceof DOMException && ['SecurityError', 'NotAllowedError'].includes(error.name))) throw error;
        }
      }
      signal.throwIfAborted();
      const { exportOwnerBackup } = await import('@/lib/ownerBackup');
      const result = await exportOwnerBackup(session.user.id, accountName, handle, signal, (completed, total) => {
        setProgress(total ? `계약서 첨부 백업 중 ${completed}/${total}개` : '임대 자료를 파일로 묶고 있습니다.');
      });
      signal.throwIfAborted();
      if (result.download) {
        const url = URL.createObjectURL(result.download);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
      const count = `건물 ${result.buildingCount}동 · 계약서 첨부 ${result.fileCount}개`;
      setNotice(handle ? `백업 파일을 저장했습니다. ${count}` : `백업 파일 다운로드를 시작했습니다. ${count}`);
    } catch (error) {
      if (!signal.aborted) setError(error instanceof Error ? error.message : '백업에 실패했습니다. 다시 시도해 주세요.');
    } finally {
      active.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  return (
    <section data-tone="violet" className="tinted-card space-y-3 rounded-2xl p-5 shadow-sm" aria-labelledby="owner-backup-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="owner-backup-title" className="font-bold text-gray-900">내 임대 자료 백업</h2>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={busy || restoreOpen || !session} onClick={() => void saveBackup()}>
            <Download size={17} aria-hidden="true" /> {busy ? '백업 중…' : '내 백업 다운로드'}
          </Button>
          <Button type="button" variant="ghost" disabled={busy || !session} onClick={() => setRestoreOpen(true)}>
            <RotateCcw size={17} aria-hidden="true" /> 복원하기
          </Button>
        </div>
      </div>
      <p className="text-sm text-gray-700">내 계정의 건물·계약·수납·지출 기록과 계약서 첨부를 ZIP 파일로 저장합니다.</p>
      <p className="text-xs text-gray-500">세입자가 올린 수리 사진과 지출 증빙 파일은 아직 백업 파일에 들어가지 않습니다. 필요한 파일은 각 화면에서 따로 내려받아 보관해 주세요.</p>
      {busy && <p role="status" className="text-sm text-blue-800">{progress}</p>}
      {notice && <p role="status" className="text-sm text-green-800">{notice}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {restoreOpen && session && <OwnerRestoreDialog key={session.user.id} accountId={session.user.id}
        onClose={() => setRestoreOpen(false)} onRestore={onRestore} />}
    </section>
  );
}
