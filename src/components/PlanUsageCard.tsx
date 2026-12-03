import { BadgeCheck } from 'lucide-react';
import { PLAN_LABELS, daysLeft, storageLimitMb, storageText, usageRatio, type PlanUsage } from '@/lib/accountPlan';
import { formatDate } from '@/lib/format';

/**
 * 사용량 한 줄: 한도가 있으면 "사용 / 한도"와 막대, 한도가 없으면 사용량과 "∞ 제한 없음" 표시만 보여 준다.
 * usedText: 사용량 표시를 직접 줄 때 (저장 공간 "312.4MB" 등)
 */
function UsageBar({ label, title, used, limit, unit, usedText, limitText }: {
  label: string; title?: string; used: number; limit: number | null; unit: string; usedText?: string; limitText?: string;
}) {
  const ratio = usageRatio(used, limit);
  const full = limit !== null && used >= limit;
  const tone = full ? 'bg-red-500' : ratio !== null && ratio >= 0.9 ? 'bg-amber-500' : 'bg-blue-600';
  const shownUsed = usedText ?? `${used.toLocaleString('ko-KR')}${unit}`;
  return (
    <div className="min-w-0 rounded-xl bg-gray-50 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="truncate text-gray-600" title={title}>{label}</span>
        {limit === null && (
          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[0.65rem] font-bold text-emerald-700">
            <span aria-hidden="true">∞</span> 제한 없음
          </span>
        )}
      </div>
      <p className={`mt-1 whitespace-nowrap text-sm font-bold tabular-nums ${full ? 'text-red-700' : 'text-gray-900'}`}>
        {limit === 0 ? '사용 불가' : shownUsed}
        {limit !== null && limit !== 0 && <span className="font-medium text-gray-500"> / {limitText ?? `${limit.toLocaleString('ko-KR')}${unit}`}</span>}
      </p>
      {limit !== null && (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-gray-200" aria-hidden="true">
          <div className={`h-full rounded-full ${tone}`} style={{ width: `${ratio === null ? 0 : Math.max(ratio * 100, used > 0 ? 4 : 0)}%` }} />
        </div>
      )}
    </div>
  );
}

/** 대시보드의 현재 요금제와 사용량 */
export function PlanUsageCard({ today, info }: { today: string; info: PlanUsage | null }) {
  if (!info) return null;
  const left = daysLeft(info.ends_at, today);
  const { limits, usage } = info;
  const storageMb = storageLimitMb(limits);
  const atLimit = (limits.buildings !== null && usage.buildings >= limits.buildings) || (limits.units !== null && usage.units >= limits.units);

  return (
    <section aria-labelledby="plan-usage-title" className="rounded-2xl bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="plan-usage-title" className="flex items-center gap-2 font-bold text-gray-900">
          <BadgeCheck className="h-5 w-5 text-blue-600" aria-hidden="true" /> {info.operator ? '운영자 계정 · 요금제 제한 없음' : <>현재 요금제: {PLAN_LABELS[info.plan]}{info.trial && ' (3개월 무료 체험)'}</>}
        </h2>
        <p className="text-xs text-gray-600">
          {info.operator ? '사이트 운영자 계정은 건물·호실·팀원 수와 이용 기간 제한이 없습니다.' : info.plan === 'free'
            ? '이용 기간 제한 없음' : info.expired
            ? <span className="font-semibold text-red-700">{info.trial ? '무료 체험' : '이용'} 기간이 {formatDate(info.ends_at ?? '')}에 끝났습니다.</span>
            : info.ends_at ? <>{info.trial ? '무료 체험' : '이용 기간'} {formatDate(info.ends_at)}까지{left !== null && left <= 14 && <span className="ml-1 font-semibold text-amber-700">({left}일 남음)</span>}</> : '이용 기간 제한 없음'}
        </p>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <UsageBar label="건물" used={usage.buildings} limit={limits.buildings} unit="동" />
        <UsageBar label="호실" used={usage.units} limit={limits.units} unit="개" />
        <UsageBar label="팀원" title="팀원(부계정)" used={usage.members} limit={limits.members} unit="명" />
        <UsageBar label="저장 공간" title="계약서·수리 사진·지출 증빙·검침 사진이 차지하는 공간" used={usage.storage_bytes ?? 0} unit=""
          limit={storageMb == null ? null : storageMb * 1024 ** 2}
          usedText={storageText(usage.storage_bytes ?? 0, null).split(' / ')[0]} limitText={storageMb == null ? undefined : storageText(0, storageMb).split(' / ')[1]} />
      </div>
      {info.request && (
        <p className="mt-3 rounded-lg bg-blue-50 p-2 text-sm text-blue-900">
          {PLAN_LABELS[info.request.plan]} 구독 신청이 접수되었습니다 ({formatDate(info.request.created_at.slice(0, 10))}). 담당자가 결제 방법을 안내드리고, 결제가 확인되면 요금제가 적용됩니다.
        </p>
      )}
      {info.request ? null : info.plan === 'free' ? (
        <p className={`mt-3 rounded-lg p-2 text-sm ${info.lapsed ? 'bg-amber-50 text-amber-900' : 'bg-blue-50 text-blue-900'}`}>
          {info.lapsed && <><strong>{info.lapsed_trial ? '무료 체험' : '이용 기간'}이 {formatDate(info.lapsed_on ?? '')}에 끝나 무료 플랜으로 바뀌었습니다.</strong> 등록한 자료는 모두 그대로 있습니다. </>}
          무료 플랜은 건물·계약 화면만 쓸 수 있습니다. 수납·관리비 고지서·세입자 포털·정산 등 모든 기능은{' '}
          <a href="/pricing" className="font-semibold underline">스타터 이상 요금제</a>에서 이용할 수 있습니다.
        </p>
      ) : info.expired ? (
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
