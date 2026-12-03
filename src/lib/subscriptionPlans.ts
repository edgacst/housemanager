import { Building2, ChartNoAxesCombined, House, Network } from 'lucide-react';

/** 무료 플랜: 건물과 계약 화면만. DB의 account_plan() 'free'와 같은 한도여야 한다. */
export const freeBenefits = [
  '건물·호실 등록과 공실 확인',
  '임차인·임대차계약 등록, 갱신',
  '계약서 파일 보관 (100MB까지)',
] as const;

/** 스타터에 들어 있는 기본 기능 */
const starterBenefits = [
  '건물·호실, 임차인·계약, 계약서 관리',
  '계약 만료·갱신과 입주·퇴거 관리',
  '세입자 포털·공지·1:1 문의와 수리 요청 관리',
  '공실 홍보 페이지 (사진·조건 링크 공유)',
  '자동 청구, 관리비 고지서, 수납·미납 관리',
  '보증금 정산, 보고서·엑셀, 건물별 운영 통계',
  '팀원(부계정) 역할 권한, PC 알림',
  '내 임대 자료 ZIP 백업·복원',
] as const;

/** 엔터프라이즈: 회사가 원하는 기능을 협의해 추가한다. */
export const enterpriseBenefits = [
  '휴대폰 검침: 호실별 전기·수도·가스 검침값과 계량기 사진 저장, 고지서에 자동 반영',
  '회사 업무에 맞춘 전용 기능 개발 (화면·보고서·고지서 양식)',
  '회사 로고와 도메인을 쓰는 전용 화면',
  '회계 프로그램·은행 입금 내역·전자계약 등 외부 연동',
  '엑셀·기존 프로그램 자료 이전 대행',
  '건물·호실·팀원·저장 공간 한도 협의',
  '도입 교육과 전담 담당자 지원',
] as const;

/** 프로에만 있는 자동화·세무 기능. DB의 plan_has_pro_features()와 같은 범위여야 한다. */
export const proOnlyBenefits = [
  '미납 자동 안내 (1·2차·최종, 회사 이름 이메일·알림)',
  '납부일 전 안내·계약 만료 안내 메일',
  '상가 부가세·간주임대료 자료, 주택 임대소득 자료',
  '팀원별 담당 건물 지정',
] as const;

export const subscriptionPlans = [
  {
    id: 'free',
    name: '무료',
    tone: 'slate',
    icon: House,
    audience: '건물 몇 채의 계약을 정리해 두려는 임대인',
    capacity: { buildings: 3, units: 3, members: 0, storageMb: 100 },
    price: '0원',
    includes: '건물·계약 관리만 (수납·고지서·세입자 포털 제외)',
    benefits: freeBenefits,
  },
  {
    id: 'starter',
    name: '스타터',
    tone: 'sky',
    icon: Building2,
    audience: '계약과 수납을 직접 챙기는 개인 임대인',
    capacity: { buildings: 10, units: 100, members: 5, storageMb: 1024 },
    price: '월 22,000원',
    priceDetail: '부가세 포함',
    /** 회원가입하면 3개월 무료로 시작한다 */
    trial: '가입 후 3개월 체험 무료',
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
    capacity: { buildings: 20, units: 400, members: 10, storageMb: 10240 },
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
    includes: '프로 전체 기능 + 휴대폰 검침 + 회사 맞춤 기능 개발',
    benefits: enterpriseBenefits,
    contactLabel: '도입 문의하기',
  },
] as const;

export type PaidSubscriptionPlan = Extract<(typeof subscriptionPlans)[number], { contactLabel: string }>;

/** 요금제별 한도. DB의 account_plan()과 같은 값이어야 한다. */
export function formatPlanCapacity(capacity: (typeof subscriptionPlans)[number]['capacity']) {
  if (!capacity) return '건물·호실·팀원·저장 공간 협의';
  const members = capacity.members > 0 ? ` · 팀원 ${capacity.members}명` : '';
  return `건물 ${capacity.buildings.toLocaleString('ko-KR')}동 · 호실 ${capacity.units.toLocaleString('ko-KR')}개${members} · 저장 공간 ${formatStorageMb(capacity.storageMb)}`;
}

/** 100 → "100MB", 1024 → "1GB" */
export function formatStorageMb(mb: number) {
  return mb % 1024 === 0 ? `${(mb / 1024).toLocaleString('ko-KR')}GB` : `${mb.toLocaleString('ko-KR')}MB`;
}
