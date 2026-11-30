import { useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { Button } from '@/components/forms';
import type { OperatingWorkbookReport } from '@/lib/operatingWorkbook';

export function OperatingWorkbookButton({ report, issuer, building, year, today }: {
  report: OperatingWorkbookReport | null;
  issuer: string;
  building: string;
  year: number;
  today: string;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function download() {
    if (!report || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const { saveOperatingWorkbook } = await import('@/lib/operatingWorkbook');
      await saveOperatingWorkbook(report, issuer, building, year, today);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1">
      <Button type="button" variant="secondary" disabled={!report || busy} onClick={() => void download()}>
        <FileSpreadsheet size={16} aria-hidden="true" /> {busy ? '엑셀 만드는 중…' : '수납·지출 엑셀'}
      </Button>
      {failed && <p role="alert" className="text-xs text-red-700">엑셀 파일을 저장하지 못했습니다.</p>}
    </div>
  );
}
