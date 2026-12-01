import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ChevronDown, Megaphone, Trash2 } from 'lucide-react';
import { Button, Field, Input, Select, Textarea } from '@/components/forms';
import { formatDate, todayISO } from '@/lib/format';
import { useTeamAccess } from '@/lib/teamAccess';
import { deleteTenantNotice, fetchTenantNotices, postTenantNotice, type TenantNotice } from '@/lib/tenantNotices';
import type { Building } from '@/lib/types';

/** 임대인 → 세입자 공지: 건물별 또는 모든 건물에 공지를 올리면 세입자 포털에 보이고, 알림을 켠 세입자에게 알림이 갑니다. */
export function TenantNoticesPage({ buildings, backAction }: { buildings: Building[]; backAction: ReactNode }) {
  const { can, canCompanyWide } = useTeamAccess();
  const canWriteAll = canCompanyWide('manage');
  const canWrite = can('manage');
  const [notices, setNotices] = useState<TenantNotice[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [target, setTarget] = useState(canWriteAll ? '' : buildings[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const nameOf = (id: string | null) => (id ? buildings.find((building) => building.id === id)?.name ?? '건물' : '모든 건물');

  const load = useCallback(async () => {
    setLoadError('');
    try { setNotices(await fetchTenantNotices()); }
    catch (error) { setLoadError(error instanceof Error ? error.message : '공지 목록을 불러오지 못했습니다.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await postTenantNotice({ buildingId: target || null, title, body });
      setTitle('');
      setBody('');
      setMessage({ text: `${nameOf(target || null)} 세입자에게 공지를 올렸습니다. 알림을 켠 세입자에게 알림이 갑니다.`, error: false });
      await load();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : '공지를 올리지 못했습니다.', error: true });
    } finally {
      setBusy(false);
    }
  }

  async function remove(notice: TenantNotice) {
    if (!confirm(`"${notice.title}" 공지를 지울까요? 세입자 포털에서도 사라집니다.`)) return;
    setMessage(null);
    try { await deleteTenantNotice(notice.id); await load(); }
    catch (error) { setMessage({ text: error instanceof Error ? error.message : '공지를 지우지 못했습니다.', error: true }); }
  }

  return (
    <div className="space-y-5">
      {backAction}
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900"><Megaphone className="h-6 w-6" aria-hidden="true" /> 세입자 공지</h1>
        <p className="mt-1 text-sm text-gray-600">단수·정전, 소독, 공용부 공사처럼 세입자가 알아야 할 내용을 올리면 세입자 포털에 표시되고, PC·휴대폰 알림을 켠 세입자에게 알림이 갑니다.</p>
      </div>

      {canWrite && (
        <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="new-notice-title">
          <h2 id="new-notice-title" className="font-bold text-gray-900">새 공지</h2>
          <form onSubmit={submit} className="space-y-3">
            <Field label="받는 세입자" required>
              <Select value={target} disabled={busy} onChange={(event) => setTarget(event.target.value)} hint="공지를 볼 세입자의 건물을 고르세요. 모든 건물을 고르면 회사의 모든 세입자에게 보입니다">
                {canWriteAll && <option value="">모든 건물</option>}
                {buildings.map((building) => <option key={building.id} value={building.id}>{building.name}</option>)}
              </Select>
            </Field>
            <Field label="제목" required>
              <Input required maxLength={100} value={title} disabled={busy} onChange={(event) => setTitle(event.target.value)} placeholder="예: 12월 5일 오전 단수 안내"
                hint="세입자가 목록에서 보는 제목입니다. 100자 이내로 적으세요" />
            </Field>
            <Field label="내용" required>
              <Textarea required rows={5} maxLength={4000} value={body} disabled={busy} onChange={(event) => setBody(event.target.value)}
                placeholder="예: 물탱크 청소로 12월 5일 오전 9시~12시 단수됩니다. 미리 물을 받아 두세요." hint="날짜, 시간, 세입자가 해야 할 일을 구체적으로 적으세요" />
            </Field>
            <Button type="submit" disabled={busy || !title.trim() || !body.trim() || (!canWriteAll && !target)}>{busy ? '올리는 중…' : '공지 올리기'}</Button>
          </form>
        </section>
      )}
      {message && <p role={message.error ? 'alert' : 'status'} className={`text-sm ${message.error ? 'text-red-700' : 'text-green-700'}`}>{message.text}</p>}

      <section className="space-y-2 rounded-2xl bg-white p-4 shadow-sm" aria-labelledby="notice-list-title">
        <h2 id="notice-list-title" className="font-bold text-gray-900">올린 공지 {notices ? `${notices.length}건` : ''}</h2>
        {loadError && <p role="alert" className="text-sm text-red-700">{loadError} <button type="button" className="underline" onClick={() => void load()}>다시 시도</button></p>}
        {!loadError && !notices && <p role="status" className="text-sm text-gray-500">불러오는 중…</p>}
        {notices?.length === 0 && <p className="text-sm text-gray-600">아직 올린 공지가 없습니다.</p>}
        <ul className="divide-y divide-gray-100">
          {notices?.map((notice) => (
            <li key={notice.id} className="py-1 text-sm">
              <div className="flex items-start justify-between gap-2">
                <details className="group min-w-0 flex-1">
                  <summary className="flex cursor-pointer list-none items-start justify-between gap-2 rounded-md py-2 pr-2 hover:bg-gray-50 [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0">
                      <span className="block break-words font-semibold text-gray-900">{notice.title}</span>
                      <span className="block text-xs text-gray-500">{nameOf(notice.building_id)} · {formatDate(todayISO(new Date(notice.created_at)))}</span>
                    </span>
                    <ChevronDown size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-gray-400 transition-transform group-open:rotate-180" />
                  </summary>
                  <p className="whitespace-pre-wrap break-words pb-2 text-gray-700">{notice.body}</p>
                </details>
                {canWrite && (notice.building_id ? true : canWriteAll) && (
                  <Button type="button" variant="ghost" className="!p-1.5" aria-label={`${notice.title} 공지 삭제`} onClick={() => void remove(notice)}>
                    <Trash2 size={15} aria-hidden="true" />
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
