import { Sparkles } from 'lucide-react';

/** 스타터 요금제에서 프로 기능 자리에 보이는 안내 */
export function ProFeatureNotice({ feature, detail }: { feature: string; detail: string }) {
  return (
    <section data-tone="teal" className="tinted-card flex flex-wrap items-start gap-3 rounded-2xl p-4 shadow-sm">
      <span className="tint-icon grid size-10 shrink-0 place-items-center rounded-xl"><Sparkles size={19} aria-hidden="true" /></span>
      <div className="min-w-0 flex-1">
        <h2 className="font-bold text-gray-900">{feature} <span className="ml-1 rounded-md bg-[#14685f] px-1.5 py-0.5 align-middle text-xs font-bold text-white">프로</span></h2>
        <p className="mt-1 break-keep text-sm text-gray-600">{detail}</p>
      </div>
      <a href="/pricing#plan-pro" className="inline-flex min-h-10 items-center rounded-lg bg-[#14685f] px-4 text-sm font-bold text-white hover:bg-[#0f554e]">프로 요금제 보기</a>
    </section>
  );
}
