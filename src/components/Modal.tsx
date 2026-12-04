import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

export function Modal({ open, title, onClose, children }: ModalProps) {
  const titleId = useId();
  const closeRef = useRef(onClose);
  const dialogRef = useRef<HTMLDivElement>(null);
  closeRef.current = onClose;

  // Esc 키로 닫는다. 저장 중에는 각 화면이 넘겨준 onClose가 닫기를 막는다.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // 창 위에 다른 창(예: 목록에서 연 계약 상세)이 떠 있으면 맨 위 창만 닫는다.
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (dialogs[dialogs.length - 1] !== dialogRef.current) return;
      closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center pt-[env(safe-area-inset-top)] sm:items-center">
      <button
        aria-hidden="true"
        tabIndex={-1}
        className="absolute inset-0 bg-gray-900/50"
        onClick={onClose}
      />
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className="relative w-full sm:max-w-lg max-h-[90vh] overflow-y-auto bg-white pb-[env(safe-area-inset-bottom)] rounded-t-2xl sm:pb-0 sm:rounded-2xl shadow-xl">
        <div className="sticky top-0 bg-white flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <h2 id={titleId} className="text-lg font-bold text-gray-900">{title}</h2>
          <button
            aria-label="닫기"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
