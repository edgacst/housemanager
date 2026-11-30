import { useEffect, useState } from 'react';
import { Modal } from '@/components/Modal';
import { Button, Field, Select } from '@/components/forms';
import { supabase } from '@/lib/supabase';

type BackupFile = { filename: string; bytes: number; savedAt: string };
type RestoreStatus = { state: 'running' | 'completed' | 'failed'; progress: number; message: string; safetyBackup?: string };

const backupUrl = '/local/v1/site-backup';
const savedAt = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' });

async function adminBearer() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('운영 관리자 계정으로 다시 로그인해 주세요.');
  return `Bearer ${session.access_token}`;
}

async function responseData(response: Response) {
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) throw new Error(data?.message ?? '로컬 서버에 연결하지 못했습니다.');
  return data;
}

export function LocalRestoreDialog({ onClose }: { onClose: () => void }) {
  const [backups, setBackups] = useState<BackupFile[] | null>(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [token, setToken] = useState('');
  const [status, setStatus] = useState<RestoreStatus | null>(null);
  const [retry, setRetry] = useState(0);
  const [pollError, setPollError] = useState(false);
  const working = starting || status?.state === 'running';
  const chosen = backups?.find((file) => file.filename === selected);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(backupUrl, { headers: { Authorization: await adminBearer() }, signal: controller.signal });
        const files = await responseData(response) as BackupFile[];
        if (controller.signal.aborted) return;
        setBackups(files);
        setSelected(files[0]?.filename ?? '');
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : '백업 목록을 불러오지 못했습니다.');
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    async function poll() {
      try {
        const response = await fetch(`${backupUrl}/restore/status`, {
          headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === 404) {
          setStatus((current) => ({
            state: 'failed', progress: current?.progress ?? 0, message: '복원 진행 상태를 찾을 수 없습니다. 로컬 서버 상태를 확인해 주세요.',
          }));
          return;
        }
        const next = await responseData(response) as RestoreStatus;
        if (controller.signal.aborted) return;
        setStatus(next);
        failures = 0;
        if (next.state !== 'running') return;
      } catch {
        if (controller.signal.aborted) return;
        failures++;
        if (failures >= 8) {
          setPollError(true);
          return;
        }
      }
      timer = setTimeout(() => void poll(), 700);
    }

    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [token, retry]);

  async function restore() {
    if (!chosen || working) return;
    setError('');
    setStatus(null);
    setToken('');
    setPollError(false);
    setStarting(true);
    try {
      const response = await fetch(`${backupUrl}/restore`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: await adminBearer() },
        body: JSON.stringify({ filename: chosen.filename }),
      });
      const { progressToken } = await responseData(response);
      if (typeof progressToken !== 'string') throw new Error('복원 진행 상태를 확인할 수 없습니다.');
      setStatus({ state: 'running', progress: 5, message: '복원할 백업을 확인하고 있습니다.' });
      setToken(progressToken);
    } catch (error) {
      setError(error instanceof Error ? error.message : '복원을 시작하지 못했습니다.');
    } finally {
      setStarting(false);
    }
  }

  function close() {
    if (working) return;
    if (status?.state === 'completed') window.location.reload();
    else onClose();
  }

  return (
    <Modal open title="데이터 복원" onClose={close}>
      <div className="space-y-4">
        {backups === null && !error && <p role="status" className="text-sm text-gray-600">백업 파일을 불러오고 있습니다.</p>}
        {backups?.length === 0 && <p role="status" className="text-sm text-gray-600">복원할 백업이 없습니다. 먼저 백업 파일을 만들어 주세요.</p>}
        {backups && backups.length > 0 && status?.state !== 'completed' && (
          <>
            <Field label="복원할 백업">
              <Select value={selected} disabled={working} onChange={(event) => setSelected(event.target.value)}>
                {backups.map((file) => (
                  <option value={file.filename} key={file.filename}>
                    {savedAt.format(new Date(file.savedAt))} · {Math.max(1, Math.round(file.bytes / 1024)).toLocaleString('ko-KR')}KB
                  </option>
                ))}
              </Select>
            </Field>
            {chosen && <p className="break-all text-xs text-gray-600">{chosen.filename}</p>}
            {!working && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
              선택한 백업 시점의 데이터가 적용됩니다. 복원 전에 현재 데이터를 자동으로 백업합니다.
            </p>}
          </>
        )}
        {status && (
          <div className="space-y-2 rounded-xl border border-gray-200 p-3">
            <div className="flex items-center justify-between gap-2 text-sm font-semibold">
              <span>복원 진행률</span><span className="tabular-nums">{status.progress}%</span>
            </div>
            <div role="progressbar" aria-label="데이터 복원 진행률" aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.progress}
              className="h-3 overflow-hidden rounded-full bg-gray-200">
              <div className={`h-full rounded-full transition-[width] duration-700 motion-reduce:transition-none ${status.state === 'completed' ? 'bg-emerald-600' : 'bg-blue-600'}`}
                style={{ width: `${status.progress}%` }} />
            </div>
            <p role={status.state === 'failed' ? 'alert' : 'status'}
              className={`text-sm ${status.state === 'failed' ? 'text-red-700' : status.state === 'completed' ? 'font-semibold text-emerald-700' : 'text-gray-700'}`}>
              {status.message}
            </p>
            {status.safetyBackup && <p className="break-all text-xs text-gray-600">복원 전 백업 · {status.safetyBackup}</p>}
          </div>
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {pollError && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-red-700">복원 진행 상태에 연결하지 못했습니다.</p>
            <Button type="button" variant="secondary" onClick={() => { setPollError(false); setRetry((value) => value + 1); }}>진행 상태 다시 확인</Button>
          </div>
        )}
        {status?.state === 'completed'
          ? <Button type="button" onClick={close}>복원된 데이터 열기</Button>
          : <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" disabled={working} onClick={close}>닫기</Button>
              <Button type="button" variant="danger" disabled={!chosen || working} onClick={() => void restore()}>{starting ? '요청 중…' : '복원 시작'}</Button>
            </div>}
      </div>
    </Modal>
  );
}
