import type { Metadata } from "next";
import { CheckCircle2, Handshake, TriangleAlert } from "lucide-react";

export const metadata: Metadata = { title: "Connect Facebook Page" };

const RESULTS: Record<string, { ok: boolean; text: (q: Record<string, string>) => string }> = {
  REQUESTED: {
    ok: true,
    text: (q) =>
      `Request sent for ALC ${q.alc}. Open Facebook (Notifications) or Meta Business Suite on the account that manages your Page and approve the request from "CourseRanger / Soft Polynomials". Your posts are tracked automatically after you approve.`,
  },
  LINKED: { ok: true, text: (q) => `${q.page} is linked for ALC ${q.alc}. Your Facebook posts will now be tracked automatically.` },
  ALREADY_LINKED: { ok: true, text: (q) => `${q.page} is linked for ALC ${q.alc}. Your Facebook posts are tracked automatically.` },
  CHOOSE: { ok: true, text: () => "Several Pages were shared just now. Choose your centre's Page:" },
  NOT_SHARED: { ok: false, text: (q) => `Not approved yet for ALC ${q.alc}. Approve the request in Facebook, wait a minute and check again.` },
  BAD_PAGE_ID: { ok: false, text: () => "That is not a valid Facebook Page ID. Copy the number shown as \"Page ID\" in your Page's About → Page transparency." },
  PAGE_TAKEN: { ok: false, text: () => "This Page is already linked to another ALC. If this is wrong, please contact your DCU." },
  REQUEST_FAILED: { ok: false, text: () => "Facebook did not accept the request. Check the Page ID and try again." },
  NO_PAGE_LINK: { ok: false, text: (q) => `Enter your Page ID above to send the request for ALC ${q.alc}.` },
  ALC_NOT_FOUND: { ok: false, text: (q) => `ALC code "${q.alc ?? ""}" was not found. Check the code and try again.` },
  ASSIGN_FAILED: { ok: false, text: () => "Your Page approved the request, but we could not finish linking it. Please try again in a few minutes." },
  NOT_CONFIGURED: { ok: false, text: () => "This is not set up yet. Please contact the campaign team." },
  FAILED: { ok: false, text: () => "Facebook did not answer. Please try again in a few minutes." },
};

/**
 * Public page: a centre enters its ALC code and Facebook Page ID; we request read-only access to the Page
 * for the campaign's business portfolio, the centre approves it in Facebook, and tracking starts.
 */
export default async function PartnerPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const q = await searchParams;
  const result = q.result ? (RESULTS[q.result] ?? RESULTS.FAILED) : null;
  let choices: { id: string; name: string }[] = [];
  try {
    choices = q.result === "CHOOSE" && q.choices ? (JSON.parse(q.choices) as { id: string; name: string }[]).filter((c) => /^\d+$/.test(String(c.id))).slice(0, 20) : [];
  } catch {
    choices = [];
  }

  return (
    <div className="mx-auto max-w-lg">
      <div className="glass rounded-[28px] p-7 sm:p-9">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-[#1877f2] text-white shadow-md" aria-hidden>
          <Handshake className="size-6" />
        </span>
        <h1 className="mt-5 text-2xl font-semibold text-slate-900">Connect your Facebook Page</h1>

        {result && (
          <p role={result.ok ? "status" : "alert"} className={`mt-6 flex gap-2.5 rounded-xl px-4 py-3 text-sm ${result.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
            {result.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />}
            <span>{result.text(q)}</span>
          </p>
        )}
        {choices.length > 0 && (
          <ul className="mt-3 space-y-2">
            {choices.map((c) => (
              <li key={c.id}>
                <a
                  href={`/api/facebook/partner?${new URLSearchParams({ alc: q.alc ?? "", page: c.id })}`}
                  className="block rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-900 hover:border-brand-300 hover:text-brand-700"
                >
                  {c.name}
                </a>
              </li>
            ))}
          </ul>
        )}

        <form action="/api/facebook/partner" method="get" className="mt-6 space-y-4">
          <div>
            <label htmlFor="alc" className="label">
              Your ALC code
            </label>
            <input id="alc" name="alc" required inputMode="numeric" pattern="[A-Za-z0-9-]{3,20}" defaultValue={q.alc ?? ""} placeholder="e.g. 14210047" className="input h-11 rounded-xl" />
          </div>
          <div>
            <label htmlFor="pageId" className="label">
              Your Facebook Page ID
            </label>
            <input id="pageId" name="pageId" required inputMode="numeric" pattern="[0-9 ]{6,30}" placeholder="e.g. 1355702270968127" className="input h-11 rounded-xl" />
            <p className="mt-1.5 text-xs leading-5 text-slate-500">
              On Facebook open your Page → <strong>About</strong> → <strong>Page transparency</strong> and copy the <strong>Page ID</strong> number.
            </p>
          </div>
          <button type="submit" className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#1877f2] text-[15px] font-medium text-white shadow-sm hover:bg-[#166fe5]">
            <Handshake className="size-4" aria-hidden />
            Send request
          </button>
        </form>

        {q.alc && (
          <a
            href={`/api/facebook/partner?${new URLSearchParams({ alc: q.alc })}`}
            className="mt-3 inline-flex h-10 w-full items-center justify-center rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            I have approved it - check now
          </a>
        )}
      </div>
    </div>
  );
}
