import { useEffect, useState } from 'react';
import { Landmark, Pencil } from 'lucide-react';
import { Button } from '@/components/forms';
import { fetchAssetRecords, formatWonShort, summarizeBuilding, type AssetRecords } from '@/lib/assets';
import type { Building, Contract, Unit } from '@/lib/types';

/** 건물 상세 안의 자산 요약 (대표만). revision이 바뀌면 다시 불러온다. */
export function BuildingAssetCard({ building, units, contracts, today, revision, onEdit }: {
  building: Building; units: Unit[]; contracts: Contract[]; today: string; revision: number; onEdit: () => void;
}) {
  const [records, setRecords] = useState<AssetRecords | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    fetchAssetRecords(building.id).then((data) => { if (active) setRecords(data); }, () => { if (active) setRecords(null); });
    return () => { active = false; };
  }, [building.id, revision]);

  const summary = records ? summarizeBuilding(building, records, contracts, units, null, today) : null;
  const items = summary ? [
    { label: '취득원가', value: summary.cost ? formatWonShort(summary.cost) : '미입력' },
    { label: summary.market ? '최근 시세' : '시세', value: summary.market ? formatWonShort(summary.market.amount) : '미입력' },
    { label: '대출 잔액', value: formatWonShort(summary.loanBalance) },
    { label: '임대보증금', value: formatWonShort(summary.deposits) },
  ] : [];

  return (
    <section aria-labelledby={`asset-${building.id}`} data-tone="teal" className="tinted-card rounded-xl p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 id={`asset-${building.id}`} className="flex items-center gap-1.5 text-sm font-bold text-gray-900">
          <Landmark aria-hidden="true" className="tint-accent h-4 w-4" /> 자산 정보 <span className="text-xs font-normal text-gray-500">대표만 보임</span>
        </h3>
        <Button type="button" variant="secondary" onClick={onEdit} className="!px-3 !py-1.5 !text-xs"><Pencil aria-hidden="true" className="h-3.5 w-3.5" /> 입력·수정</Button>
      </div>
      {records === undefined ? <p role="status" className="mt-3 text-xs text-gray-500">불러오는 중…</p>
        : records === null ? <p role="alert" className="mt-3 text-xs text-red-700">자산 정보를 불러오지 못했습니다.</p>
        : summary && !summary.hasAssetInfo ? (
          <p className="mt-2 text-xs leading-relaxed text-gray-600">매입가, 시세, 대출을 입력하면 순자산과 수익률을 계산해 드립니다.</p>
        ) : summary && (
          <>
            <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {items.map((item) => (
                <div key={item.label} className="rounded-lg bg-white/70 px-2.5 py-2">
                  <dt className="text-[11px] text-gray-500">{item.label}</dt>
                  <dd className="text-sm font-semibold tabular-nums text-gray-900">{item.value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-sm text-gray-700">
              순자산 <strong className="tabular-nums text-gray-900">{formatWonShort(summary.netAssets)}</strong>
              <span className="text-xs text-gray-500"> = {summary.valueIsCost ? '취득원가' : '시세'} − 대출 − 보증금</span>
            </p>
          </>
        )}
    </section>
  );
}
