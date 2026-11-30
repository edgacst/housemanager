import { PrintReportButton, type PrintableReport } from '@/components/PrintReport';
import { formatDate, formatKRW } from '@/lib/format';
import type { DatedReceipt } from '@/lib/renterQueries';

export function ReceiptPrintButton({ receipt, tenantName, location, today }: {
  receipt: DatedReceipt;
  tenantName: string;
  location: string;
  today: string;
}) {
  const report: PrintableReport = {
    title: '임대료 납부 확인서',
    period: `납부 대상 ${receipt.period_ym.replace('-', '년 ')}월`,
    building: location,
    date: formatDate(today),
    summary: [
      { label: '계약상 임차인', amount: tenantName },
      { label: '입금일', amount: formatDate(receipt.paid_at) },
      { label: '입금액', amount: formatKRW(receipt.amount_paid) },
    ],
    note: '표시된 계약에 등록된 위 입금 1건을 확인합니다.',
    tables: [],
  };
  return <PrintReportButton report={report} label="납부 확인서" />;
}
