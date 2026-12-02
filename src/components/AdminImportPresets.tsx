import { useCallback, useEffect, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { Button, Input } from '@/components/forms';
import { IMPORT_FIELDS, PAYMENT_FIELDS } from '@/lib/importExcel';
import { deleteAdminPreset, fetchAdminPresets, saveAdminPreset, type AdminPreset } from '@/lib/importPresets';

const fieldLabel = new Map<string, string>([...IMPORT_FIELDS, ...PAYMENT_FIELDS].map((field) => [field.key, field.label]));
const statusText: Record<AdminPreset['status'], [string, string]> = {
  requested: ['검토 대기', 'bg-amber-50 text-amber-800'],
  published: ['공개 중', 'bg-emerald-50 text-emerald-700'],
  rejected: ['거절', 'bg-gray-100 text-gray-600'],
};

/** 사이트 운영자: 회원이 보낸 가져오기 양식 요청을 검토해 공식 양식으로 공개한다. */
export function AdminImportPresets() {
  const [presets, setPresets] = useState<AdminPreset[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [drafts, setDrafts] = useState<Record<string, { name: string; source: string }>>({});

  const load = useCallback(async () => {
    try { setPresets(await fetchAdminPresets()); setError(''); }
    catch (loadError) { setError(loadError instanceof Error ? loadError.message : '불러오지 못했습니다.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function act(preset: AdminPreset, status: AdminPreset['status'] | 'delete') {
    setBusy(preset.id);
    setError('');
    try {
      if (status === 'delete') {
        if (!confirm(`"${preset.name}" 양식을 지울까요?`)) return;
        await deleteAdminPreset(preset.id);
      } else {
        const draft = drafts[preset.id] ?? { name: preset.name, source: preset.source ?? '' };
        await saveAdminPreset({ id: preset.id, name: draft.name, source: draft.source, status, note: preset.note });
      }
      await load();
    } catch (actError) { setError(actError instanceof Error ? actError.message : '처리하지 못했습니다.'); }
    finally { setBusy(''); }
  }

  const waiting = presets?.filter((preset) => preset.status === 'requested').length ?? 0;
  return (
    <section id="admin-import-presets" aria-labelledby="admin-import-presets-title" className="scroll-mt-6 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
      <h2 id="admin-import-presets-title" className="flex items-center gap-2 text-xl font-extrabold"><FileSpreadsheet size={20} aria-hidden="true" /> 엑셀 가져오기 양식 {waiting > 0 && <span className="rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-white">검토 대기 {waiting}</span>}</h2>
      <p className="text-sm text-slate-600">회원이 다른 서비스(예: 홈버튼)에서 내보낸 엑셀을 짝지은 뒤 보낸 양식 요청입니다. 열 제목과 짝지은 항목만 있고 자료 내용은 없습니다. 공개하면 같은 열 제목의 파일을 올리는 모든 회원에게 자동으로 적용됩니다.</p>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!presets && !error && <p role="status" className="text-sm text-slate-500">불러오는 중…</p>}
      {presets?.length === 0 && <p className="text-sm text-slate-600">아직 양식이 없습니다.</p>}
      <ul className="space-y-3">
        {presets?.map((preset) => {
          const draft = drafts[preset.id] ?? { name: preset.name, source: preset.source ?? '' };
          const [label, tone] = statusText[preset.status];
          return (
            <li key={preset.id} className="rounded-xl border border-slate-200 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${tone}`}>{label}</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">{preset.kind === 'payments' ? '수납 내역' : '건물·호실·계약'}</span>
                <span className="text-xs text-slate-500">{new Date(preset.created_at).toLocaleDateString('ko-KR')}{preset.requested_by ? ` · 요청 ${preset.requested_by}` : ' · 기본 제공'}</span>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
                <Input aria-label="서비스 이름" value={draft.source} maxLength={40} placeholder="서비스 이름" onChange={(event) => setDrafts({ ...drafts, [preset.id]: { ...draft, source: event.target.value } })} />
                <Input aria-label="양식 이름" value={draft.name} maxLength={60} placeholder="양식 이름" onChange={(event) => setDrafts({ ...drafts, [preset.id]: { ...draft, name: event.target.value } })} />
              </div>
              <ul className="mt-2 flex flex-wrap gap-1.5 text-xs">
                {Object.entries(preset.columns).map(([header, key]) => (
                  <li key={header} className="rounded-md bg-slate-50 px-2 py-1 text-slate-700"><span className="font-semibold">{header}</span> → {fieldLabel.get(key) ?? key}</li>
                ))}
              </ul>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button type="button" className="!px-3 !py-1.5 text-sm" disabled={busy === preset.id} onClick={() => void act(preset, 'published')}>{preset.status === 'published' ? '저장' : '공개'}</Button>
                {preset.status !== 'rejected' && <Button type="button" variant="secondary" className="!px-3 !py-1.5 text-sm" disabled={busy === preset.id} onClick={() => void act(preset, 'rejected')}>{preset.status === 'published' ? '공개 중지' : '거절'}</Button>}
                <Button type="button" variant="ghost" className="!px-3 !py-1.5 text-sm" disabled={busy === preset.id} onClick={() => void act(preset, 'delete')}>삭제</Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
