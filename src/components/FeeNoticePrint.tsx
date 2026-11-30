import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/forms';
import { formatBuildingRoom, formatDate, formatKRW, todayISO } from '@/lib/format';
import { feeNoticeTitle, feeNoticeTotals, formatReading, type FeeItem, type FeeNoticeDocument } from '@/lib/feeNotices';

export function FeeNoticePrintButton({ notices, label = '고지서 인쇄 / PDF', className, variant = 'secondary' }: {
  notices: FeeNoticeDocument[];
  label?: string;
  className?: string;
  variant?: 'primary' | 'secondary' | 'ghost';
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return <>
    <Button type="button" variant={variant} className={className} disabled={notices.length === 0} onClick={() => setOpen(true)}>
      <Printer size={17} aria-hidden="true" /> {label}
    </Button>
    {open && <FeeNoticePreview notices={notices} onClose={close} />}
  </>;
}

function FeeNoticePreview({ notices, onClose }: { notices: FeeNoticeDocument[]; onClose: () => void }) {
  const documentRef = useRef<HTMLElement>(null);
  const title = notices.length === 1
    ? `${feeNoticeTitle(notices[0].period_ym)} - ${notices[0].tenant_name}`
    : `${feeNoticeTitle(notices[0].period_ym)} ${notices.length}건`;

  useLayoutEffect(() => {
    const previousTitle = document.title;
    const previousScroll = window.scrollY;
    const previousFocus = document.activeElement;
    const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };

    document.title = title;
    document.body.classList.add('report-preview-open');
    window.scrollTo(0, 0);
    documentRef.current?.focus({ preventScroll: true });
    window.addEventListener('keydown', handleEscape);
    return () => {
      window.removeEventListener('keydown', handleEscape);
      document.body.classList.remove('report-preview-open');
      document.title = previousTitle;
      window.scrollTo(0, previousScroll);
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    };
  }, [onClose, title]);

  return createPortal(
    <div className="report-preview">
      <header className="report-preview-toolbar border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Button type="button" variant="ghost" onClick={onClose}><ArrowLeft size={17} aria-hidden="true" /> 돌아가기</Button>
          <Button type="button" onClick={() => window.print()}><Printer size={17} aria-hidden="true" /> 인쇄 / PDF 저장</Button>
        </div>
      </header>
      <main ref={documentRef} tabIndex={-1} aria-label={title}>
        {notices.map((notice) => <FeeNoticeSheet key={notice.payment_id} notice={notice} />)}
      </main>
    </div>,
    document.body,
  );
}

function SharedDetail({ item }: { item: FeeItem }) {
  if (item.building_total_amount === undefined) return null;
  return (
    <span className="fee-notice-meter">
      건물 전체 {formatKRW(item.building_total_amount)}
      {item.kind === 'equal' && item.share_count ? ` ÷ ${item.share_count}개 호실` : ''}
      {item.kind === 'area' && item.area !== undefined && item.total_area
        ? ` × 전용 ${formatReading(item.area)}㎡ / 전체 ${formatReading(item.total_area)}㎡ (${((item.area / item.total_area) * 100).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%)`
        : ''}
    </span>
  );
}

function MeterDetail({ item }: { item: FeeItem }) {
  const unit = item.unit ?? '';
  const share = item.building_total_amount ? (item.amount / item.building_total_amount) * 100 : null;
  return (
    <span className="fee-notice-meter">
      검침 {formatReading(item.previous_reading)} → {formatReading(item.current_reading)}{unit} · 사용 {formatReading(item.usage)}{unit}
      {item.building_total_amount !== undefined && <>
        <br />건물 전체 {formatKRW(item.building_total_amount)}
        {item.building_total_usage !== undefined && ` (${formatReading(item.building_total_usage)}${unit})`}
        {share !== null && ` 중 ${share.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}% 배분`}
      </>}
    </span>
  );
}

function FeeNoticeSheet({ notice }: { notice: FeeNoticeDocument }) {
  const { charged, outstanding, payable } = feeNoticeTotals(notice);
  const headingId = `fee-notice-${notice.payment_id}`;
  return (
    <article className="print-sheet fee-notice" aria-labelledby={headingId}>
      <header>
        <h1 id={headingId}>{feeNoticeTitle(notice.period_ym)}</h1>
        <p>{formatBuildingRoom(notice.building_name, notice.room_number)}</p>
        <p>임차인 {notice.tenant_name} 님 · 발행일 {formatDate(todayISO(new Date(notice.issued_at)))}</p>
      </header>

      <dl className="print-totals">
        <div><dt>납부하실 금액</dt><dd>{formatKRW(payable)}</dd></div>
        <div><dt>납부기한</dt><dd>{formatDate(notice.due_date)}</dd></div>
        {notice.payment_account && <div><dt>입금 계좌</dt><dd className="[overflow-wrap:anywhere]">{notice.payment_account}</dd></div>}
      </dl>

      <section>
        <h2>당월 청구 내역</h2>
        <div className="print-table-wrapper">
          <table>
            <thead><tr><th scope="col">항목</th><th scope="col" className="print-amount">금액</th></tr></thead>
            <tbody>
              <tr><td>월세</td><td className="print-amount">{formatKRW(notice.rent)}</td></tr>
              {notice.items.map((item, index) => (
                <tr key={index}>
                  <td>{item.label}{item.kind === 'metered' && <MeterDetail item={item} />}{(item.kind === 'equal' || item.kind === 'area') && <SharedDetail item={item} />}</td>
                  <td className="print-amount">{formatKRW(item.amount)}</td>
                </tr>
              ))}
              <tr><th scope="row">관리비 소계</th><td className="print-amount">{formatKRW(notice.fee_total)}</td></tr>
              <tr><th scope="row">당월 합계</th><td className="print-amount">{formatKRW(charged)}</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2>납부 금액 계산</h2>
        <div className="print-table-wrapper">
          <table>
            <tbody>
              <tr><td>당월 합계</td><td className="print-amount">{formatKRW(charged)}</td></tr>
              {notice.amount_paid > 0 && <tr><td>당월 입금액</td><td className="print-amount">−{formatKRW(notice.amount_paid)}</td></tr>}
              <tr><td>당월 남은 금액</td><td className="print-amount">{formatKRW(outstanding)}</td></tr>
              <tr><td>이전 미납액</td><td className="print-amount">{formatKRW(notice.previous_arrears)}</td></tr>
              <tr><th scope="row">납부하실 금액</th><td className="print-amount">{formatKRW(payable)}</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      {notice.memo && <p className="print-note whitespace-pre-line [overflow-wrap:anywhere]">{notice.memo}</p>}
      <p className="print-note">이전 미납액과 입금액은 출력일({formatDate(todayISO())}) 기준입니다.</p>
    </article>
  );
}
