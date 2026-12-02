import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Building2, ChevronDown, Download, LogOut } from 'lucide-react';
import { Button, Field, Input, Select, Textarea } from '@/components/forms';
import { DeviceNotifications } from '@/components/DeviceNotifications';
import { FeeNoticePrintButton } from '@/components/FeeNoticePrint';
import { feeNoticeTitle, feeNoticeTotals, fetchTenantFeeNotices, type FeeNoticeDocument } from '@/lib/feeNotices';
import { expectedMonthly, monthlyDueDate, receivedAmount } from '@/lib/billing';
import { contractCoversMonth, contractTermsAt } from '@/lib/contracts';
import { downloadContractFile, type ContractFileMetadata } from '@/lib/contractFiles';
import { signOutWithDevicePush } from '@/lib/devicePush';
import { formatDate, formatKRW, todayISO } from '@/lib/format';
import { portalPaths } from '@/lib/portalEntry';
import { supabase } from '@/lib/supabase';
import { repairStatuses, type PortalContract } from '@/lib/tenantPortal';
import { REPAIR_PHOTO_LIMIT, checkFiles, repairPhotos } from '@/lib/attachments';
import { RepairPhotos } from '@/components/Attachments';
import { ChatBox } from '@/components/ChatBox';
import type { DeviceNoticeKind } from '@/lib/devicePush';

/** 세입자 포털의 알림 → 이동할 칸 (제목의 id). 문의 답장은 계약마다 있으므로 첫 대화창으로 간다. */
const tenantNoticeTarget: Partial<Record<DeviceNoticeKind, string>> = {
  invoice: 'tenant-fee-notices', arrears: 'tenant-payments', payment: 'tenant-payments', repair_updated: 'tenant-repairs',
  notice: 'landlord-notices-title', owner_message: 'ask-',
};

function scrollToNotice(kind: DeviceNoticeKind) {
  const id = tenantNoticeTarget[kind];
  if (!id) return;
  const element = id.endsWith('-') ? document.querySelector<HTMLElement>(`[id^="${id}"]`) : document.getElementById(id);
  window.setTimeout(() => element?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
}
import { paymentStatusKey, repairStatusKey, statusBadge } from '@/lib/statusTones';
import { fetchPortalNotices, type TenantPortalNotice } from '@/lib/tenantNotices';

const paymentLabels = { paid: '완납', partial: '일부 납부', unpaid: '미납' };

export function TenantPortal({ showLandlordLink, managed, onContractLinked }: {
  showLandlordLink: boolean;
  managed: boolean;
  onContractLinked: () => void;
}) {
  const [contracts, setContracts] = useState<PortalContract[] | null>(null);
  const [selected, setSelected] = useState('');
  const [invite, setInvite] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('invite')?.trim() ?? '');
  const [loadingError, setLoadingError] = useState('');
  const [inviteError, setInviteError] = useState('');
  const [claiming, setClaiming] = useState(false);

  const load = useCallback(async () => {
    setLoadingError('');
    const { data, error } = await supabase.rpc('tenant_portal_overview');
    if (error) {
      setContracts(null);
      setLoadingError('계약과 납부 내역을 불러오지 못했습니다.');
      return;
    }
    setContracts(data as PortalContract[]);
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    function syncInvite() {
      setInvite(new URLSearchParams(window.location.hash.slice(1)).get('invite')?.trim() ?? '');
      setInviteError('');
    }
    window.addEventListener('hashchange', syncInvite);
    return () => window.removeEventListener('hashchange', syncInvite);
  }, []);

  async function acceptInvite() {
    if (!invite || claiming) return;
    setClaiming(true);
    setInviteError('');
    const { error } = await supabase.rpc('claim_tenant_portal_invite', { p_code: invite });
    setClaiming(false);
    if (error) {
      setInviteError(error.code === 'P0001' ? error.message : '계약을 연결하지 못했습니다. 다시 시도해 주세요.');
      return;
    }
    setInvite('');
    history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    onContractLinked();
  }

  const contract = contracts?.find((item) => item.id === selected) ?? contracts?.[0];
  const terms = contract ? contractTermsAt(contract, todayISO()) : null;
  const hasInvite = !managed && Boolean(invite);

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-blue-100 bg-white">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <h1 className="flex items-center gap-2 text-lg font-bold text-blue-900"><Building2 className="h-5 w-5" /> 하우스매니저 세입자 포털</h1>
          <div className="flex flex-wrap items-center gap-2">
            {showLandlordLink && <a href={portalPaths.landlord} className="text-sm font-medium text-blue-700 hover:underline">임대인 화면</a>}
            <a href="/notices" className="text-sm font-medium text-blue-700 hover:underline">공지사항</a>
            <DeviceNotifications onOpen={scrollToNotice} opensSomewhere={(kind) => Boolean(tenantNoticeTarget[kind])} />
            <Button variant="ghost" onClick={signOutWithDevicePush}><LogOut className="h-4 w-4" /> 로그아웃</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-6">
        {hasInvite && <section data-tone="blue" className="tinted-card space-y-3 rounded-2xl p-5 shadow-sm">
          <h2 className="font-bold text-gray-900">임대인 초대</h2>
          <Button type="button" onClick={acceptInvite} disabled={claiming}>{claiming ? '수락 중…' : '초대 수락'}</Button>
          {inviteError && <p role="alert" className="text-sm text-red-700">{inviteError}</p>}
        </section>}

        {loadingError && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{loadingError} <button type="button" onClick={load} className="font-semibold underline">다시 불러오기</button></p>}
        {!loadingError && contracts === null && <p role="status" className="text-sm text-gray-600">계약을 불러오는 중입니다.</p>}
        {!hasInvite && contracts?.length === 0 && <p data-tone="slate" className="tinted-card rounded-xl p-5 text-sm text-gray-600">{managed ? '연결된 계약이 없습니다. 임대인에게 계정 상태를 확인해 주세요.' : '연결된 계약이 없습니다. 임대인에게 세입자 계정 발급을 요청해 주세요.'}</p>}
        {contract && terms && (
          <>
            {contracts && contracts.length > 1 && (
              <Field label="확인할 계약">
                <Select value={contract.id} onChange={(event) => setSelected(event.target.value)}>
                  {contracts.map((item) => <option key={item.id} value={item.id}>{item.building_name} {item.room_number}호 · {formatDate(item.start_date)}</option>)}
                </Select>
              </Field>
            )}
            <section data-tone="indigo" className="tinted-card rounded-2xl p-5 shadow-sm">
              <h2 className="text-xl font-bold text-gray-900">{contract.building_name} {contract.room_number}호</h2>
              <p className="mt-1 text-sm text-gray-600">계약 기간 {formatDate(contract.start_date)} ~ {formatDate(contract.end_date)}</p>
              <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                {[
                  ['보증금', formatKRW(terms.deposit), 'violet'], ['월세', formatKRW(terms.monthly_rent), 'sky'],
                  ['관리비', formatKRW(terms.maintenance_fee), 'teal'], ['납부일', `매월 ${contract.payment_day}일`, 'gold'],
                ].map(([label, value, tone]) => (
                  <div key={label} data-tone={tone} className="tinted-card rounded-xl p-3">
                    <dt className="tint-accent">{label}</dt><dd className="mt-1 font-semibold text-gray-900">{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
            <TenantLandlordNotices />
            <TenantContractFiles key={`files-${contract.id}`} contractId={contract.id} />
            <TenantFeeNotices key={`notices-${contract.id}`} contractId={contract.id} />
            <TenantPayments contract={contract} />
            <TenantRepairs key={`repairs-${contract.id}`} contract={contract} onSaved={load} />
            <section data-tone="sky" className="tinted-card space-y-2 rounded-2xl p-4 shadow-sm" aria-labelledby={`ask-${contract.id}`}>
              <h2 id={`ask-${contract.id}`} className="font-bold text-gray-900">임대인에게 문의</h2>
              <p className="text-xs text-gray-600">계약·납부·생활 관련 궁금한 점을 남기면 임대인이 답해 드립니다. 고장 수리는 위의 수리 요청을 이용해 주세요.</p>
              <ChatBox key={`chat-${contract.id}`} contractId={contract.id} as="tenant" canSend otherName="임대인" />
            </section>
          </>
        )}
      </main>
    </div>
  );
}

function TenantContractFiles({ contractId }: { contractId: string }) {
  const [files, setFiles] = useState<ContractFileMetadata[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const { data, error } = await supabase.rpc('tenant_list_contract_files', { p_contract_id: contractId })
        .abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      const list = Array.isArray(data) ? data as ContractFileMetadata[] : null;
      setFiles(list);
      setLoadError(Boolean(error) || list === null);
    }
    const refresh = () => setRevision((current) => current + 1);
    void load();
    window.addEventListener('focus', refresh);
    return () => {
      controller.abort();
      window.removeEventListener('focus', refresh);
    };
  }, [contractId, revision]);

  async function download(file: ContractFileMetadata) {
    if (busy) return;
    setBusy(file.id);
    setDownloadError('');
    try {
      await downloadContractFile(file, 'tenant');
    } catch (error) {
      const forbidden = typeof error === 'object' && error !== null && 'code' in error && error.code === '42501';
      setDownloadError(forbidden ? '계약서 공유가 해제되었거나 접근 권한이 변경되었습니다.' : '계약서를 다운로드하지 못했습니다. 다시 시도해 주세요.');
      if (forbidden) setRevision((current) => current + 1);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section data-tone="violet" className="tinted-card space-y-3 rounded-2xl p-5 shadow-sm">
      <h2 className="font-bold text-gray-900">공유된 계약서</h2>
      {downloadError && <p role="alert" className="text-sm text-red-700">{downloadError}</p>}
      {loadError ? (
        <p role="alert" className="text-sm text-red-700">계약서 목록을 불러오지 못했습니다. <button type="button" className="font-semibold underline"
          onClick={() => { setLoadError(false); setRevision((current) => current + 1); }}>다시 시도</button></p>
      ) : files === null ? (
        <p role="status" className="text-sm text-gray-600">계약서를 불러오는 중입니다.</p>
      ) : files.length === 0 ? (
        <p className="text-sm text-gray-600">공유된 계약서가 없습니다.</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {files.map((file) => <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0 flex-1 basis-40">
              <p className="break-words text-sm font-semibold text-gray-900">{file.file_name}</p>
              <p className="text-xs text-gray-600">버전 {file.version} · {formatDate(todayISO(new Date(file.created_at)))}</p>
            </div>
            <Button type="button" variant="secondary" className="!px-3 !py-2 text-xs" disabled={busy !== null}
              aria-label={`버전 ${file.version} 계약서 다운로드`} onClick={() => void download(file)}>
              <Download aria-hidden="true" size={15} /> {busy === file.id ? '받는 중…' : '다운로드'}
            </Button>
          </li>)}
        </ul>
      )}
    </section>
  );
}

/** 임대인이 올린 공지 (최근 30건). 처음에는 최근 3건을 펼쳐 보여 준다. */
function TenantLandlordNotices() {
  const [notices, setNotices] = useState<TenantPortalNotice[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    let active = true;
    fetchPortalNotices().then((rows) => { if (active) setNotices(rows); }).catch(() => { if (active) setNotices([]); });
    return () => { active = false; };
  }, []);
  if (!notices?.length) return null;
  const visible = showAll ? notices : notices.slice(0, 3);
  return (
    <section data-tone="sky" className="tinted-card space-y-3 rounded-2xl p-5 shadow-sm" aria-labelledby="landlord-notices-title">
      <h2 id="landlord-notices-title" className="font-bold text-gray-900">임대인 공지</h2>
      <ul className="space-y-2">
        {visible.map((notice) => (
          <li key={notice.id} className="rounded-xl border border-gray-200 bg-white text-sm">
            {/* 제목만 보이고, 누르면 내용이 펼쳐진다. */}
            <details className="group">
              <summary className="flex cursor-pointer list-none items-start justify-between gap-2 p-3 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0">
                  <span className="block break-words font-semibold text-gray-900">{notice.title}</span>
                  <span className="mt-0.5 block text-xs text-gray-500">{notice.company}{notice.building_name ? ` · ${notice.building_name}` : ''} · {formatDate(todayISO(new Date(notice.created_at)))}</span>
                </span>
                <ChevronDown size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-gray-400 transition-transform group-open:rotate-180" />
              </summary>
              <p className="whitespace-pre-wrap break-words border-t border-gray-100 px-3 pb-3 pt-2 text-gray-700">{notice.body}</p>
            </details>
          </li>
        ))}
      </ul>
      {notices.length > 3 && (
        <button type="button" className="text-sm font-semibold text-blue-700 hover:underline" onClick={() => setShowAll((value) => !value)}>
          {showAll ? '접기' : `이전 공지 ${notices.length - 3}건 더 보기`}
        </button>
      )}
    </section>
  );
}

function TenantFeeNotices({ contractId }: { contractId: string }) {
  const [notices, setNotices] = useState<FeeNoticeDocument[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    fetchTenantFeeNotices()
      .then((rows) => { if (active) setNotices(rows.filter((notice) => notice.contract_id === contractId)); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [contractId]);

  if (error) return <p role="alert" className="text-sm text-red-600">관리비 고지서를 불러오지 못했습니다.</p>;
  if (!notices?.length) return null;
  const [latest, ...older] = notices;
  const { payable } = feeNoticeTotals(latest);

  return (
    <section data-tone="indigo" className="tinted-card rounded-2xl p-5 shadow-sm" aria-labelledby="tenant-fee-notices">
      <h2 id="tenant-fee-notices" className="font-bold text-gray-900">관리비 고지서</h2>
      <div className="my-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-indigo-50 p-3 text-sm text-indigo-950">
        <span>{feeNoticeTitle(latest.period_ym)} · 납부기한 {formatDate(latest.due_date)} · 납부하실 금액 <strong>{formatKRW(payable)}</strong></span>
        <FeeNoticePrintButton notices={[latest]} label="고지서 보기 / 인쇄" className="!px-3 !py-2 text-xs" />
      </div>
      {older.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold text-indigo-900">지난 고지서 {older.length}건</summary>
          <ul className="mt-2 divide-y divide-gray-100">
            {older.map((notice) => (
              <li key={notice.payment_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{feeNoticeTitle(notice.period_ym)} · {formatKRW(notice.rent + notice.fee_total)}</span>
                <FeeNoticePrintButton notices={[notice]} label="보기" variant="ghost" className="!px-3 !py-1.5 text-xs" />
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function TenantPayments({ contract }: { contract: PortalContract }) {
  const today = todayISO();
  const ym = today.slice(0, 7);
  const thisMonth = contract.status === 'active' && contractCoversMonth(contract, ym);
  const payment = contract.payments.find((item) => item.period_ym === ym) ?? null;
  const remaining = payment?.status === 'paid' ? 0 : Math.max(0, expectedMonthly(contract, payment, ym) - receivedAmount(payment));
  const dueDate = monthlyDueDate(contract, ym, payment);
  const invoices = contract.payments.filter((item) => item.invoice_issued_at && item.invoice_due_date);

  return (
    <section data-tone="sky" className="tinted-card rounded-2xl p-5 shadow-sm">
      <h2 id="tenant-payments" className="scroll-mt-20 font-bold text-gray-900">월세 납부 내역</h2>
      {(thisMonth || payment?.invoice_issued_at) && <p className="my-3 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">이번 달 납부일 {formatDate(dueDate)} · {remaining === 0 ? '납부할 잔액 없음' : `${dueDate < today ? '미납' : '남은 금액'} ${formatKRW(remaining)}`}</p>}
      {invoices.length > 0 && (
        <details className="my-3 rounded-xl border border-blue-100 p-3 text-sm">
          <summary className="cursor-pointer font-semibold text-blue-900">발행된 월별 청구서 {invoices.length}건</summary>
          <ul className="mt-2 divide-y divide-gray-100">
            {invoices.map((item) => (
              <li key={item.period_ym} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{item.period_ym} · 납부기한 {formatDate(item.invoice_due_date ?? '')}</span>
                <strong>{formatKRW(expectedMonthly(contract, item))}</strong>
              </li>
            ))}
          </ul>
        </details>
      )}
      {contract.payments.length === 0 ? <p className="mt-3 text-sm text-gray-600">등록된 납부 기록이 없습니다.</p> : (
        <table className="mt-3 w-full text-left text-sm">
          <thead className="border-b text-gray-600"><tr><th className="py-2">납부 월</th><th>상태</th><th>납부액</th><th>최근 입금일</th></tr></thead>
          <tbody className="divide-y divide-gray-100">
            {contract.payments.map((item) => <tr key={item.period_ym}><td className="py-2">{item.period_ym}</td><td><span className={statusBadge(paymentStatusKey(item.status))}>{paymentLabels[item.status]}</span></td><td>{formatKRW(receivedAmount(item))}</td><td>{item.paid_at ? formatDate(item.paid_at) : '–'}</td></tr>)}
          </tbody>
        </table>
      )}
    </section>
  );
}

function TenantRepairs({ contract, onSaved }: { contract: PortalContract; onSaved: () => Promise<void> }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const [photoInput, setPhotoInput] = useState(0);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSaved('');
    if (!title.trim() || !description.trim()) {
      setError('제목과 수리 내용을 입력해 주세요.');
      return;
    }
    const photoProblem = checkFiles(photos, REPAIR_PHOTO_LIMIT, 0, true);
    if (photoProblem) {
      setError(photoProblem);
      return;
    }
    setBusy(true);
    const { data, error } = await supabase.rpc('tenant_request_repair', { p_contract_id: contract.id, p_title: title.trim(), p_description: description.trim() });
    if (error || typeof data !== 'string') {
      setError(error?.code === '42501' ? '현재 거주 중인 연결된 계약에서 수리를 요청할 수 있습니다.' : '수리 요청을 등록하지 못했습니다.');
    } else {
      let photoError = '';
      for (const photo of photos) {
        try { await repairPhotos.upload(data, photo); }
        catch (uploadError) { photoError = uploadError instanceof Error ? uploadError.message : '사진을 올리지 못했습니다.'; break; }
      }
      setTitle('');
      setDescription('');
      setPhotos([]);
      setPhotoInput((value) => value + 1);
      setSaved(photoError ? '' : photos.length ? `수리 요청과 사진 ${photos.length}장을 접수했습니다.` : '수리 요청을 접수했습니다.');
      if (photoError) setError(`수리 요청은 접수했지만 사진을 모두 올리지 못했습니다. ${photoError}`);
      await onSaved();
    }
    setBusy(false);
  }

  return (
    <section data-tone="orange" className="tinted-card space-y-3 rounded-2xl p-5 shadow-sm">
      <h2 id="tenant-repairs" className="scroll-mt-20 font-bold text-gray-900">수리 요청</h2>
      {contract.can_request_repair && (
        <form onSubmit={submit} className="space-y-3">
          <Field label="제목" required><Input required maxLength={100} value={title} onChange={(event) => setTitle(event.target.value)} /></Field>
          <Field label="수리 내용" required><Textarea required maxLength={2000} rows={3} value={description} onChange={(event) => setDescription(event.target.value)} /></Field>
          <Field label={`사진 첨부 (선택 · ${REPAIR_PHOTO_LIMIT.label})`}>
            <Input key={photoInput} type="file" multiple accept={REPAIR_PHOTO_LIMIT.accept} disabled={busy}
              hint="고장 난 곳을 찍은 사진을 붙이면 임대인이 상황을 빨리 파악할 수 있습니다"
              onChange={(event) => { setError(''); setPhotos(Array.from(event.target.files ?? [])); }} />
          </Field>
          <Button type="submit" disabled={busy}>{busy ? '접수 중…' : '수리 요청 등록'}</Button>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {saved && <p role="status" className="text-sm text-green-700">{saved}</p>}
        </form>
      )}
      {contract.repairs.length === 0 ? <p className="text-sm text-gray-600">등록된 수리 요청이 없습니다.</p> : (
        <ul className="space-y-2">
          {contract.repairs.map((repair) => (
            <li key={repair.id} className="rounded-xl border border-gray-200 p-3 text-sm">
              <p className="flex items-start justify-between gap-2 font-semibold"><span className="break-all">{repair.title}</span><span className={statusBadge(repairStatusKey(repair.status))}>{repairStatuses[repair.status]}</span></p>
              <p className="mt-1 whitespace-pre-wrap break-words text-gray-600">{repair.description}</p>
              <p className="mt-1 text-xs text-gray-500">{formatDate(todayISO(new Date(repair.created_at)))}</p>
              <div className="mt-1"><RepairPhotos repairId={repair.id} /></div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
