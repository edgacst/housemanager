import { useEffect, useRef, useState } from 'react';
import { FileText, ImageIcon, Paperclip, Trash2 } from 'lucide-react';
import { Button } from '@/components/forms';
import {
  EXPENSE_FILE_LIMIT, checkFiles, expenseFiles, fileSizeText, repairPhotos, type AttachmentMeta,
} from '@/lib/attachments';

/** 수리 요청에 붙은 사진. 처음에는 닫혀 있고, 열면 사진을 불러와 작게 보여 준다. 누르면 새 창에서 크게 본다. */
export function RepairPhotos({ repairId }: { repairId: string }) {
  const [open, setOpen] = useState(false);
  const [photos, setPhotos] = useState<{ meta: AttachmentMeta; url: string }[] | null>(null);
  const [error, setError] = useState('');
  const urls = useRef<string[]>([]);

  useEffect(() => () => { urls.current.forEach((url) => URL.revokeObjectURL(url)); }, []);

  useEffect(() => {
    if (!open || photos) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await repairPhotos.list(repairId);
        const loaded = [];
        for (const meta of list) {
          const url = await repairPhotos.url(meta);
          urls.current.push(url);
          loaded.push({ meta, url });
        }
        if (!cancelled) setPhotos(loaded);
      } catch (loadError) {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : '사진을 불러오지 못했습니다.');
      }
    })();
    return () => { cancelled = true; };
  }, [open, photos, repairId]);

  return (
    <div className="text-sm">
      <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline" aria-expanded={open}
        onClick={() => setOpen((value) => !value)}>
        <ImageIcon size={14} aria-hidden="true" /> {open ? '사진 닫기' : '첨부 사진 보기'}
      </button>
      {open && (
        <div className="mt-2">
          {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
          {!error && !photos && <p role="status" className="text-xs text-gray-500">사진을 불러오는 중…</p>}
          {photos?.length === 0 && <p className="text-xs text-gray-500">첨부된 사진이 없습니다.</p>}
          {photos && photos.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {photos.map(({ meta, url }) => (
                <li key={meta.id}>
                  <a href={url} target="_blank" rel="noopener noreferrer" title={`${meta.file_name} 크게 보기`}>
                    <img src={url} alt={meta.file_name} className="h-20 w-20 rounded-lg border border-gray-200 object-cover" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** 지출 증빙 파일: 목록·열기, 권한이 있으면 추가·삭제 */
export function ExpenseFiles({ expenseId, canWrite }: { expenseId: string; canWrite: boolean }) {
  const [files, setFiles] = useState<AttachmentMeta[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  async function load() {
    try { setFiles(await expenseFiles.list(expenseId)); }
    catch (loadError) { setError(loadError instanceof Error ? loadError.message : '증빙 파일을 불러오지 못했습니다.'); }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [expenseId]);

  async function open(file: AttachmentMeta) {
    setError('');
    const popup = window.open('', '_blank');
    try {
      const url = await expenseFiles.url(file);
      if (popup) popup.location.href = url; else window.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (openError) {
      popup?.close();
      setError(openError instanceof Error ? openError.message : '파일을 열지 못했습니다.');
    }
  }

  async function add(selected: File[]) {
    const problem = checkFiles(selected, EXPENSE_FILE_LIMIT, files?.length ?? 0);
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError('');
    try {
      for (const file of selected) await expenseFiles.upload(expenseId, file);
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : '증빙 파일을 올리지 못했습니다.');
    } finally {
      if (input.current) input.current.value = '';
      await load();
      setBusy(false);
    }
  }

  async function remove(file: AttachmentMeta) {
    if (!confirm(`${file.file_name} 증빙 파일을 지울까요?`)) return;
    setBusy(true);
    setError('');
    try { await expenseFiles.remove(file.id); await load(); }
    catch (removeError) { setError(removeError instanceof Error ? removeError.message : '증빙 파일을 지우지 못했습니다.'); }
    finally { setBusy(false); }
  }

  return (
    <section className="space-y-2 rounded-xl border border-gray-200 p-3" aria-label="증빙 파일">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-gray-900"><Paperclip size={15} aria-hidden="true" /> 증빙 파일 {files ? `${files.length}개` : ''}</h3>
        {canWrite && (
          <>
            <input ref={input} type="file" multiple accept={EXPENSE_FILE_LIMIT.accept} className="sr-only" id={`expense-files-${expenseId}`}
              disabled={busy} onChange={(event) => void add(Array.from(event.target.files ?? []))} />
            <label htmlFor={`expense-files-${expenseId}`}
              className={`cursor-pointer rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 ${busy ? 'pointer-events-none opacity-50' : ''}`}>
              {busy ? '처리 중…' : '파일 추가'}
            </label>
          </>
        )}
      </div>
      <p className="text-xs text-gray-500">영수증, 세금계산서, 견적서 등을 올려 두세요. {EXPENSE_FILE_LIMIT.label}</p>
      {files?.length === 0 && <p className="text-xs text-gray-500">올린 증빙이 없습니다.</p>}
      {files && files.length > 0 && (
        <ul className="divide-y divide-gray-100">
          {files.map((file) => (
            <li key={file.id} className="flex items-center gap-2 py-1.5 text-sm">
              <FileText size={15} aria-hidden="true" className="shrink-0 text-blue-700" />
              <button type="button" className="min-w-0 flex-1 truncate text-left text-blue-800 hover:underline" onClick={() => void open(file)}>{file.file_name}</button>
              <span className="shrink-0 text-xs text-gray-500">{fileSizeText(file.byte_size)}</span>
              {canWrite && (
                <Button type="button" variant="ghost" className="!p-1.5" aria-label={`${file.file_name} 삭제`} disabled={busy} onClick={() => void remove(file)}>
                  <Trash2 size={14} aria-hidden="true" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </section>
  );
}
