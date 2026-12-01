import { useEffect, useState } from 'react';
import { fetchOwnerPlanUsage } from '@/lib/accountPlan';

/**
 * 프로 요금제 기능(미납 자동 안내, 납부일 전 안내, 부가세·간주임대료 자료, 팀원 건물별 담당)을 쓸 수 있는지.
 * 3개월 체험, 프로, 엔터프라이즈, 사이트 운영자는 쓸 수 있다. 서버(DB)도 같은 기준으로 막는다.
 * 불러오는 동안은 true로 두어 안내 문구가 잠깐 깜빡이지 않게 한다.
 */
export function useProFeatures() {
  const [allowed, setAllowed] = useState(true);
  useEffect(() => {
    let active = true;
    fetchOwnerPlanUsage()
      .then((plan) => { if (active) setAllowed(plan.pro_features !== false); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);
  return allowed;
}
