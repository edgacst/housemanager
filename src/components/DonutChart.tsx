import { useEffect, useState, type ReactNode } from 'react';

/** text: 말풍선에 보일 값 (예: "14실", "120만원"). 없으면 숫자를 그대로 쓴다. */
export interface DonutSegment { label: string; value: number; color: string; text?: string }


/**
 * 컬러 원형(도넛) 그래프. 처음 보일 때 조각이 0에서부터 그려진다 (동작 줄이기 설정이면 바로 표시).
 * 조각 사이에는 바탕색 2px 틈을 두고, 조각에 마우스를 올리면 항목·값·비율을 말풍선으로 보여 준다.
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
  // 처음 나타날 때 조각이 돌면서 채워지는 애니메이션. 대시보드는 자료를 다 받은 뒤 한 번에 그려지므로 한 번만 돈다.
  const [drawn, setDrawn] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setDrawn(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);
  const radius = 50 - thickness / 2;
  const circle = 2 * Math.PI * radius;
  const total = segments.reduce((sum, segment) => sum + Math.max(segment.value, 0), 0);
  const visible = segments.map((segment, index) => ({ ...segment, index })).filter((segment) => segment.value > 0);
  // 조각 사이 틈: 화면에서 약 2px
  const gap = visible.length > 1 ? (2 * 100) / size : 0;
  let start = 0;
  const arcs = total > 0 ? visible.map((segment) => {
    const length = (segment.value / total) * circle;
    const arc = { ...segment, length, offset: start };
    start += length;
    return arc;
  }) : [];
  const active = hover === null ? null : segments[hover];

  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg viewBox="0 0 100 100" className="size-full -rotate-90 overflow-visible" aria-hidden="true">
        <circle cx="50" cy="50" r={radius} fill="none" stroke="currentColor" strokeWidth={thickness} className="text-gray-200/70" />
        {arcs.map((arc) => (
          <circle key={arc.label} cx="50" cy="50" r={radius} fill="none" stroke={arc.color}
            strokeWidth={hover === arc.index ? thickness + 3 : thickness}
            className="pointer-events-none motion-safe:transition-[stroke-dasharray,stroke-dashoffset,stroke-width] motion-safe:duration-700 motion-safe:ease-out"
            style={{ opacity: hover === null || hover === arc.index ? 1 : 0.35 }}
            strokeDasharray={`${drawn ? Math.max(arc.length - gap, 0.01) : 0} ${circle}`} strokeDashoffset={drawn ? -arc.offset : 0} />
        ))}
        {/* 마우스 감지 영역: 조각보다 넓게 잡는다 */}
        {arcs.map((arc) => (
          <circle key={`${arc.label}-hit`} cx="50" cy="50" r={radius} fill="none" stroke="transparent" strokeWidth={thickness + 12}
            strokeDasharray={`${arc.length} ${circle}`} strokeDashoffset={-arc.offset}
            onPointerEnter={() => setHover(arc.index)} onPointerLeave={() => setHover(null)} />
        ))}
      </svg>
      {center && <span className="pointer-events-none absolute inset-0 grid place-content-center text-center">{center}</span>}
      {active && total > 0 && (
        <span role="tooltip" className="pointer-events-none absolute right-0 top-full z-20 mt-1.5 flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white shadow-lg">
          <span aria-hidden="true" className="size-2 rounded-full" style={{ background: active.color }} />
          {active.label} {active.text ?? active.value.toLocaleString('ko-KR')}
          <span className="text-slate-300">· {Math.round((active.value / total) * 100)}%</span>
        </span>
      )}
    </span>
  );
}
