/** 주소로 지도 앱 검색 화면을 연다 (API 키 없이 새 탭에서 열림) */
export const naverMapUrl = (address: string) => `https://map.naver.com/p/search/${encodeURIComponent(address.trim())}`;
export const kakaoMapUrl = (address: string) => `https://map.kakao.com/link/search/${encodeURIComponent(address.trim())}`;
