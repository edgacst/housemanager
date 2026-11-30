import { useState } from 'react';
import { DatabaseBackup } from 'lucide-react';
import { LocalRestoreDialog } from '@/components/LocalRestoreDialog';
import { Button } from '@/components/forms';
import { supabase } from '@/lib/supabase';

export function LocalBackupPanel() {
  const [busy, setBusy] = useState(false);
  const [filename, setFilename] = useState('');
  const [error, setError] = useState('');
  const [restoreOpen, setRestoreOpen] = useState(false);

  async function createBackup() {
    if (busy) return;
    setBusy(true);
    setFilename('');
    setError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('운영 관리자 계정으로 다시 로그인해 주세요.');
      const response = await fetch('/local/v1/site-backup', {
        method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || typeof data?.filename !== 'string') {
        throw new Error(data?.message ?? '백업을 저장하지 못했습니다.');
      }
      setFilename(data.filename);
    } catch (error) {
      setError(error instanceof Error ? error.message : '백업을 저장하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="local-backup-title" data-tone="violet" className="tinted-card space-y-3 rounded-2xl p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="local-backup-title" className="flex items-center gap-2 text-xl font-bold"><DatabaseBackup size={20} aria-hidden="true" className="text-[#14655f]" /> 로컬 데이터베이스 백업</h2>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => void createBackup()} disabled={busy || restoreOpen}>{busy ? '백업 중…' : '백업 파일 만들기'}</Button>
          <Button type="button" variant="ghost" onClick={() => setRestoreOpen(true)} disabled={busy}>복원하기</Button>
        </div>
      </div>
      <p className="break-keep text-sm leading-relaxed text-slate-600">계정, 건물·호실, 계약서 첨부, 청구·수납, 지출과 공지 기록을 서버 PC의 비공개 백업 폴더에 저장합니다.</p>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {filename && <div role="status" className="break-all rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
        <p className="font-semibold">백업 파일을 저장했습니다.</p>
        <p className="mt-1"><code>.housemanager-local/backups/{filename}</code></p>
      </div>}
      {restoreOpen && <LocalRestoreDialog onClose={() => setRestoreOpen(false)} />}
    </section>
  );
}
