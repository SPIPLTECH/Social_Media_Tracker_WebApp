import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth/server";
import { homePath } from "@/lib/roles";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  // Only allow same-site relative redirects after sign-in; otherwise each role lands on its own home.
  const target = next && next.startsWith("/") && !next.startsWith("//") ? next : null;
  const admin = await getCurrentAdmin().catch(() => null);
  if (admin) redirect(target ?? homePath(admin));

  return (
    <div className="mx-auto mt-10 max-w-sm rounded-[28px] bg-white px-6 py-10 shadow-xl sm:px-10">
      <h1 className="text-2xl font-semibold text-slate-900">Login</h1>
      <div className="mt-6">
        <LoginForm next={target} />
      </div>
    </div>
  );
}
