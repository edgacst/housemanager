import writeXlsxFile, { type Cell, type SheetData } from 'write-excel-file/browser';
import type { operatingReport } from '@/lib/reporting';

export type OperatingWorkbookReport = ReturnType<typeof operatingReport>;

const heading = (value: string): Cell => ({ value, fontWeight: 'bold', backgroundColor: '#EAF1FA', textColor: '#172C45' });
const won = (value: number): Cell => ({ value, format: '#,##0' });
const date = (value: string): Cell => value
  ? { value: new Date(`${value}T00:00:00Z`), type: Date, format: 'yyyy-mm-dd' }
  : null;

export async function saveOperatingWorkbook(report: OperatingWorkbookReport, issuer: string, building: string, year: number, today: string) {
  const summary: SheetData = [
    [heading(`${year}년 임대 수납·지출 자료`)],
    ['작성 계정', issuer],
    ['건물 범위', building],
    ['작성일', date(today)],
    ['납부일 미입력 건수', report.undated],
    [],
    ['월', '실제 수납(원)', '지출(원)', '순수익(원)'].map(heading),
    ...report.months.map(({ month, income, expense }) => [month, won(income), won(expense), won(income - expense)]),
    [heading('합계'), won(report.income), won(report.expense), won(report.net)],
  ];
  const ledger: SheetData = [
    ['구분', '실제 일자', '납부 대상 월', '건물', '호실', '항목', '금액(원)', '메모', '확인 사항'].map(heading),
    ...report.rows.map((row) => [
      row.kind, date(row.date), row.period, row.building, row.room, row.category, won(row.amount), row.memo,
      row.date ? '' : '납부일 미입력',
    ]),
  ];
  const filenameIssuer = issuer.replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, ' ').slice(0, 100).trim();
  await writeXlsxFile([
    { sheet: '연간 요약', data: summary, columns: [{ width: 32 }, { width: 28 }, { width: 18 }, { width: 18 }] },
    { sheet: '수납·지출 상세', data: ledger, stickyRowsCount: 1,
      columns: [10, 15, 16, 27, 12, 18, 17, 32, 18].map((width) => ({ width })) },
  ]).toFile(`${filenameIssuer}_${year}_수납지출자료.xlsx`);
}
