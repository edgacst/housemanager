import { MapPin } from 'lucide-react';

/** 주소로 지도 앱 검색 화면을 연다 (API 키 없이 새 탭에서 열림) */
export const naverMapUrl = (address: string) => `https://map.naver.com/p/search/${encodeURIComponent(address.trim())}`;
export const kakaoMapUrl = (address: string) => `https://map.kakao.com/link/search/${encodeURIComponent(address.trim())}`;

const linkClass = 'inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-700 transition hover:border-blue-300 hover:text-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600';

/** 건물 상세에 쓰는 지도 버튼 두 개 */
export function MapLinks({ address }: { address: string }) {
  if (!address.trim()) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <a href={naverMapUrl(address)} target="_blank" rel="noopener noreferrer" className={linkClass}>
        <MapPin aria-hidden="true" className="h-3.5 w-3.5 text-green-600" /> 네이버 지도<span className="sr-only"> (새 탭)</span>
      </a>
      <a href={kakaoMapUrl(address)} target="_blank" rel="noopener noreferrer" className={linkClass}>
        <MapPin aria-hidden="true" className="h-3.5 w-3.5 text-yellow-600" /> 카카오맵<span className="sr-only"> (새 탭)</span>
      </a>
    </div>
  );
}
