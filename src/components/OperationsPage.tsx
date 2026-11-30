import { useState } from 'react';
import { ReceiptText } from 'lucide-react';
import { AnnualOperatingReport } from '@/components/AnnualOperatingReport';
import { OwnerBackupPanel } from '@/components/OwnerBackupPanel';
import { Button } from '@/components/forms';
import { supabase } from '@/lib/supabase';
import type { Building } from '@/lib/types';
import type { RenterData } from '@/lib/useRenterData';
import { useTeamAccess } from '@/lib/teamAccess';

interface OperationsProps extends RenterData {
  today: string;
  reload: () => Promise<void>;
}

export function OperationsPage({ buildings, units, contracts, payments, today, reload }: OperationsProps) {
  const [buildingId, setBuildingId] = useState('');
  const { isOwner, can, canCompanyWide } = useTeamAccess();
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-gray-900">운영 도구</h1>
      {can('payments') && <InvoiceControls buildings={buildings} count={payments.filter((item) => item.invoice_issued_at).length} reload={reload}
        canToggle={can('manage')} canIssueAll={canCompanyWide('payments')} />}
      {isOwner && <OwnerBackupPanel today={today} onRestore={reload} />}
      <AnnualOperatingReport buildings={buildings} units={units} contracts={contracts} payments={payments} today={today}
        buildingId={buildingId} onBuildingChange={setBuildingId} showCurrentStats />
    </div>
  );
}

function InvoiceControls({ buildings, count, reload, canToggle, canIssueAll }: {
  buildings: Building[]; count: number; reload: () => Promise<void>; canToggle: boolean; canIssueAll: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function update(building: Building, enabled: boolean) {
    setBusy(true);
    setError('');
    setNotice('');
    const { data } = await supabase.from('buildings').update({ auto_invoice_enabled: enabled }).eq('id', building.id).select('id').maybeSingle();
    if (!data) setError('자동 청구 설정을 저장하지 못했습니다.');
    else {
      setNotice(`${building.name} 자동 청구를 ${enabled ? '켰습니다' : '껐습니다'}.`);
      await reload();
    }
    setBusy(false);
  }

  async function issue() {
    setBusy(true);
    setError('');
    setNotice('');
    const { data, error } = await supabase.rpc('issue_my_current_rent_invoices');
    if (error) setError('이번 달 청구서를 발행하지 못했습니다.');
    else {
      setNotice(data ? `청구서 ${data}건을 발행했습니다.` : '새로 발행할 청구서가 없습니다.');
      await reload();
    }
    setBusy(false);
  }

  return (
    <section data-tone="indigo" className="tinted-card space-y-3 rounded-2xl p-5 shadow-sm" aria-labelledby="invoice-settings">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="invoice-settings" className="flex items-center gap-2 font-bold text-gray-900"><ReceiptText aria-hidden="true" className="h-5 w-5 text-blue-700" /> 월별 청구서</h2>
        <span className="text-sm text-gray-600">이번 달 발행 {count}건</span>
      </div>
      <p className="text-sm text-gray-600">설정을 켠 건물은 로컬 서버가 실행 중일 때 이번 달 청구서를 자동 발행합니다. 발행한 청구서는 세입자 포털에서 볼 수 있습니다.</p>
      {buildings.length ? (
        <ul className="divide-y divide-gray-100">
          {buildings.map((building) => (
            <li key={building.id} className="py-2">
              <label className="flex items-center justify-between gap-2 text-sm font-medium">
                {building.name}<span className="flex shrink-0 items-center gap-2 text-gray-600"><input type="checkbox" className="h-4 w-4 accent-blue-600" checked={Boolean(building.auto_invoice_enabled)} disabled={busy || !canToggle} onChange={(event) => update(building, event.target.checked)} /> 자동 청구</span>
              </label>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-gray-600">건물을 등록하면 자동 청구를 설정할 수 있습니다.</p>}
      {canIssueAll && <Button type="button" variant="secondary" disabled={busy || !buildings.some((building) => building.auto_invoice_enabled)} onClick={issue}>이번 달 지금 발행</Button>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-green-700">{notice}</p>}
    </section>
  );
}
