import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Copy, ExternalLink, ImagePlus, Megaphone, Trash2 } from 'lucide-react';
import { Button, Field, Input, Select, Textarea } from '@/components/forms';
import { Modal } from '@/components/Modal';
import { useAuth } from '@/lib/auth';
import { formatBuildingRoom, formatDate } from '@/lib/format';
import { statusBadge } from '@/lib/statusTones';
import {
  LISTING_PHOTO_LIMIT, addListingPhoto, deleteListing, deleteListingPhoto, fetchListingUnits, listingUrl, ownerListingPhotoUrl, saveListing, shortWon,
  type ListingDraft, type ListingUnit,
} from '@/lib/listings';

const amount = (text: string) => Number(text.replace(/[^0-9]/g, '')) || 0;
const amountText = (value: number) => (value ? value.toLocaleString('ko-KR') : '');

/** 공실 홍보: 빈 호실의 사진과 조건으로 공개 페이지를 만들고 링크를 공유한다. (모든 요금제) */
export function VacancyListingsPage({ backAction }: { backAction: ReactNode }) {
  const [units, setUnits] = useState<ListingUnit[] | null>(null);
  const [error, setError] = useState('');
  const [onlyVacant, setOnlyVacant] = useState(true);
  const [editing, setEditing] = useState<ListingUnit | null>(null);
  const [copied, setCopied] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const list = await fetchListingUnits();
      setUnits(list);
      setEditing((current) => current && (list.find((unit) => unit.unit_id === current.unit_id) ?? null));
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : '호실 목록을 불러오지 못했습니다.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function copy(publicId: string) {
    try {
      await navigator.clipboard.writeText(listingUrl(publicId));
      setCopied(publicId);
      window.setTimeout(() => setCopied(''), 2000);
    } catch { window.prompt('아래 주소를 복사해 공유하세요.', listingUrl(publicId)); }
  }

  // 자가 사용 호실은 홍보 대상이 아니다 (이미 만든 홍보가 있으면 보여 준다)
  const shown = (units ?? []).filter((unit) => (!unit.owner_use || unit.listing) && (!onlyVacant || unit.vacant || unit.listing));
  const openCount = (units ?? []).filter((unit) => unit.listing?.status === 'open').length;

  return (
    <div className="space-y-5">
      {backAction}
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900"><Megaphone className="h-6 w-6" aria-hidden="true" /> 공실 홍보</h1>
        <p className="mt-1 text-sm text-gray-600">빈 호실의 사진과 보증금·월세, 입주 가능일을 적으면 누구나 볼 수 있는 홍보 페이지가 만들어집니다. 링크를 복사해 문자·카카오톡·부동산에 보내세요.</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-700">공개 중인 홍보 <strong>{openCount}</strong>건</p>
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={onlyVacant} onChange={(event) => setOnlyVacant(event.target.checked)} />
          공실과 홍보 중인 호실만 보기
        </label>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error} <button type="button" className="underline" onClick={() => void load()}>다시 시도</button></p>}
      {!error && !units && <p role="status" className="text-sm text-gray-500">불러오는 중…</p>}
      {units && shown.length === 0 && <p className="rounded-2xl bg-white p-5 text-sm text-gray-600 shadow-sm">지금은 공실이 없습니다. 위 선택을 끄면 모든 호실에 미리 홍보 페이지를 만들 수 있습니다.</p>}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((unit) => {
          const listing = unit.listing;
          return (
            <li key={unit.unit_id} className="flex flex-col rounded-2xl bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-bold text-gray-900">{formatBuildingRoom(unit.building_name, unit.room_number)}</p>
                  <p className="text-xs text-gray-500">
                    {[unit.floor != null ? `${unit.floor}층` : '', unit.exclusive_area ? `${unit.exclusive_area}㎡` : '', unit.rooms ? `방 ${unit.rooms}` : ''].filter(Boolean).join(' · ') || '호실 정보 없음'}
                  </p>
                </div>
                <span className={statusBadge(unit.owner_use ? 'owner_use' : unit.vacant ? 'vacant' : 'active')}>{unit.owner_use ? '자가 사용' : unit.vacant ? '공실' : '임대 중'}</span>
              </div>
              {listing ? (
                <div className="mt-3 flex-1 rounded-xl bg-gray-50 p-3 text-sm">
                  <p className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold text-gray-900">{listing.title}</span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${listing.status === 'open' ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-200 text-gray-600'}`}>{listing.status === 'open' ? '공개 중' : '공개 중지'}</span>
                  </p>
                  <p className="mt-1 text-gray-700">보증금 {shortWon(listing.deposit)} · 월세 {shortWon(listing.monthly_rent)}</p>
                  <p className="text-xs text-gray-500">사진 {listing.photos.length}장 · {listing.available_from ? `${formatDate(listing.available_from)} 입주 가능` : '입주일 협의'}</p>
                </div>
              ) : <p className="mt-3 flex-1 text-sm text-gray-500">아직 홍보 페이지가 없습니다.</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {unit.can_manage && <Button type="button" variant={listing ? 'secondary' : 'primary'} className="!px-3 !py-2 text-sm" onClick={() => setEditing(unit)}>{listing ? '수정' : '홍보 페이지 만들기'}</Button>}
                {listing?.status === 'open' && <>
                  <Button type="button" variant="ghost" className="!px-3 !py-2 text-sm" onClick={() => void copy(listing.public_id)}><Copy size={15} aria-hidden="true" /> {copied === listing.public_id ? '복사했습니다' : '링크 복사'}</Button>
                  <a href={`/rooms/${listing.public_id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50"><ExternalLink size={15} aria-hidden="true" /> 열기</a>
                </>}
              </div>
            </li>
          );
        })}
      </ul>
      {editing && <ListingEditor unit={editing} onClose={() => setEditing(null)} onChanged={load} />}
    </div>
  );
}

function ListingEditor({ unit, onClose, onChanged }: { unit: ListingUnit; onClose: () => void; onChanged: () => Promise<void> }) {
  const { session } = useAuth();
  const saved = unit.listing;
  const [draft, setDraft] = useState<ListingDraft>(() => ({
    title: saved?.title ?? `${unit.building_name} ${unit.room_number}호`,
    deposit: saved?.deposit ?? 0, monthlyRent: saved?.monthly_rent ?? 0, maintenanceFee: saved?.maintenance_fee ?? 0,
    availableFrom: saved?.available_from ?? '', description: saved?.description ?? '',
    contactPhone: saved?.contact_phone ?? String(session?.user.user_metadata?.contact_phone ?? ''),
    showFullAddress: saved?.show_full_address ?? false, status: saved?.status ?? 'open',
  }));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    const urls: string[] = [];
    for (const id of saved?.photos ?? []) {
      if (photoUrls[id]) continue;
      ownerListingPhotoUrl(id).then((url) => {
        urls.push(url);
        if (active) setPhotoUrls((current) => ({ ...current, [id]: url }));
      }).catch(() => undefined);
    }
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved?.photos.join(',')]);

  async function act(task: () => Promise<void>, done: string) {
    setBusy(true);
    setMessage(null);
    try { await task(); await onChanged(); setMessage({ text: done, error: false }); }
    catch (error) { setMessage({ text: error instanceof Error ? error.message : '처리하지 못했습니다.', error: true }); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void act(async () => { await saveListing(unit.unit_id, draft); }, draft.status === 'open' ? '저장했습니다. 링크를 복사해 공유하세요.' : '저장했습니다. 공개 중지 상태라 링크로 볼 수 없습니다.');
  }

  async function addPhotos(files: File[]) {
    const room = LISTING_PHOTO_LIMIT - (saved?.photos.length ?? 0);
    if (files.length > room) { setMessage({ text: `사진은 ${LISTING_PHOTO_LIMIT}장까지 올릴 수 있습니다. (${room}장 더 가능)`, error: true }); return; }
    await act(async () => { for (const file of files) await addListingPhoto(unit.unit_id, file); }, `사진 ${files.length}장을 올렸습니다.`);
  }

  return (
    <Modal open title={`공실 홍보 · ${formatBuildingRoom(unit.building_name, unit.room_number)}`} onClose={() => { if (!busy) onClose(); }}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="제목" required>
          <Input required maxLength={80} value={draft.title} disabled={busy} onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            hint="예: 역세권 채광 좋은 투룸, 리모델링 완료 1층 상가" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="보증금"><Input inputMode="numeric" suffix="원" value={amountText(draft.deposit)} disabled={busy} onChange={(event) => setDraft({ ...draft, deposit: amount(event.target.value) })} /></Field>
          <Field label="월세"><Input inputMode="numeric" suffix="원" value={amountText(draft.monthlyRent)} disabled={busy} onChange={(event) => setDraft({ ...draft, monthlyRent: amount(event.target.value) })} hint="전세는 0으로 두세요" /></Field>
          <Field label="관리비"><Input inputMode="numeric" suffix="원" value={amountText(draft.maintenanceFee)} disabled={busy} onChange={(event) => setDraft({ ...draft, maintenanceFee: amount(event.target.value) })} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="입주 가능일"><Input type="date" value={draft.availableFrom} disabled={busy} onChange={(event) => setDraft({ ...draft, availableFrom: event.target.value })} hint="비우면 '입주일 협의'로 보입니다" /></Field>
          <Field label="문의 연락처"><Input type="tel" maxLength={30} value={draft.contactPhone} disabled={busy} onChange={(event) => setDraft({ ...draft, contactPhone: event.target.value })} hint="홍보 페이지의 전화 걸기 버튼에 쓰입니다" /></Field>
        </div>
        <Field label="소개">
          <Textarea rows={4} maxLength={2000} value={draft.description} disabled={busy} onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            placeholder="예: 지하철역 도보 5분, 2025년 리모델링, 풀옵션(에어컨·세탁기·냉장고), 반려동물 협의" />
        </Field>
        <label className="flex items-start gap-2 text-sm text-gray-800">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-blue-600" checked={draft.showFullAddress} disabled={busy} onChange={(event) => setDraft({ ...draft, showFullAddress: event.target.checked })} />
          <span>전체 주소와 건물 이름·호수 공개 <span className="block text-xs text-gray-500">끄면 "서울 마포구 ○○동"처럼 동네까지만 보입니다</span></span>
        </label>
        <Field label="공개 상태">
          <Select value={draft.status} disabled={busy} onChange={(event) => setDraft({ ...draft, status: event.target.value as ListingDraft['status'] })}>
            <option value="open">공개 (링크로 누구나 볼 수 있음)</option>
            <option value="closed">공개 중지 (계약되면 이걸로 바꾸세요)</option>
          </Select>
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>{busy ? '처리 중…' : '저장'}</Button>
          {saved && <Button type="button" variant="ghost" disabled={busy} onClick={() => { if (confirm('홍보 페이지와 사진을 모두 지울까요?')) void act(async () => { await deleteListing(unit.unit_id); onClose(); }, '지웠습니다.'); }}>홍보 페이지 삭제</Button>}
        </div>
      </form>

      <section className="mt-5 space-y-2 border-t border-gray-100 pt-4" aria-labelledby="listing-photos-title">
        <h3 id="listing-photos-title" className="text-sm font-bold text-gray-900">사진 {saved?.photos.length ?? 0} / {LISTING_PHOTO_LIMIT}장</h3>
        {!saved && <p className="text-xs text-gray-500">먼저 저장하면 사진을 올릴 수 있습니다.</p>}
        {saved && (
          <>
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {saved.photos.map((id, index) => (
                <li key={id} className="relative aspect-[4/3] overflow-hidden rounded-lg bg-gray-100">
                  {photoUrls[id] && <img src={photoUrls[id]} alt={`사진 ${index + 1}`} className="h-full w-full object-cover" />}
                  {index === 0 && <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[0.65rem] font-bold text-white">대표</span>}
                  <button type="button" disabled={busy} aria-label={`사진 ${index + 1} 삭제`}
                    className="absolute right-1 top-1 grid size-7 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80"
                    onClick={() => void act(async () => { await deleteListingPhoto(id); }, '사진을 지웠습니다.')}>
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {saved.photos.length < LISTING_PHOTO_LIMIT && (
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50">
                <ImagePlus size={16} aria-hidden="true" /> 사진 올리기 (자동으로 줄여서 저장)
                <input type="file" accept=".jpg,.jpeg,.png" multiple className="sr-only" disabled={busy}
                  onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ''; if (files.length) void addPhotos(files); }} />
              </label>
            )}
          </>
        )}
      </section>
      {message && <p role={message.error ? 'alert' : 'status'} className={`mt-3 text-sm ${message.error ? 'text-red-700' : 'text-green-700'}`}>{message.text}</p>}
    </Modal>
  );
}
