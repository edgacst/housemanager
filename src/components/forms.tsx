import { forwardRef, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface FieldProps {
  label: string;
  required?: boolean;
  children: ReactNode;
}

export function Field({ label, required, children }: FieldProps) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-gray-700 mb-1.5">
        {label}
        {required && <span className="text-blue-600 ml-0.5">*</span>}
      </span>
      {children}
    </label>
  );
}

/** 입력 칸에 커서를 두거나 마우스를 올리면 보이는 안내 말풍선. 스크롤 영역에 잘리지 않도록 화면 최상위에 띄운다. */
function HintAnchor({ hint, id, className = '', children }: { hint: string; id: string; className?: string; children: ReactNode }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const visible = focused || hovered;

  useLayoutEffect(() => {
    if (!visible) { setPosition(null); return; }
    function place() {
      const field = anchor.current?.querySelector('input, textarea, select') ?? anchor.current;
      if (!field) return;
      if (field.matches(':disabled')) { setPosition(null); return; }
      const rect = field.getBoundingClientRect();
      const below = rect.top < 96;
      setPosition({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - 296)),
        top: below ? rect.bottom + 8 : rect.top - 8,
        below,
      });
    }
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [visible]);

  return (
    <div ref={anchor} className={`relative ${className}`}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
      {children}
      <span id={id} className="sr-only">{hint}</span>
      {position && createPortal(
        <span aria-hidden="true" className={`input-hint ${position.below ? 'input-hint-below' : ''}`}
          style={{ left: position.left, top: position.top }}>{hint}</span>,
        document.body,
      )}
    </div>
  );
}

function describedBy(hintId: string | undefined, existing: string | undefined) {
  return [existing, hintId].filter(Boolean).join(' ') || undefined;
}

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  suffix?: string;
  /** 커서를 두면 보이는 안내 말풍선 */
  hint?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ suffix, hint, className = '', ...props }, ref) {
  const hintId = useId();
  const field = (
    <>
      <input
        ref={ref}
        {...props}
        aria-describedby={describedBy(hint ? hintId : undefined, props['aria-describedby'])}
        className={`w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-[15px] text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-shadow disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-500 ${suffix ? 'pr-12' : ''} ${className}`}
      />
      {suffix && (
        <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-sm text-gray-400">
          {suffix}
        </span>
      )}
    </>
  );
  return hint ? <HintAnchor hint={hint} id={hintId}>{field}</HintAnchor> : <div className="relative">{field}</div>;
});

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  hint?: string;
}

export function Textarea({ hint, className = '', ...props }: TextareaProps) {
  const hintId = useId();
  const field = (
    <textarea
      {...props}
      aria-describedby={describedBy(hint ? hintId : undefined, props['aria-describedby'])}
      className={`w-full rounded-lg border border-gray-300 px-3.5 py-2.5 text-[15px] text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-shadow disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-500 ${className}`}
    />
  );
  return hint ? <HintAnchor hint={hint} id={hintId}>{field}</HintAnchor> : field;
}

interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  hint?: string;
}

export function Select({ hint, className = '', ...props }: SelectProps) {
  const hintId = useId();
  const field = (
    <select
      {...props}
      aria-describedby={describedBy(hint ? hintId : undefined, props['aria-describedby'])}
      className={`w-full appearance-none rounded-lg border border-gray-300 px-3.5 py-2.5 text-[15px] text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-shadow disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-500 ${className}`}
    />
  );
  return hint ? <HintAnchor hint={hint} id={hintId}>{field}</HintAnchor> : field;
}

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
}

export function Button({ variant = 'primary', className = '', ...props }: ButtonProps) {
  const styles: Record<string, string> = {
    primary: 'bg-blue-600 text-white hover:bg-blue-700 focus:ring-blue-500 disabled:bg-blue-300',
    secondary:
      'bg-blue-50 text-blue-700 hover:bg-blue-100 focus:ring-blue-500 disabled:opacity-50',
    danger: 'bg-red-50 text-red-600 hover:bg-red-100 focus:ring-red-500',
    ghost: 'bg-white text-gray-600 border border-gray-300 hover:bg-gray-50',
  };
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-offset-1 transition-colors disabled:cursor-not-allowed ${styles[variant]} ${className}`}
    />
  );
}
