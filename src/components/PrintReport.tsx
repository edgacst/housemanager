import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/forms';
import { useAuth } from '@/lib/auth';
import { reportIssuer } from '@/lib/reporting';

interface PrintTableData {
  title: string;
  columns: string[];
  rows: string[][];
  amounts: number[];
}

export interface PrintableReport {
  title: string;
  period: string;
  building: string;
  date: string;
  summary: { label: string; amount: string }[];
  note: string;
  tables: PrintTableData[];
}

export function PrintReportButton({ report, label = '보고서 인쇄 / PDF' }: { report: PrintableReport | null; label?: string }) {
  const [preview, setPreview] = useState<PrintableReport | null>(null);
  const closePreview = useCallback(() => setPreview(null), []);

  return <>
    <Button type="button" variant="secondary" disabled={!report} onClick={() => setPreview(report)}>
      <Printer size={17} aria-hidden="true" /> {label}
    </Button>
    {preview && <ReportPreview report={preview} onClose={closePreview} />}
  </>;
}

function ReportPreview({ report, onClose }: { report: PrintableReport; onClose: () => void }) {
  const { session } = useAuth();
  const issuer = reportIssuer(session?.user);
  const documentRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const previousTitle = document.title;
    const previousScroll = window.scrollY;
    const previousFocus = document.activeElement;
    const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };

    document.title = `${report.title} - ${report.period}`;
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
  }, [onClose, report.period, report.title]);

  return createPortal(
    <div className="report-preview">
      <header className="report-preview-toolbar border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Button type="button" variant="ghost" onClick={onClose}><ArrowLeft size={17} aria-hidden="true" /> 돌아가기</Button>
          <Button type="button" onClick={() => window.print()}><Printer size={17} aria-hidden="true" /> 인쇄 / PDF 저장</Button>
        </div>
      </header>
      <main className="print-sheet" ref={documentRef} tabIndex={-1} aria-labelledby="print-report-title">
        <header>
          <h1 id="print-report-title">{report.title}</h1>
          <p>{report.period} · {report.building}</p>
          <p className="[overflow-wrap:anywhere]">{issuer} · 작성일 {report.date}</p>
        </header>
        <dl className="print-totals">
          {report.summary.map(({ label, amount }) => <div key={label}><dt>{label}</dt><dd>{amount}</dd></div>)}
        </dl>
        <p className="print-note">{report.note}</p>
        {report.tables.map((table) => <PrintTable key={table.title} {...table} />)}
      </main>
    </div>,
    document.body,
  );
}

function PrintTable({ title, columns, rows, amounts }: PrintTableData) {
  return (
    <section>
      <h2>{title}</h2>
      <div className="print-table-wrapper">
        <table>
          <thead><tr>{columns.map((column, index) => <th key={column} scope="col" className={amounts.includes(index) ? 'print-amount' : undefined}>{column}</th>)}</tr></thead>
          <tbody>
            {rows.length ? rows.map((row, index) => <tr key={index}>{row.map((value, column) => <td key={column} className={amounts.includes(column) ? 'print-amount' : undefined}>{value}</td>)}</tr>)
              : <tr><td colSpan={columns.length}>표시할 내역이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
