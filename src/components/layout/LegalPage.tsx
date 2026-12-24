import { LEGAL } from "@/lib/legal";

/** Shared layout for the public Privacy Policy, Terms and Data Deletion pages. */
export function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <article className="glass mx-auto max-w-3xl rounded-2xl px-6 py-8 sm:px-10 sm:py-10">
      <h1 className="text-2xl font-semibold text-slate-900 sm:text-3xl">{title}</h1>
      <p className="mt-1 text-sm text-slate-500">
        {LEGAL.service} · operated by {LEGAL.operator} · last updated {LEGAL.lastUpdated}
      </p>
      <div className="mt-8 space-y-6 text-[15px] leading-7 text-slate-700 [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-slate-900 [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-1">
        {children}
      </div>
    </article>
  );
}
