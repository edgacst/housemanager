import { createContext, useContext } from 'react';

/**
 * 무료 플랜이면 true: 건물·계약 화면만 쓴다 (수납·고지서·세입자 포털·정산 등은 스타터 이상).
 * 요금제를 불러오기 전과 불러오지 못했을 때는 false (전체 화면)로 둔다.
 */
export const FreePlanContext = createContext(false);

export function useFreePlan() {
  return useContext(FreePlanContext);
}

/** 무료 플랜에서 열 수 있는 화면 */
export const FREE_PLAN_TABS = new Set(['dashboard', 'buildings', 'contracts', 'tenants', 'monthly-tenants', 'jeonse-tenants']);
