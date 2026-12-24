import type { Metadata } from "next";
import { CheckCircle2, Link2, ShieldCheck, TriangleAlert } from "lucide-react";

export const metadata: Metadata = { title: "Connect Facebook Page" };

const ERRORS: Record<string, (q: Record<string, string>) => string> = {
  alc: (q) => `ALC code "${q.alc ?? ""}" was not found. Check the code and try again.`,
  no_match: (q) =>
    `The Page you chose${q.pages ? ` (${q.pages})` : ""} does not match the Facebook link registered for ALC ${q.alc ?? ""}. Ask your DCU to update the Facebook link, then connect again.`,
  no_pages: () => "No Facebook Page was found on this Facebook account. Log in with the account that manages your centre's Page.",
  cancelled: () => "The connection was cancelled on Facebook. You can try again any time.",
  expired: () => "The connection took too long or was opened in another browser. Please start again.",
  failed: () => "Facebook did not complete the connection. Please try again in a few minutes.",
  not_configured: () => "Facebook connection is not set up yet. Please contact the campaign team.",
};

/** Public page where a centre connects its own Facebook Page so its posts are tracked automatically. */
export default async function ConnectPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const q = await searchParams;
  const error = q.error ? (ERRORS[q.error] ?? ERRORS.failed)(q) : null;
  const connected = q.status === "connected";

  return (
    <div className="mx-auto max-w-lg">
      <div className="glass rounded-[28px] p-7 sm:p-9">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-[#1877f2] text-white shadow-md" aria-hidden>
          <Link2 className="size-6" />
        </span>
        <h1 className="mt-5 text-2xl font-semibold text-slate-900">Connect your Facebook Page</h1>
        <p className="mt-1.5 text-sm leading-6 text-slate-600">
          Connect your centre&apos;s Facebook Page once, and your campaign posts are counted automatically every day.
        </p>
        <p className="mt-1 text-sm text-slate-500">अपना Facebook Page एक बार जोड़ें - आपकी पोस्ट अपने-आप गिनी जाएँगी।</p>

        {connected && (
          <p role="status" className="mt-6 flex gap-2.5 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              <strong>{q.page}</strong> is connected for ALC {q.alc}. Your Facebook posts will now be tracked automatically.
            </span>
          </p>
        )}
        {error && (
          <p role="alert" className="mt-6 flex gap-2.5 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{error}</span>
          </p>
        )}

        <form action="/api/facebook/connect" method="get" className="mt-6 space-y-4">
          <div>
            <label htmlFor="alc" className="label">
              Your ALC code
            </label>
            <input id="alc" name="alc" required inputMode="numeric" pattern="[A-Za-z0-9-]{3,20}" defaultValue={q.alc ?? ""} placeholder="e.g. 14210047" className="input h-11 rounded-xl" />
          </div>
          <button type="submit" className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#1877f2] text-[15px] font-medium text-white shadow-sm hover:bg-[#166fe5]">
            <Link2 className="size-4" aria-hidden />
            Connect Facebook Page
          </button>
        </form>

        <ul className="mt-6 space-y-2 text-xs leading-5 text-slate-500">
          <li className="flex gap-2">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-600" aria-hidden />
            We only read your Page&apos;s own posts (link, time, likes). We never post, message or see your personal profile.
          </li>
          <li className="flex gap-2">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-600" aria-hidden />
            Log in with the Facebook account that manages the Page, and choose only your centre&apos;s Page.
          </li>
        </ul>
      </div>
    </div>
  );
}
