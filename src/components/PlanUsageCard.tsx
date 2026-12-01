import { useEffect, useState } from 'react';
import { BadgeCheck } from 'lucide-react';
import { PLAN_LABELS, daysLeft, fetchOwnerPlanUsage, storageText, usageRatio, usageText, type PlanUsage } from '@/lib/accountPlan';
import { formatDate } from '@/lib/format';

function UsageBar({ label, used, limit, unit, text }: { label: string; used: number; limit: number | null; unit: string; text?: string }) {
  const ratio = usageRatio(used, limit);
  const full = limit !== null && used >= limit;
  const tone = full ? 'bg-red-500' : ratio !== null && ratio >= 0.9 ? 'bg-amber-500' : 'bg-blue-600';
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-gray-600">{label}</span>
        <span className={`font-semibold tabular-nums ${full ? 'text-red-700' : 'text-gray-900'}`}>{limit === 0 ? '사용 불가' : text ?? usageText(used, limit, unit)}</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${ratio === null ? (limit === null ? 100 : 0) : Math.max(ratio * 100, used > 0 ? 4 : 0)}%`, opacity: limit === null ? 0.25 : 1 }} />
      </div>
    </div>
  );
}

/** 대시보드의 현재 요금제와 사용량 */
export function PlanUsageCard({ today }: { today: string }) {
  const [info, setInfo] = useState<PlanUsage | null>(null);

  useEffect(() => {
    let active = true;
    fetchOwnerPlanUsage().then((data) => { if (active) setInfo(data); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  if (!info) return null;
  const left = daysLeft(info.ends_at, today);
  const { limits, usage } = info;
  const atLimit = (limits.buildings !== null && usage.buildings >= limits.buildings) || (limits.units !== null && usage.units >= limits.units);

  return (
    <section aria-labelledby="plan-usage-title" className="rounded-2xl bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="plan-usage-title" className="flex items-center gap-2 font-bold text-gray-900">
          <BadgeCheck className="h-5 w-5 text-blue-600" aria-hidden="true" /> {info.operator ? '운영자 계정 · 요금제 제한 없음' : <>현재 요금제: {PLAN_LABELS[info.plan]}{info.trial && ' (3개월 무료 체험)'}</>}
        </h2>
        <p className="text-xs text-gray-600">
          {info.operator ? '사이트 운영자 계정은 건물·호실·팀원 수와 이용 기간 제한이 없습니다.' : info.expired
            ? <span className="font-semibold text-red-700">{info.trial ? '무료 체험' : '이용'} 기간이 {formatDate(info.ends_at ?? '')}에 끝났습니다.</span>
            : info.ends_at ? <>{info.trial ? '무료 체험' : '이용 기간'} {formatDate(info.ends_at)}까지{left !== null && left <= 14 && <span className="ml-1 font-semibold text-amber-700">({left}일 남음)</span>}</> : '이용 기간 제한 없음'}
        </p>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <UsageBar label="건물" used={usage.buildings} limit={limits.buildings} unit="동" />
        <UsageBar label="호실" used={usage.units} limit={limits.units} unit="개" />
        <UsageBar label="팀원(부계정)" used={usage.members} limit={limits.members} unit="명" />
        <UsageBar label="저장 공간 (계약서·사진·증빙)" used={usage.storage_bytes ?? 0} unit=""
          limit={limits.storage_gb == null ? null : limits.storage_gb * 1024 ** 3} text={storageText(usage.storage_bytes ?? 0, limits.storage_gb ?? null)} />
      </div>
      {info.request && (
        <p className="mt-3 rounded-lg bg-blue-50 p-2 text-sm text-blue-900">
          {PLAN_LABELS[info.request.plan]} 구독 신청이 접수되었습니다 ({formatDate(info.request.created_at.slice(0, 10))}). 담당자가 결제 방법을 안내드리고, 결제가 확인되면 요금제가 적용됩니다.
        </p>
      )}
      {info.request ? null : info.expired ? (
        <p className="mt-3 rounded-lg bg-red-50 p-2 text-sm text-red-900">
          등록된 자료 조회와 수납 기록은 계속할 수 있지만, 새 건물·호실·팀원은 추가할 수 없습니다.
          계속 이용하려면 <a href="/pricing" className="font-semibold underline">요금제 안내</a>에서 구독을 신청해 주세요.
        </p>
      ) : info.trial && left !== null && left <= 7 ? (
        <p className="mt-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
          무료 체험이 {left}일 남았습니다. 계속 이용하려면 <a href="/pricing" className="font-semibold underline">요금제 안내</a>에서 구독을 신청해 주세요.
        </p>
      ) : atLimit && (
        <p className="mt-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
          한도에 도달해 건물이나 호실을 더 등록할 수 없습니다. <a href="/pricing" className="font-semibold underline">요금제 안내</a>에서 더 큰 요금제를 확인하고 문의해 주세요.
        </p>
      )}
    </section>
  );
}
