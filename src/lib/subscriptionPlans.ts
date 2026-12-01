import { Building2, ChartNoAxesCombined, Network } from 'lucide-react';

/** 스타터에 들어 있는 기본 기능 */
const starterBenefits = [
  '건물·호실, 임차인·계약, 계약서 관리',
  '계약 만료·갱신과 입주·퇴거 관리',
  '세입자 포털·공지와 수리 요청 관리',
  '자동 청구, 관리비 고지서, 수납·미납 관리',
  '보증금 정산, 보고서·엑셀, 건물별 운영 통계',
  '팀원(부계정) 역할 권한, PC 알림',
  '내 임대 자료 ZIP 백업·복원',
] as const;

/** 프로에만 있는 자동화·세무 기능. DB의 plan_has_pro_features()와 같은 범위여야 한다. */
export const proOnlyBenefits = [
  '미납 자동 안내 (1·2차·최종, 회사 이름 이메일·알림)',
  '납부일 전 안내 메일',
  '상가 부가세·간주임대료 분기·반기 자료',
  '팀원별 담당 건물 지정',
] as const;

export const subscriptionPlans = [
  {
    id: 'starter',
    name: '스타터',
    tone: 'sky',
    icon: Building2,
    audience: '계약과 수납을 직접 챙기는 개인 임대인',
    capacity: { buildings: 10, units: 100, members: 5 },
    price: '월 22,000원',
    priceDetail: '부가세 포함',
    /** 회원가입하면 1개월 무료로 시작한다 */
    trial: '가입 후 1개월 체험 무료',
    includes: '기본 임대관리 기능 (자동 안내·부가세 자료 제외)',
    benefits: starterBenefits,
    contactLabel: '스타터 문의하기',
  },
  {
    id: 'pro',
    name: '프로',
    tone: 'teal',
    icon: ChartNoAxesCombined,
    audience: '안내와 세무 자료까지 자동화하려는 임대사업자',
    capacity: { buildings: 20, units: 400, members: 10 },
    price: '월 55,000원',
    priceDetail: '부가세 포함',
    includes: '전체 기능 + 미납·납부일 자동 안내, 부가세 자료',
    benefits: [...proOnlyBenefits, '스타터의 모든 기능'],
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
