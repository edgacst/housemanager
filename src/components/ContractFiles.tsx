import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Download, FileText, Trash2 } from 'lucide-react';
import { Button, Field, Input } from '@/components/forms';
import { formatDate, todayISO } from '@/lib/format';
import { supabase } from '@/lib/supabase';

interface ContractFile {
  id: string;
  version: number;
  file_name: string;
  byte_size: number;
  created_at: string;
}

const fileTypes: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
const maxSize = 10 * 1024 * 1024;

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(file);
  });
}

export function ContractFiles({ contractId }: { contractId: string }) {
  const [files, setFiles] = useState<ContractFile[] | null>(null);
  const [loadingError, setLoadingError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoadingError(false);
    const { data, error } = await supabase.from('contract_files')
      .select('id,version,file_name,byte_size,created_at').eq('contract_id', contractId)
      .order('version', { ascending: false }).returns<ContractFile[]>();
    if (error) setLoadingError(true);
    else setFiles(data);
  }, [contractId]);

  useEffect(() => { void load(); }, [load]);

  async function upload(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');
    const file = fileInput.current?.files?.[0];
    if (!file) return;
    const fileName = file.name.trim();
    const extension = fileName.split('.').pop()?.toLowerCase() ?? '';
    const contentType = Object.prototype.hasOwnProperty.call(fileTypes, extension) ? fileTypes[extension] : undefined;
    if (!contentType || file.size > maxSize || file.size === 0 || fileName.length > 160) {
      setError('파일명이 160자 이내인 PDF, JPG, PNG 파일을 선택해 주세요. 파일당 최대 10MB입니다.');
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.rpc('owner_upload_contract_file', {
        p_contract_id: contractId, p_file_name: fileName, p_content_type: contentType, p_base64: await readBase64(file),
      });
      if (error) setError(error.code === 'P0001' ? error.message : '계약서를 올리지 못했습니다.');
      else {
        if (fileInput.current) fileInput.current.value = '';
        setNotice('새 계약서 버전을 저장했습니다.');
        await load();
      }
    } catch {
      setError('선택한 파일을 읽지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  async function download(file: ContractFile) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data, error } = await supabase.rpc('owner_download_contract_file', { p_file_id: file.id });
      if (error || typeof data !== 'string') throw Error('Download failed');
      const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = file.file_name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch {
      setError('계약서를 다운로드하지 못했습니다.');
    } finally {
      setBusy(false);
    }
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
    }
    setBusy(false);
  }

  return (
    <section className="space-y-3 rounded-xl border border-gray-200 p-4">
      <h3 className="font-bold text-gray-900">계약서 버전</h3>
      <form onSubmit={upload} className="space-y-2" onChange={() => { setError(''); setNotice(''); }}>
        <Field label="PDF, JPG, PNG · 최대 10MB">
          <Input ref={fileInput} type="file" accept=".pdf,.jpg,.jpeg,.png" required disabled={busy} />
        </Field>
        <Button type="submit" variant="secondary" disabled={busy}>새 버전 올리기</Button>
      </form>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-green-700">{notice}</p>}
      {loadingError && <p role="alert" className="text-sm text-red-700">계약서 목록을 불러오지 못했습니다. <button className="underline" onClick={load}>다시 시도</button></p>}
      {!loadingError && !files && <p role="status" className="text-sm text-gray-600">파일 목록을 불러오는 중입니다.</p>}
      {files?.length === 0 && <p className="text-sm text-gray-600">저장된 계약서 파일이 없습니다.</p>}
      {files && files.length > 0 && (
        <ul className="divide-y divide-gray-100 border-t border-gray-100">
          {files.map((file) => (
            <li key={file.id} className="flex items-start gap-2 py-3 text-sm">
              <FileText aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-blue-700" />
              <div className="min-w-0 flex-1">
                <p className="break-words font-semibold text-gray-900">{file.file_name}</p>
                <p className="text-xs text-gray-600">버전 {file.version} · {formatDate(todayISO(new Date(file.created_at)))} · {Math.max(1, Math.round(file.byte_size / 1024)).toLocaleString('ko-KR')}KB</p>
              </div>
              <Button type="button" variant="ghost" aria-label={`버전 ${file.version} 다운로드`} disabled={busy} onClick={() => download(file)} className="!p-2"><Download className="h-4 w-4" /></Button>
              <Button type="button" variant="danger" aria-label={`버전 ${file.version} 삭제`} disabled={busy} onClick={() => remove(file)} className="!p-2"><Trash2 className="h-4 w-4" /></Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
