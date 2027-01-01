/**
 * Which dashboard a signed-in admin sees.
 * SUPER = super admin (everything) · MRCU = district admin over several districts (regional view)
 * DCU = district admin over one district (district dashboard + ALC tools)
 */
export type ViewMode = "SUPER" | "MRCU" | "DCU";

export interface RoleLike {
  role: string;
  assignedDistricts?: string[];
}

export function viewMode(admin: RoleLike): ViewMode {
  if (admin.role === "SUPER_ADMIN") return "SUPER";
  return (admin.assignedDistricts?.length ?? 0) > 1 ? "MRCU" : "DCU";
}

/** Everyone lands on the dashboard; it covers the admin's own district(s). */
export function homePath(_admin: RoleLike): string {
  return "/dcu";
}

export interface NavItem {
  href: string;
  label: string;
}

const PUBLIC_NAV: NavItem[] = [{ href: "/login", label: "Log in" }];

const DCU_NAV: NavItem[] = [
  { href: "/dcu", label: "Dashboard" },
  { href: "/tracking", label: "Daily Tracking" },
  { href: "/alcs", label: "ALCs" },
  { href: "/facebook-pages", label: "Facebook Pages" },
  { href: "/imports", label: "Upload list" },
];

/** MRCU and super admin get everything a DCU has, across all their districts, plus the district views. */
const REGIONAL_NAV: NavItem[] = [
  { href: "/dcu", label: "Dashboard" },
  { href: "/overview", label: "Districts" },
  { href: "/status", label: "Daily Status" },
  { href: "/tracking", label: "Daily Tracking" },
  { href: "/alcs", label: "ALCs" },
  { href: "/facebook-pages", label: "Facebook Pages" },
  { href: "/imports", label: "Upload list" },
];

/** MRCU only follows the region: no Facebook Pages linking, list uploads or daily ticking (DCUs do those). */
const MRCU_NAV: NavItem[] = REGIONAL_NAV.filter((i) => !["/facebook-pages", "/imports", "/tracking"].includes(i.href));

const NAV: Record<ViewMode, NavItem[]> = { DCU: DCU_NAV, MRCU: MRCU_NAV, SUPER: REGIONAL_NAV };

export function navItems(admin: RoleLike | null): NavItem[] {
  return admin ? NAV[viewMode(admin)] : PUBLIC_NAV;
}
