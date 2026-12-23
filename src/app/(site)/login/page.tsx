import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CalendarCheck2, LineChart, ShieldCheck } from "lucide-react";
import { getCurrentAdmin } from "@/lib/auth/server";
import { homePath } from "@/lib/roles";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Log in" };

const FEATURES = [
  { icon: CalendarCheck2, title: "Daily posting status", text: "Instagram and Facebook of every ALC, checked through the day." },
  { icon: LineChart, title: "Views and trends", text: "District and ALC-wise totals, ready by 6 PM." },
  { icon: ShieldCheck, title: "Your districts only", text: "DCU, MRCU and admin logins each see their own area." },
];

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  // Only allow same-site relative redirects after sign-in; otherwise each role lands on its own home.
  const target = next && next.startsWith("/") && !next.startsWith("//") ? next : null;
  const admin = await getCurrentAdmin().catch(() => null);
  if (admin) redirect(target ?? homePath(admin));

  return (
    <div className="mx-auto grid max-w-5xl overflow-hidden rounded-[28px] bg-white shadow-xl lg:mt-4 lg:grid-cols-2">
      <section className="relative hidden overflow-hidden bg-gradient-to-br from-brand-600 via-brand-500 to-sky-brand p-10 text-white lg:block">
        <div className="pointer-events-none absolute -right-20 -top-20 size-72 rounded-full bg-white/10" aria-hidden />
        <div className="pointer-events-none absolute -bottom-24 -left-16 size-80 rounded-full bg-white/10" aria-hidden />
        <div className="relative">
          <span className="inline-flex items-center rounded-full bg-white/15 px-3 py-1 text-xs font-medium backdrop-blur">Vidarbha AI Awareness Campaign</span>
          <h2 className="mt-6 text-3xl font-semibold leading-tight">Every ALC post, tracked automatically.</h2>
          <p className="mt-3 text-sm leading-6 text-white/80">Campaign Dashboard for the six districts of Vidarbha East.</p>
          <ul className="mt-10 space-y-5">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-4">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/15 backdrop-blur" aria-hidden>
                  <Icon className="size-5" />
                </span>
                <div>
                  <p className="text-sm font-medium">{title}</p>
                  <p className="text-sm text-white/75">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="px-6 py-10 sm:px-12 lg:py-14">
        <div className="mx-auto max-w-sm">
          <h1 className="text-2xl font-semibold text-slate-900">Welcome back</h1>
          <p className="mt-1.5 text-sm text-slate-500">Log in with your DCU, MRCU or admin account.</p>
          <div className="mt-8">
            <LoginForm next={target} />
          </div>
          <p className="mt-8 text-center text-xs text-slate-400">Forgot your password? Contact the campaign admin.</p>
        </div>
      </section>
    </div>
  );
}
