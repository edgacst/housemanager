/** 참고 사이트 (/links): 임대인이 자주 찾는 공공·민간 부동산 사이트. 모두 외부 사이트이며 새 탭으로 연다. */
export interface ReferenceSite {
  name: string;
  url: string;
  /** 무엇을 할 때 쓰는지 한 줄 */
  use: string;
}

export interface ReferenceGroup {
  id: string;
  title: string;
  tone: 'sky' | 'mint' | 'violet' | 'gold' | 'teal' | 'orange' | 'indigo' | 'pink';
  sites: ReferenceSite[];
}

export const referenceGroups: ReferenceGroup[] = [
  {
    id: 'price', title: '시세·실거래가', tone: 'sky', sites: [
      { name: '국토교통부 실거래가 공개시스템', url: 'https://rt.molit.go.kr', use: '아파트·연립·단독·오피스텔·상가의 매매와 전월세 실거래가' },
      { name: '부동산 공시가격 알리미', url: 'https://www.realtyprice.kr', use: '공동주택·개별주택 공시가격과 개별공시지가' },
      { name: '한국부동산원 부동산통계정보(R-ONE)', url: 'https://www.reb.or.kr/r-one', use: '지역별 매매·전세 가격지수와 임대 동향 통계' },
      { name: '네이버 부동산', url: 'https://land.naver.com', use: '매물 시세와 단지 정보' },
      { name: '호갱노노', url: 'https://hogangnono.com', use: '아파트 실거래가 흐름과 단지 비교' },
      { name: '밸류맵', url: 'https://www.valueupmap.com', use: '토지·건물·상가 실거래가 지도' },
      { name: '디스코', url: 'https://www.disco.re', use: '토지·건물 실거래와 건축물 정보 지도' },
    ],
  },
  {
    id: 'records', title: '등기·건축물대장·토지', tone: 'mint', sites: [
      { name: '대법원 인터넷등기소', url: 'https://www.iros.go.kr', use: '등기부등본 열람·발급, 전자 확정일자 신청' },
      { name: '정부24', url: 'https://www.gov.kr', use: '건축물대장·토지대장 발급, 전입신고' },
      { name: '세움터', url: 'https://www.eais.go.kr', use: '건축물대장 열람과 건축 인허가 정보' },
      { name: '토지이음', url: 'https://www.eum.go.kr', use: '토지이용계획(용도지역·규제) 확인' },
      { name: '일사편리 부동산통합민원', url: 'https://kras.go.kr', use: '부동산종합증명서 열람·발급' },
    ],
  },
  {
    id: 'lease', title: '임대차 신고·보증', tone: 'violet', sites: [
      { name: '부동산거래관리시스템', url: 'https://rtms.molit.go.kr', use: '주택 임대차(전월세) 신고' },
      { name: '렌트홈 (임대등록시스템)', url: 'https://www.renthome.go.kr', use: '주택임대사업자 등록과 임대 조건 신고' },
      { name: '주택도시보증공사(HUG)', url: 'https://www.khug.or.kr', use: '전세보증금 반환보증과 임대보증금 보증' },
      { name: '대한법률구조공단', url: 'https://www.klac.or.kr', use: '임대차 법률 상담과 주택·상가 임대차 분쟁조정' },
    ],
  },
  {
    id: 'tax', title: '세금', tone: 'gold', sites: [
      { name: '국세청 홈택스', url: 'https://www.hometax.go.kr', use: '임대소득 종합소득세, 부가가치세, 세금계산서 발행' },
      { name: '위택스', url: 'https://www.wetax.go.kr', use: '재산세·취득세 등 지방세 조회·납부 (서울 외 지역)' },
      { name: '서울시 이택스', url: 'https://etax.seoul.go.kr', use: '서울시 지방세 조회·납부' },
      { name: '국세청', url: 'https://www.nts.go.kr', use: '주택임대소득·양도소득세 안내 자료' },
    ],
  },
  {
    id: 'law', title: '법령', tone: 'teal', sites: [
      { name: '국가법령정보센터', url: 'https://www.law.go.kr', use: '주택임대차보호법·상가건물 임대차보호법·민간임대주택법 원문' },
      { name: '국토교통부', url: 'https://www.molit.go.kr', use: '부동산 정책과 보도자료' },
    ],
  },
  {
    id: 'auction', title: '경매·공매·청약', tone: 'orange', sites: [
      { name: '대법원 법원경매정보', url: 'https://www.courtauction.go.kr', use: '법원 경매 물건과 매각 결과' },
      { name: '에드가 경·공매', url: 'https://edgauction.com', use: '전국 법원 경매·공매 물건을 빠르게 찾기' },
      { name: '청약홈', url: 'https://www.applyhome.co.kr', use: '아파트 청약 일정과 신청' },
    ],
  },
  {
    id: 'finance', title: '대출·금리', tone: 'indigo', sites: [
      { name: '주택도시기금', url: 'https://nhuf.molit.go.kr', use: '정부 지원 주택구입·전세자금 대출 안내' },
      { name: '한국은행 경제통계시스템(ECOS)', url: 'https://ecos.bok.or.kr', use: '기준금리와 대출 금리 통계' },
      { name: '금융감독원 금융상품통합비교공시', url: 'https://finlife.fss.or.kr', use: '은행별 주택담보·전세자금 대출 금리 비교' },
    ],
  },
  {
    id: 'listing', title: '임대 홍보(매물 앱)', tone: 'pink', sites: [
      { name: '직방', url: 'https://www.zigbang.com', use: '원룸·오피스텔·아파트 임대 매물' },
      { name: '다방', url: 'https://www.dabangapp.com', use: '원룸·투룸 임대 매물' },
      { name: '네이버 부동산', url: 'https://land.naver.com', use: '중개사무소를 통한 매물 등록·노출' },
    ],
  },
];
