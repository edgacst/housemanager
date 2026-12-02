import { useEffect, useState, type ReactNode } from 'react';
import { CalendarCheck, ChevronLeft, ChevronRight, Home, MapPin, MessageSquare, Phone, Share2, X } from 'lucide-react';
import { unitUsageLabel } from '@/lib/buildings';
import { formatDate } from '@/lib/format';
import { fetchPublicListing, publicListingPhotoUrl, shortWon, type PublicListing } from '@/lib/listings';
import { buildingTypeLabel, type BuildingType } from '@/lib/types';

/** 공실 홍보 공개 페이지 (/rooms/<공개 번호>): 로그인 없이 누구나 본다. */
export function RoomListingPage({ publicId }: { publicId: string }) {
  const [listing, setListing] = useState<PublicListing | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [urls, setUrls] = useState<string[]>([]);
  const [current, setCurrent] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [shared, setShared] = useState('');

  useEffect(() => {
    let active = true;
    fetchPublicListing(publicId).then((data) => {
      if (!active) return;
      setListing(data);
      if (data) document.title = `${data.title} · 공실 안내`;
      Promise.all((data?.photos ?? []).map((id) => publicListingPhotoUrl(publicId, id).catch(() => ''))).then((list) => { if (active) setUrls(list.filter(Boolean)); });
    }).catch((loadError) => { if (active) setError(loadError instanceof Error ? loadError.message : '홍보 페이지를 불러오지 못했습니다.'); });
    return () => { active = false; };
  }, [publicId]);

  useEffect(() => {
    if (!zoom) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setZoom(false);
      if (event.key === 'ArrowRight') setCurrent((value) => (value + 1) % urls.length);
      if (event.key === 'ArrowLeft') setCurrent((value) => (value - 1 + urls.length) % urls.length);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom, urls.length]);

  async function share() {
    const url = window.location.href;
    try {
      if (navigator.share) { await navigator.share({ title: listing?.title, url }); return; }
      await navigator.clipboard.writeText(url);
      setShared('링크를 복사했습니다');
      window.setTimeout(() => setShared(''), 2000);
    } catch { /* 공유를 취소함 */ }
  }

  if (error) return <Shell><p role="alert" className="rounded-2xl bg-white p-6 text-sm text-red-700 shadow-sm">{error}</p></Shell>;
  if (listing === undefined) return <Shell><p role="status" className="p-6 text-sm text-gray-500">불러오는 중…</p></Shell>;
  if (listing === null) {
    return (
      <Shell>
        <div className="rounded-2xl bg-white p-8 text-center shadow-sm">
          <Home className="mx-auto h-10 w-10 text-gray-300" aria-hidden="true" />
          <h1 className="mt-3 text-lg font-bold text-gray-900">이 공실 안내는 더 이상 공개되지 않습니다</h1>
          <p className="mt-1 text-sm text-gray-600">계약이 끝났거나 임대인이 공개를 중지했습니다.</p>
        </div>
      </Shell>
    );
  }

  const facts = [
    listing.exclusive_area ? `전용 ${listing.exclusive_area}㎡ (${(listing.exclusive_area / 3.3058).toFixed(1)}평)` : '',
    listing.floor != null ? `${listing.floor}층${listing.floors_above ? ` / ${listing.floors_above}층` : ''}` : '',
    listing.rooms ? `방 ${listing.rooms}` : '',
    listing.bathrooms ? `욕실 ${listing.bathrooms}` : '',
    listing.usage ? unitUsageLabel(listing.usage as never) : '',
  ].filter(Boolean);
  const extras = [
    listing.has_elevator ? '엘리베이터' : '',
    listing.parking_spaces ? `주차 ${listing.parking_spaces}대` : '',
    listing.approved_on ? `${listing.approved_on.slice(0, 4)}년 준공` : '',
  ].filter(Boolean);
  const place = [listing.building_name, listing.room_number ? `${listing.room_number}호` : ''].filter(Boolean).join(' ');
  const phone = listing.contact_phone.replace(/[^0-9+]/g, '');

  return (
    <Shell company={listing.company}>
      <article className="overflow-hidden rounded-3xl bg-white shadow-sm">
        {urls.length > 0 ? (
          <div>
            <button type="button" className="relative block aspect-[4/3] w-full cursor-zoom-in bg-gray-100 sm:aspect-[16/9]" onClick={() => setZoom(true)} aria-label="사진 크게 보기">
              <img src={urls[current]} alt={`${listing.title} 사진 ${current + 1}`} className="h-full w-full object-cover" />
              <span className="absolute bottom-3 right-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-bold text-white">{current + 1} / {urls.length}</span>
            </button>
            {urls.length > 1 && (
              <div className="flex gap-2 overflow-x-auto p-3">
                {urls.map((url, index) => (
                  <button key={url} type="button" onClick={() => setCurrent(index)} aria-label={`사진 ${index + 1} 보기`}
                    className={`h-16 w-20 shrink-0 overflow-hidden rounded-lg border-2 ${index === current ? 'border-blue-600' : 'border-transparent opacity-70 hover:opacity-100'}`}>
                    <img src={url} alt="" className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : <div className="grid aspect-[16/7] place-items-center bg-gradient-to-br from-sky-50 to-emerald-50"><Home className="h-14 w-14 text-sky-300" aria-hidden="true" /></div>}

        <div className="space-y-5 p-5 sm:p-7">
          <div>
            <p className="flex flex-wrap items-center gap-2 text-sm text-gray-600">
              <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-bold text-sky-700">{buildingTypeLabel(listing.building_type as BuildingType)}</span>
              <span className="inline-flex items-center gap-1"><MapPin size={14} aria-hidden="true" /> {listing.address}{place ? ` · ${place}` : ''}</span>
            </p>
            <h1 className="mt-2 break-keep text-2xl font-extrabold tracking-tight text-gray-900 sm:text-3xl">{listing.title}</h1>
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-2xl bg-gray-50 p-4 text-center">
            <div><p className="text-xs text-gray-500">보증금</p><p className="mt-0.5 text-lg font-extrabold text-gray-900">{shortWon(listing.deposit)}</p></div>
            <div className="border-x border-gray-200"><p className="text-xs text-gray-500">{listing.monthly_rent ? '월세' : '임대 형태'}</p><p className="mt-0.5 text-lg font-extrabold text-blue-700">{listing.monthly_rent ? shortWon(listing.monthly_rent) : '전세'}</p></div>
            <div><p className="text-xs text-gray-500">관리비</p><p className="mt-0.5 text-lg font-extrabold text-gray-900">{listing.maintenance_fee ? shortWon(listing.maintenance_fee) : '없음'}</p></div>
          </div>

          <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700">
            <CalendarCheck size={17} aria-hidden="true" /> {listing.available_from ? `${formatDate(listing.available_from)}부터 입주 가능` : '입주일 협의'}
          </p>

          {(facts.length > 0 || extras.length > 0) && (
            <ul className="flex flex-wrap gap-2 text-sm">
              {[...facts, ...extras].map((fact) => <li key={fact} className="rounded-full border border-gray-200 px-3 py-1 text-gray-700">{fact}</li>)}
            </ul>
          )}

          {listing.description && <p className="whitespace-pre-wrap break-words rounded-2xl border border-gray-100 p-4 leading-7 text-gray-700">{listing.description}</p>}

          <div className="grid gap-2 sm:grid-cols-3">
            {phone && <a href={`tel:${phone}`} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 font-bold text-white hover:bg-blue-700"><Phone size={17} aria-hidden="true" /> 전화 문의</a>}
            {phone && <a href={`sms:${phone}`} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-blue-50 px-4 font-bold text-blue-700 hover:bg-blue-100"><MessageSquare size={17} aria-hidden="true" /> 문자 문의</a>}
            <button type="button" onClick={() => void share()} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-gray-200 px-4 font-bold text-gray-700 hover:bg-gray-50">
              <Share2 size={17} aria-hidden="true" /> {shared || '공유하기'}
            </button>
          </div>
          {listing.contact_phone && <p className="text-center text-sm text-gray-600">문의 {listing.company} · {listing.contact_phone}</p>}
        </div>
      </article>

      {zoom && urls.length > 0 && (
        <div role="dialog" aria-modal="true" aria-label="사진 크게 보기" className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4" onClick={() => setZoom(false)}>
          <img src={urls[current]} alt={`사진 ${current + 1}`} className="max-h-full max-w-full rounded-lg object-contain" onClick={(event) => event.stopPropagation()} />
          <button type="button" aria-label="닫기" className="absolute right-4 top-4 grid size-11 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25" onClick={() => setZoom(false)}><X size={22} aria-hidden="true" /></button>
          {urls.length > 1 && <>
            <button type="button" aria-label="이전 사진" className="absolute left-3 grid size-11 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25"
              onClick={(event) => { event.stopPropagation(); setCurrent((value) => (value - 1 + urls.length) % urls.length); }}><ChevronLeft size={24} aria-hidden="true" /></button>
            <button type="button" aria-label="다음 사진" className="absolute right-3 grid size-11 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25"
              onClick={(event) => { event.stopPropagation(); setCurrent((value) => (value + 1) % urls.length); }}><ChevronRight size={24} aria-hidden="true" /></button>
          </>}
        </div>
      )}
    </Shell>
  );
}

function Shell({ children, company }: { children: ReactNode; company?: string }) {
  return (
    <div className="min-h-screen bg-[#f3f6f8]">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <p className="truncate font-bold text-gray-900">{company ? `${company} 공실 안내` : '공실 안내'}</p>
          <a href="/" className="shrink-0 text-xs text-gray-500 hover:underline">하우스매니저</a>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6">{children}</main>
      <footer className="pb-8 text-center text-xs text-gray-400">이 페이지는 하우스매니저로 만든 공실 안내입니다.</footer>
    </div>
  );
}
