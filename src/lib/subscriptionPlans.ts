import { Building2, ChartNoAxesCombined, Network } from 'lucide-react';

const fullPlanBenefits = [
  '건물·호실, 임차인·계약, 계약서 관리',
  '계약 만료·갱신과 입주·퇴거 관리',
  '세입자 포털과 수리 요청 관리',
  '자동 청구와 수납·미납 관리',
  '보증금 정산, 보고서·엑셀, 건물별 운영 통계',
  '팀원(부계정) 초대와 권한, PC 알림',
  '내 임대 자료 ZIP 백업·복원',
] as const;

export const subscriptionPlans = [
  {
    id: 'starter',
    name: '스타터',
    tone: 'sky',
    icon: Building2,
    audience: '계약과 세입자 응대를 함께 관리하는 임대인',
    capacity: { buildings: 10, units: 100, members: 5 },
    price: '월 22,000원',
    priceDetail: '부가세 포함',
    /** 회원가입하면 1개월 무료로 시작한다 */
    trial: '가입 후 1개월 체험 무료',
    includes: '하우스매니저 전체 기능',
    benefits: fullPlanBenefits,
    contactLabel: '스타터 문의하기',
  },
  {
    id: 'pro',
    name: '프로',
    tone: 'teal',
    icon: ChartNoAxesCombined,
    audience: '매월 청구와 정산을 체계화하려는 임대사업자',
    capacity: { buildings: 20, units: 400, members: 10 },
    price: '월 55,000원',
    priceDetail: '부가세 포함',
    includes: '하우스매니저 전체 기능',
    benefits: fullPlanBenefits,
    contactLabel: '프로 문의하기',
  },
  {
    id: 'enterprise',
    name: '엔터프라이즈',
    tone: 'violet',
    icon: Network,
    audience: '여러 건물과 담당자를 운영하는 임대관리 업체',
    capacity: null,
    price: '별도 협의',
    includes: '하우스매니저 전체 기능',
    benefits: [
      '업체 요구에 맞춘 맞춤 시스템 개발',
      '관리 규모와 담당자 구성에 맞춘 도입 상담',
    ],
    contactLabel: '도입 문의하기',
  },
] as const;

export type PaidSubscriptionPlan = Extract<(typeof subscriptionPlans)[number], { contactLabel: string }>;

/** 요금제별 한도. DB의 account_plan()과 같은 값이어야 한다. */
export function formatPlanCapacity(capacity: (typeof subscriptionPlans)[number]['capacity']) {
  if (!capacity) return '건물·호실·팀원 규모 협의';
  const members = capacity.members > 0 ? ` · 팀원 ${capacity.members}명` : '';
  return `건물 ${capacity.buildings.toLocaleString('ko-KR')}동 · 호실 ${capacity.units.toLocaleString('ko-KR')}개${members}`;
}
