import { useEffect, useRef, useState } from 'react';
import { Download, FileText, Trash2 } from 'lucide-react';
import { Button, Field, Input } from '@/components/forms';
import { downloadContractFile, type ContractFileMetadata } from '@/lib/contractFiles';
import { formatDate, todayISO } from '@/lib/format';
import { supabase } from '@/lib/supabase';

type ContractFile = ContractFileMetadata & { shared_link_id: string | null };

export function ContractFiles({ contractId, attachmentRevision, hasAttachment, disabled, onFileChange, readOnly = false }: {
  readOnly?: boolean;
  contractId: string;
  attachmentRevision: number;
  hasAttachment: boolean;
  disabled: boolean;
  onFileChange: (file: File | null) => void;
}) {
  const [files, setFiles] = useState<ContractFile[] | null>(null);
  const [loadingError, setLoadingError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [listRevision, setListRevision] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const locked = busy || disabled;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoadingError(false);
      const { data, error } = await supabase.from('contract_files')
        .select('id,version,file_name,byte_size,created_at,shared_link_id').eq('contract_id', contractId)
        .order('version', { ascending: false }).abortSignal(controller.signal).returns<ContractFile[]>();
      if (controller.signal.aborted) return;
      if (error) setLoadingError(true);
      else setFiles(data);
    }
    void load();
    return () => controller.abort();
  }, [contractId, attachmentRevision, listRevision]);

  async function download(file: ContractFile) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await downloadContractFile(file, 'owner');
    } catch {
      setError('계약서를 다운로드하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  async function changeSharing(file: ContractFile) {
    const share = !file.shared_link_id;
    setBusy(true);
    setError('');
    setNotice('');
    const { error } = await supabase.rpc('owner_set_contract_file_sharing', { p_file_id: file.id, p_shared: share });
    if (error) setError(error.code === 'P0001' ? error.message : '계약서 공유 상태를 저장하지 못했습니다.');
    else {
      setNotice(share ? '연결된 세입자 포털에 계약서를 공유했습니다.' : '계약서 공유를 해제했습니다.');
      setListRevision((current) => current + 1);
    }
    setBusy(false);
  }

  async function remove(file: ContractFile) {
    if (!window.confirm(`버전 ${file.version}의 파일을 삭제할까요?`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    const { error } = await supabase.rpc('owner_delete_contract_file', { p_file_id: file.id });
    if (error) setError('파일을 삭제하지 못했습니다.');
    else {
      setFiles((previous) => previous?.filter((item) => item.id !== file.id) ?? null);
      setNotice('계약서 파일을 삭제했습니다.');
      setListRevision((current) => current + 1);
    }
    setBusy(false);
  }

  return (
    <section className="space-y-3 rounded-xl border border-gray-200 p-4">
      <h3 className="font-bold text-gray-900">계약서 버전</h3>
      {!readOnly && <Field label="PDF(최대 10MB), JPG·PNG 사진 (자동으로 줄여서 저장)">
        <Input key={attachmentRevision} ref={fileInput} type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={locked}
          onChange={(event) => {
            setError('');
            setNotice('');
            onFileChange(event.target.files?.[0] ?? null);
          }} />
      </Field>}
      {hasAttachment && <Button type="button" variant="ghost" className="!px-2.5 !py-1 text-xs" disabled={locked}
        onClick={() => {
          if (fileInput.current) fileInput.current.value = '';
          onFileChange(null);
        }}>파일 선택 취소</Button>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-green-700">{notice}</p>}
      {loadingError && <p role="alert" className="text-sm text-red-700">계약서 목록을 불러오지 못했습니다. <button type="button" className="underline" onClick={() => setListRevision((current) => current + 1)}>다시 시도</button></p>}
      {!loadingError && !files && <p role="status" className="text-sm text-gray-600">파일 목록을 불러오는 중입니다.</p>}
      {files?.length === 0 && <p className="text-sm text-gray-600">저장된 계약서 파일이 없습니다.</p>}
      {files && files.length > 0 && (
        <ul className="divide-y divide-gray-100 border-t border-gray-100">
          {files.map((file) => (
            <li key={file.id} className="space-y-2 py-3 text-sm">
              <div className="flex items-start gap-2">
                <FileText aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-blue-700" />
                <div className="min-w-0 flex-1">
                  <p className="break-words font-semibold text-gray-900">{file.file_name}</p>
                  <p className="text-xs text-gray-600">버전 {file.version} · {formatDate(todayISO(new Date(file.created_at)))} · {Math.max(1, Math.round(file.byte_size / 1024)).toLocaleString('ko-KR')}KB</p>
                </div>
                <Button type="button" variant="ghost" aria-label={`버전 ${file.version} 다운로드`} disabled={locked} onClick={() => download(file)} className="!p-2"><Download aria-hidden="true" className="h-4 w-4" /></Button>
                {!readOnly && <Button type="button" variant="danger" aria-label={`버전 ${file.version} 삭제`} disabled={locked} onClick={() => remove(file)} className="!p-2"><Trash2 aria-hidden="true" className="h-4 w-4" /></Button>}
              </div>
              <div className="ml-6 flex flex-wrap items-center gap-2">
                {file.shared_link_id && <span className="text-xs font-medium text-emerald-700">세입자에게 공유 중</span>}
                {!readOnly && <Button type="button" variant={file.shared_link_id ? 'ghost' : 'secondary'} className="!px-2.5 !py-1 text-xs"
                  disabled={locked} aria-label={`버전 ${file.version} ${file.shared_link_id ? '공유 해제' : '세입자에게 공유'}`}
                  onClick={() => void changeSharing(file)}>{file.shared_link_id ? '공유 해제' : '세입자에게 공유'}</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
