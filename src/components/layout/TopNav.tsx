"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, Building2, CalendarDays, FileUp, Home, Layers, LayoutDashboard, LogIn, LogOut, Map, Menu, X } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { homePath, navItems, viewMode, type RoleLike } from "@/lib/roles";
import { useToast } from "@/components/ui/Toast";

export interface NavUser extends RoleLike {
  name: string;
  email: string;
}

const ICONS: Record<string, typeof Home> = {
  "/overview": Layers,
  "/dcu": LayoutDashboard,
  "/status": Map,
  "/tracking": CalendarDays,
  "/alcs": Building2,
  "/imports": FileUp,
};

const ROLE_LABEL = { SUPER: "Super admin", MRCU: "Regional · MRCU", DCU: "District · DCU" } as const;

function Logo({ href }: { href: string }) {
  return (
    <Link href={href} aria-label="Home" className="flex shrink-0 items-center rounded-lg p-0.5 hover:opacity-80">
      <span className="flex size-9 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-sky-brand text-white shadow-md shadow-brand-600/30" aria-hidden>
        <BarChart3 className="size-4" />
      </span>
    </Link>
  );
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

/**
 * App chrome. Signed out: a minimal top bar with Log in only.
 * Signed in: top bar + left sidebar navigation (drawer on small screens).
 */
export function AppFrame({ user, children }: { user: NavUser | null; children: React.ReactNode }) {
  const pathname = usePathname();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const items = navItems(user);
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  useEffect(() => setOpen(false), [pathname]);

  async function signOut() {
    setSigningOut(true);
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
      window.location.assign("/");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sign out failed");
      setSigningOut(false);
    }
  }

  if (!user) {
    return (
      <div className="min-h-screen">
        <header className="sticky top-0 z-40 bg-[#eef0ff]/85 px-3 py-3 backdrop-blur-md sm:px-6">
          <div className="glass mx-auto flex h-14 max-w-6xl items-center rounded-2xl px-3 sm:px-4">
            <Logo href="/" />
            {pathname !== "/login" && (
              <Link href="/login" className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-md bg-brand-600 px-4 text-sm font-medium text-white shadow-sm shadow-brand-600/30 hover:bg-brand-700">
                <LogIn className="size-4" aria-hidden /> Log in
              </Link>
            )}
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-3 py-5 sm:px-6">{children}</main>
        <footer className="mx-auto flex max-w-6xl flex-wrap justify-center gap-x-5 gap-y-1 px-4 pb-6 text-xs text-slate-500">
          <Link href="/privacy" className="hover:text-brand-700">
            Privacy Policy
          </Link>
          <Link href="/terms" className="hover:text-brand-700">
            Terms of Service
          </Link>
          <Link href="/data-deletion" className="hover:text-brand-700">
            Data Deletion
          </Link>
        </footer>
      </div>
    );
  }

  const mode = viewMode(user);
  const scopeLabel = user.assignedDistricts?.length ? user.assignedDistricts.join(", ") : "All districts";

  const sidebar = (
    <nav aria-label="Primary" className="flex h-full flex-col">
      <div className="px-5 pb-4 pt-5">
        <p className="text-xs font-medium text-slate-500">Vidarbha East</p>
        <p className="mt-0.5 truncate text-sm font-semibold text-slate-900" title={scopeLabel}>
          {scopeLabel}
        </p>
      </div>
      <ul className="space-y-0.5 px-3">
        {items.map((i) => {
          const Icon = ICONS[i.href] ?? Home;
          const active = isActive(i.href);
          return (
            <li key={i.href}>
              <Link
                href={i.href}
                aria-current={active ? "page" : undefined}
                className={`flex h-11 items-center gap-3 rounded-xl px-4 text-sm transition-colors ${
                  active ? "bg-brand-600 font-medium text-white shadow-md shadow-brand-600/30" : "text-slate-500 hover:bg-brand-50 hover:text-brand-700"
                }`}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                <span className="truncate">{i.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="mt-auto p-3">
        <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-sky-brand text-[11px] font-semibold text-white" aria-hidden>
            {initials(user.name)}
          </span>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-medium text-slate-900" title={user.email}>
              {user.name}
            </p>
            <p className="truncate text-xs text-slate-500">{ROLE_LABEL[mode]}</p>
          </div>
        </div>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen">
      {/* Solid band (incl. the gap around the bar) so page content never shows above/behind the nav while scrolling. */}
      <header className="sticky top-0 z-40 bg-[#eef0ff]/85 px-3 py-3 backdrop-blur-md">
        <div className="glass flex h-14 items-center gap-2 rounded-2xl px-3">
          <button onClick={() => setOpen(true)} className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden" aria-label="Open navigation">
            <Menu className="size-5" />
          </button>
          <Logo href={homePath(user)} />
          <button
            onClick={signOut}
            disabled={signingOut}
            className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
          >
            <LogOut className="size-4" aria-hidden />
            <span className="hidden sm:inline">Log out</span>
          </button>
        </div>
      </header>

      <div className="flex">
        <aside className="sticky top-20 hidden h-[calc(100vh-5rem)] w-60 shrink-0 p-3 pr-0 pt-0 lg:block"><div className="glass h-full rounded-2xl">{sidebar}</div></aside>

        {open && (
          <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
            <div className="absolute inset-0 bg-slate-950/30 backdrop-blur-sm" onClick={() => setOpen(false)} />
            <div className="absolute inset-y-0 left-0 w-64 bg-white shadow-xl">
              <button onClick={() => setOpen(false)} className="absolute right-3 top-4 rounded-md p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Close navigation">
                <X className="size-5" />
              </button>
              {sidebar}
            </div>
          </div>
        )}

        <main className="min-w-0 flex-1">
          <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 lg:py-8">{children}</div>
        </main>
      </div>
    </div>
  );
}
