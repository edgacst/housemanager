import { ExternalLink } from 'lucide-react';
import { referenceGroups } from '@/lib/referenceSites';

/** 참고 사이트: 임대 관리에 자주 쓰는 공공·민간 부동산 사이트 모음 (로그인 없이 누구나) */
export function ReferenceSitesPage() {
  return (
    <main id="content" tabIndex={-1}>
      <div className="bg-gradient-to-br from-[#07182d] via-[#0e2b44] to-[#15546a] text-white">
        <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
          <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl">참고 사이트</h1>
          <p className="mt-3 break-keep text-slate-100">시세 확인, 등기·대장 발급, 임대차 신고, 세금 납부까지 임대 관리에 자주 쓰는 사이트를 모았습니다.</p>
          <nav aria-label="분류" className="mt-6 flex flex-wrap gap-2">
            {referenceGroups.map((group) => (
              <a key={group.id} href={`#${group.id}`} className="rounded-full bg-white/10 px-3 py-1.5 text-sm font-semibold text-white ring-1 ring-white/20 hover:bg-white/20">{group.title}</a>
            ))}
          </nav>
        </div>
      </div>

      <div className="mx-auto max-w-6xl space-y-10 px-5 py-8 sm:px-8 sm:py-12">
        {referenceGroups.map((group) => (
          <section key={group.id} id={group.id} aria-labelledby={`${group.id}-title`} className="scroll-mt-6">
            <h2 id={`${group.id}-title`} className="text-xl font-bold tracking-tight text-[#10233a] sm:text-2xl">{group.title}</h2>
            <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {group.sites.map((site) => (
                <li key={site.url + site.name}>
                  <a href={site.url} target="_blank" rel="noopener noreferrer" data-tone={group.tone}
                    className="tinted-card group flex h-full flex-col rounded-2xl p-4 transition hover:-translate-y-0.5 hover:shadow-md">
                    <span className="flex items-start justify-between gap-2">
                      <span className="font-bold text-[#10233a] group-hover:underline">{site.name}</span>
                      <ExternalLink aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                    </span>
                    <span className="mt-1.5 break-keep text-sm leading-relaxed text-slate-700">{site.use}</span>
                    <span className="mt-auto pt-2 text-xs text-slate-500">{new URL(site.url).host.replace(/^www\./, '')}<span className="sr-only"> (새 탭)</span></span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <p className="break-keep rounded-xl bg-slate-50 p-4 text-sm leading-relaxed text-slate-600">
          모두 외부 사이트이며 새 탭으로 열립니다. 하우스매니저와 제휴하지 않은 곳이고, 각 사이트의 내용과 주소는 운영 기관 사정에 따라 바뀔 수 있습니다.
        </p>
      </div>
    </main>
  );
}
