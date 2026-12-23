/**
 * Lozenges: compact rounded status pills with a dot. Tones follow the theme's semantic colours
 * (success / removed / moved / inprogress / new / default). Text always accompanies colour.
 */

export type LozengeTone = "success" | "removed" | "moved" | "inprogress" | "new" | "default";

const TONES: Record<LozengeTone, { subtle: string; bold: string }> = {
  success: { subtle: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15", bold: "bg-emerald-600 text-white" },
  removed: { subtle: "bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15", bold: "bg-red-600 text-white" },
  moved: { subtle: "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20", bold: "bg-amber-300 text-slate-900" },
  inprogress: { subtle: "bg-slate-100 text-slate-800 ring-1 ring-inset ring-slate-900/10", bold: "bg-brand-600 text-white" },
  new: { subtle: "bg-violet-50 text-violet-800 ring-1 ring-inset ring-violet-700/15", bold: "bg-violet-700 text-white" },
  default: { subtle: "bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-900/5", bold: "bg-slate-600 text-white" },
};

export function Lozenge({ tone = "default", bold = false, children, title }: { tone?: LozengeTone; bold?: boolean; children: React.ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex max-w-full items-center truncate whitespace-nowrap gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium leading-4 ${bold ? TONES[tone].bold : TONES[tone].subtle}`}>
      <span className="size-1.5 shrink-0 rounded-full bg-current opacity-70" aria-hidden />
      {children}
    </span>
  );
}

export type LinkStatusValue = "VALID" | "NEEDS_REVIEW" | "INVALID" | "MISSING";

const LINK: Record<LinkStatusValue, { label: string; tone: LozengeTone }> = {
  VALID: { label: "Valid", tone: "success" },
  NEEDS_REVIEW: { label: "Needs review", tone: "moved" },
  INVALID: { label: "Invalid", tone: "removed" },
  MISSING: { label: "Missing", tone: "default" },
};

export function LinkStatusBadge({ status, confirmed }: { status: string; confirmed?: boolean }) {
  const c = LINK[(status as LinkStatusValue) in LINK ? (status as LinkStatusValue) : "MISSING"];
  return (
    <Lozenge tone={c.tone} title={confirmed ? "Confirmed by an admin" : undefined}>
      {c.label}
      {confirmed && <span className="sr-only"> (confirmed by admin)</span>}
    </Lozenge>
  );
}

const PILL_TONE = { slate: "default", amber: "moved", navy: "inprogress", red: "removed", green: "success" } as const;

export function Pill({ children, tone = "slate" }: { children: React.ReactNode; tone?: keyof typeof PILL_TONE }) {
  return <Lozenge tone={PILL_TONE[tone]}>{children}</Lozenge>;
}

export function SharedBadge() {
  return (
    <Lozenge tone="new" title="This profile link is also used by another ALC">
      Shared
    </Lozenge>
  );
}
