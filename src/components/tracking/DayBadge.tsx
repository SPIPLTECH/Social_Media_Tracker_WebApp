import { Lozenge, type LozengeTone } from "@/components/ui/StatusBadge";

export type DayStatusValue = "POSTED" | "NO_HASHTAG" | "NO_POST_YET" | "NOT_POSTED" | "NOT_TRACKABLE" | "NOT_CONNECTED" | "NOT_CHECKED" | "UNAVAILABLE" | "NO_ACCOUNT" | "FUTURE";

const CFG: Record<DayStatusValue, { label: string; tone: LozengeTone }> = {
  POSTED: { label: "Posted", tone: "success" },
  NOT_POSTED: { label: "Not posted", tone: "removed" },
  NO_POST_YET: { label: "Not yet", tone: "removed" },
  NOT_TRACKABLE: { label: "Personal account", tone: "moved" },
  NOT_CONNECTED: { label: "Not connected", tone: "moved" },
  NO_HASHTAG: { label: "No hashtag", tone: "moved" },
  UNAVAILABLE: { label: "Unavailable", tone: "default" },
  NOT_CHECKED: { label: "No post yet", tone: "default" },
  NO_ACCOUNT: { label: "No account", tone: "default" },
  FUTURE: { label: "—", tone: "default" },
};

/** Posted / Not posted / No data lozenge used across the status pages. */
export function DayBadge({ status }: { status: DayStatusValue }) {
  const c = CFG[status] ?? CFG.NOT_CHECKED;
  return <Lozenge tone={c.tone}>{c.label}</Lozenge>;
}
