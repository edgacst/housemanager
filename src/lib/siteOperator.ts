export const siteOperator = {
  company: '(주)에드가씨에스티',
  businessNumber: '634-81-02760',
  representative: '김기철',
  phone: '010-8447-9973',
  phoneHref: 'tel:01084479973',
  address: '경기도 부천시 상동 457',
  email: 'freecompr@naver.com',
  emailHref: 'mailto:freecompr@naver.com',
  mailOrderNumber: '제 2026-부천원미-0446 호',
};

/** 개인정보처리방침의 처리위탁·국외 이전 안내에 쓰는 운영 환경 정보 */
export const serviceInfrastructure = {
  /** 서비스 서버(데이터 저장) */
  hosting: {
    company: 'Contabo GmbH',
    country: '일본',
    location: '일본 도쿄 데이터센터',
    contact: 'https://contabo.com',
  },
  /** 미납 안내 메일 발송 업체. 확정되면 이름·국가·연락처를 넣는다. null이면 '확정 후 안내' 문구를 표시한다. */
  mailSender: null as null | { company: string; country: string; contact: string },
};
