import { useEffect, useState, type ReactNode } from 'react';

export interface DonutSegment { label: string; value: number; color: string }

/**
 * 컬러 원형(도넛) 그래프. 처음 보일 때 조각이 0에서부터 그려진다 (동작 줄이기 설정이면 바로 표시).
 * 합계가 0이면 회색 고리만 보인다.
 */
export function DonutChart({ segments, center, size = 128, thickness = 14, label }: {
  segments: DonutSegment[];
  center?: ReactNode;
  size?: number;
  thickness?: number;
  /** 화면 낭독기용 설명 */
  label: string;
}) {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setDrawn(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);
  const radius = 50 - thickness / 2;
  const circle = 2 * Math.PI * radius;
  const total = segments.reduce((sum, segment) => sum + Math.max(segment.value, 0), 0);
  const visible = segments.filter((segment) => segment.value > 0);
  const gap = visible.length > 1 ? 1.2 : 0;
  let start = 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={radius} fill="none" stroke="currentColor" strokeWidth={thickness} className="text-gray-100" />
        {total > 0 && visible.map((segment) => {
          const length = (segment.value / total) * circle;
          const offset = start;
          start += length;
          return (
            <circle key={segment.label} cx="50" cy="50" r={radius} fill="none" stroke={segment.color} strokeWidth={thickness}
              className="motion-safe:transition-[stroke-dasharray,stroke-dashoffset] motion-safe:duration-700 motion-safe:ease-out"
              strokeDasharray={`${drawn ? Math.max(length - gap, 0.01) : 0} ${circle}`} strokeDashoffset={drawn ? -offset : 0} />
          );
        })}
      </svg>
      {center && <div className="absolute inset-0 grid place-content-center text-center">{center}</div>}
    </div>
  );
}
