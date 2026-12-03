/**
 * 화면 전체 로딩 표시. 로그인 확인 → 계정 권한 → 임대 자료 → 대시보드 자료까지 단계마다 같은 자리에 같은 모양으로
 * 보여서, 불러오는 동안 화면이 바뀌며 튀지 않게 한다. overlay는 이미 그려진 메뉴 위를 덮을 때 쓴다.
 */
import { createPortal } from 'react-dom';

export function PageLoading({ label = '화면을 불러오는 중', overlay = false }: { label?: string; overlay?: boolean }) {
  const screen = (
    <div role="status" aria-label={label}
      className={`landlord-app flex min-h-screen items-center justify-center bg-gray-50 ${overlay ? 'fixed inset-0 z-[60]' : ''}`}>
      <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-blue-600 border-t-transparent" />
    </div>
  );
  // 메뉴를 덮을 때는 body에 바로 붙인다: 애니메이션(transform)이 걸린 부모 안에서는 fixed 위치가 어긋난다.
  return overlay ? createPortal(screen, document.body) : screen;
}
