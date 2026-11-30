import { useEffect } from 'react';
import { legalDocuments, type LegalDocumentKind } from '@/lib/legalDocuments';
import { siteOperator } from '@/lib/siteOperator';

export function LegalPage({ kind }: { kind: LegalDocumentKind }) {
  const { title, description, sections, effectiveDate } = legalDocuments[kind];
  const [year, month, day] = effectiveDate.split('-').map(Number);
  const contactTitle = kind === 'privacy' ? '개인정보 문의 및 권리행사' : '운영 문의';

  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${title} | 하우스매니저`;
    return () => { document.title = previousTitle; };
  }, [title]);

  return (
    <main id="content" tabIndex={-1}>
      <div className="bg-gradient-to-br from-[#07182d] via-[#0e2b44] to-[#15546a] text-white">
        <div className="mx-auto max-w-5xl px-5 py-9 sm:px-8 sm:py-12">
          <h1 className="break-keep text-3xl font-extrabold tracking-tight sm:text-5xl">하우스매니저 {title}</h1>
          <p className="mt-3 break-keep leading-relaxed text-slate-100">{description}</p>
          <p className="mt-4 text-sm text-[#a0f3e9]">시행일 <time dateTime={effectiveDate}>{year}년 {month}월 {day}일</time></p>
        </div>
      </div>

      <div className="mx-auto max-w-5xl px-5 py-8 sm:px-8 sm:py-12">
        <nav aria-label={`${title} 목차`} className="rounded-2xl border border-slate-200 bg-slate-50 p-5 sm:p-6">
          <h2 className="font-bold">목차</h2>
          <ul className="mt-3 grid gap-x-6 gap-y-2 text-sm font-medium text-[#174d64] sm:grid-cols-2">
            {sections.map(({ id, title }) => <li key={id}><a href={`#${id}`} className="hover:underline">{title}</a></li>)}
            <li><a href="#contact" className="hover:underline">{contactTitle}</a></li>
          </ul>
        </nav>

        <article aria-label={title} className="mt-8 divide-y divide-slate-200">
          {sections.map(({ id, title, paragraphs, items }) => (
            <section key={id} id={id} aria-labelledby={`${id}-title`} className="scroll-mt-5 py-6 first:pt-0 sm:py-7">
              <h2 id={`${id}-title`} className="break-keep text-xl font-bold tracking-tight">{title}</h2>
              <div className="mt-3 space-y-3 break-keep leading-7 text-slate-700">
                {paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
                {items && <dl className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50 px-4 sm:px-5">
                  {items.map(({ label, detail }) => (
                    <div key={label} className="py-3">
                      <dt className="font-semibold text-[#10233a]">{label}</dt>
                      <dd className="text-sm leading-6">{detail}</dd>
                    </div>
                  ))}
                </dl>}
              </div>
            </section>
          ))}
          <section id="contact" aria-labelledby="contact-title" className="scroll-mt-5 pt-6 sm:pt-7">
            <h2 id="contact-title" className="text-xl font-bold tracking-tight">{contactTitle}</h2>
            <dl className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 sm:p-5">
              <div className="flex flex-wrap gap-x-3"><dt className="font-semibold text-[#10233a]">운영사</dt><dd>{siteOperator.company}</dd></div>
              <div className="flex flex-wrap gap-x-3"><dt className="font-semibold text-[#10233a]">전화</dt><dd><a href={siteOperator.phoneHref} className="underline underline-offset-4">{siteOperator.phone}</a></dd></div>
              <div className="flex flex-wrap gap-x-3"><dt className="font-semibold text-[#10233a]">이메일</dt><dd><a href={siteOperator.emailHref} className="break-all underline underline-offset-4">{siteOperator.email}</a></dd></div>
            </dl>
          </section>
        </article>
      </div>
    </main>
  );
}
