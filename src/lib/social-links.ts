/**
 * Normalisation and classification of the social links supplied by ALCs: Facebook, Instagram
 * and YouTube channel.
 *
 * Pure string analysis only - no network requests. Share links (facebook.com/share/...) and
 * similar redirects cannot be resolved without visiting Meta, so they are flagged for admin
 * review instead of being guessed.
 */

export const PLATFORMS = ["FACEBOOK", "INSTAGRAM", "YOUTUBE"] as const;
export type Platform = (typeof PLATFORMS)[number];

/** ALC document field that holds each platform's link. */
export const PLATFORM_FIELD = {
  FACEBOOK: "facebook",
  INSTAGRAM: "instagram",
  YOUTUBE: "youtube",
} as const satisfies Record<Platform, string>;
export type ProfileField = (typeof PLATFORM_FIELD)[Platform];
export const PROFILE_FIELDS = Object.values(PLATFORM_FIELD) as ProfileField[];

export const PLATFORM_LABEL: Record<Platform, string> = {
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
  YOUTUBE: "YouTube",
};

export const LINK_STATUSES = ["VALID", "NEEDS_REVIEW", "INVALID", "MISSING"] as const;
export type LinkStatus = (typeof LINK_STATUSES)[number];

export const LINK_ISSUES = {
  MISSING: { severity: "missing", label: "No link provided" },
  PLACEHOLDER: { severity: "missing", label: "Placeholder text instead of a link (e.g. 'No')" },
  EMAIL_ADDRESS: { severity: "invalid", label: "Email address entered instead of a profile link" },
  PLAIN_TEXT: { severity: "invalid", label: "Plain text / name entered instead of a profile link" },
  NOT_A_PROFILE: { severity: "invalid", label: "Value cannot be interpreted as a profile" },
  WRONG_PLATFORM: { severity: "invalid", label: "Link belongs to a different platform" },
  INVITE_LINK: { severity: "invalid", label: "Generic invite link that does not identify a profile" },
  USERNAME_ONLY: { severity: "info", label: "Username only - converted to a profile URL" },
  USERNAME_ONLY_UNCONFIRMED: { severity: "review", label: "Username only - profile URL could not be confirmed" },
  HANDLE_FROM_TEXT: { severity: "info", label: "Profile handle extracted from surrounding text" },
  SHARE_LINK: { severity: "info", label: "Share link - the Page is found automatically" },
  POST_OR_REEL_LINK: { severity: "review", label: "Link points to a post/reel/video, not a profile" },
  MULTIPLE_LINKS: { severity: "review", label: "More than one link provided - first one used" },
  GROUP_LINK: { severity: "review", label: "Link points to a group, not a page/profile" },
  CUSTOM_URL: { severity: "review", label: "Old-style custom channel URL - add the @handle or /channel/ link" },
  TRACKING_PARAMS_REMOVED: { severity: "info", label: "Tracking parameters removed" },
  VIDEO_LINK: { severity: "info", label: "Video link - the channel is found automatically" },
} as const;

export type LinkIssue = keyof typeof LINK_ISSUES;
type Severity = (typeof LINK_ISSUES)[LinkIssue]["severity"];

export interface NormalizedLink {
  raw: string | null;
  url: string | null;
  handle: string | null;
  /** Stable comparison key used for duplicate detection across ALCs. */
  dedupeKey: string | null;
  status: LinkStatus;
  issues: LinkIssue[];
  alternateUrls: string[];
}

const PLACEHOLDERS = new Set(["no", "na", "n/a", "nil", "none", "null", "-", "--", ".", "0", "not available", "nahi", "no account"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL_RE = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:facebook\.com|fb\.com|fb\.me|fb\.watch|instagram\.com|instagr\.am)\/[^\s"'<>]*/gi;
const ANY_URL_RE = /https?:\/\/[^\s"'<>]+/gi;

const FB_HOSTS = new Set(["facebook.com", "www.facebook.com", "m.facebook.com", "web.facebook.com", "mbasic.facebook.com", "fb.com", "www.fb.com", "fb.me", "fb.watch"]);
const IG_HOSTS = new Set(["instagram.com", "www.instagram.com", "m.instagram.com", "instagr.am", "www.instagr.am"]);

const FB_CONTENT_SEGMENTS = new Set(["reel", "reels", "watch", "videos", "video.php", "posts", "photo", "photo.php", "photos", "story.php", "permalink.php", "stories", "events", "hashtag"]);
const FB_RESERVED = new Set(["login", "login.php", "home.php", "marketplace", "dialog", "sharer", "sharer.php", "plugins", "help", "settings", "notifications", "messages", "search"]);
const IG_CONTENT_SEGMENTS = new Set(["p", "reel", "reels", "tv"]);
const IG_RESERVED = new Set(["explore", "accounts", "direct", "invites", "about", "legal", "developer", "web", "challenge"]);

const IG_USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/;
const FB_USERNAME_RE = /^[A-Za-z0-9.\-]{5,50}$/;

function statusFromIssues(issues: LinkIssue[]): LinkStatus {
  const severities = new Set<Severity>(issues.map((i) => LINK_ISSUES[i].severity));
  if (severities.has("missing")) return "MISSING";
  if (severities.has("invalid")) return "INVALID";
  if (severities.has("review")) return "NEEDS_REVIEW";
  return "VALID";
}

function result(raw: string | null, partial: Partial<NormalizedLink> & { issues: LinkIssue[] }): NormalizedLink {
  const issues = Array.from(new Set(partial.issues));
  return {
    raw,
    url: partial.url ?? null,
    handle: partial.handle ?? null,
    dedupeKey: partial.dedupeKey ?? null,
    alternateUrls: partial.alternateUrls ?? [],
    issues,
    status: statusFromIssues(issues),
  };
}

function toUrl(candidate: string): URL | null {
  const withScheme = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
  try {
    return new URL(withScheme.replace(/[)\].,;]+$/, ""));
  } catch {
    return null;
  }
}

function extractUrls(text: string): string[] {
  const found = text.match(URL_RE) ?? text.match(ANY_URL_RE) ?? [];
  return found.map((u) => u.trim()).filter(Boolean);
}

function cleanRaw(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).replace(/ /g, " ").trim();
  return s.length ? s : null;
}

function splitPath(u: URL): string[] {
  return u.pathname.split("/").map((s) => decodeURIComponent(s).trim()).filter(Boolean);
}

/* ─────────────────────────── Facebook ─────────────────────────── */

function analyseFacebookUrl(u: URL): Omit<NormalizedLink, "raw" | "status" | "alternateUrls"> {
  const issues: LinkIssue[] = [];
  const host = u.hostname.toLowerCase();
  if (!FB_HOSTS.has(host)) return { url: null, handle: null, dedupeKey: null, issues: ["WRONG_PLATFORM"] };
  if (u.search && !u.pathname.startsWith("/profile.php")) issues.push("TRACKING_PARAMS_REMOVED");

  const segs = splitPath(u);
  const first = (segs[0] ?? "").toLowerCase();

  if (host === "fb.watch") {
    return { url: `https://fb.watch/${segs.join("/")}`, handle: null, dedupeKey: `fb:watch:${segs.join("/")}`, issues: [...issues, "POST_OR_REEL_LINK"] };
  }
  if (host === "fb.me") {
    const handle = segs[0] ?? null;
    return handle
      ? { url: `https://www.facebook.com/${handle}`, handle, dedupeKey: `fb:user:${handle.toLowerCase()}`, issues }
      : { url: null, handle: null, dedupeKey: null, issues: ["NOT_A_PROFILE"] };
  }
  if (!first) return { url: null, handle: null, dedupeKey: null, issues: ["NOT_A_PROFILE"] };

  if (first === "profile.php") {
    const id = u.searchParams.get("id")?.replace(/\D/g, "");
    if (!id) return { url: null, handle: null, dedupeKey: null, issues: ["NOT_A_PROFILE"] };
    const extraParams = [...u.searchParams.keys()].some((k) => k !== "id");
    if (extraParams || u.hash) issues.push("TRACKING_PARAMS_REMOVED");
    return { url: `https://www.facebook.com/profile.php?id=${id}`, handle: null, dedupeKey: `fb:id:${id}`, issues };
  }
  if (first === "share") {
    // /share/<code>, /share/r/<code> (reel), /share/v/<code> (video), /share/p/<code> (post)
    const kind = segs.length >= 3 ? segs[1].toLowerCase() : null;
    const path = segs.join("/");
    const contentShare = kind === "r" || kind === "v" || kind === "p";
    return {
      url: `https://www.facebook.com/${path}/`,
      handle: null,
      dedupeKey: `fb:share:${path}`, // share codes are case-sensitive
      issues: [...issues, "SHARE_LINK", ...(contentShare ? (["POST_OR_REEL_LINK"] as LinkIssue[]) : [])],
    };
  }
  if (first === "people" && segs.length >= 3) {
    const id = segs[2].replace(/\D/g, "");
    return { url: `https://www.facebook.com/people/${segs[1]}/${segs[2]}/`, handle: null, dedupeKey: id ? `fb:id:${id}` : null, issues };
  }
  if (first === "pages" && segs.length >= 2) {
    const id = segs[segs.length - 1].replace(/\D/g, "");
    return { url: `https://www.facebook.com/${segs.join("/")}/`, handle: null, dedupeKey: id ? `fb:id:${id}` : `fb:page:${segs[1].toLowerCase()}`, issues };
  }
  if (first === "groups") {
    const g = segs[1] ?? "";
    return { url: `https://www.facebook.com/groups/${g}/`, handle: null, dedupeKey: g ? `fb:group:${g.toLowerCase()}` : null, issues: [...issues, "GROUP_LINK"] };
  }
  if (FB_CONTENT_SEGMENTS.has(first)) {
    return { url: `https://www.facebook.com/${segs.join("/")}`, handle: null, dedupeKey: `fb:content:${segs.join("/")}`, issues: [...issues, "POST_OR_REEL_LINK"] };
  }
  if (FB_RESERVED.has(first)) return { url: null, handle: null, dedupeKey: null, issues: ["NOT_A_PROFILE"] };

  // Vanity username, possibly followed by /posts/..., /videos/... etc.
  const handle = segs[0];
  const second = (segs[1] ?? "").toLowerCase();
  if (second && FB_CONTENT_SEGMENTS.has(second)) {
    return { url: `https://www.facebook.com/${segs.join("/")}`, handle, dedupeKey: `fb:user:${handle.toLowerCase()}`, issues: [...issues, "POST_OR_REEL_LINK"] };
  }
  if (segs.length > 1) issues.push("TRACKING_PARAMS_REMOVED");
  return { url: `https://www.facebook.com/${handle}`, handle, dedupeKey: `fb:user:${handle.toLowerCase()}`, issues };
}

export function normalizeFacebookLink(value: unknown): NormalizedLink {
  const raw = cleanRaw(value);
  if (!raw) return result(raw, { issues: ["MISSING"] });
  if (PLACEHOLDERS.has(raw.toLowerCase())) return result(raw, { issues: ["PLACEHOLDER"] });
  if (EMAIL_RE.test(raw)) return result(raw, { issues: ["EMAIL_ADDRESS"] });

  const urls = extractUrls(raw);
  if (urls.length === 0) {
    const candidate = raw.replace(/^@/, "");
    if (/\s/.test(candidate)) return result(raw, { issues: ["PLAIN_TEXT"] });
    if (FB_USERNAME_RE.test(candidate) && /[A-Za-z]/.test(candidate)) {
      return result(raw, {
        url: `https://www.facebook.com/${candidate}`,
        handle: candidate,
        dedupeKey: `fb:user:${candidate.toLowerCase()}`,
        issues: ["USERNAME_ONLY_UNCONFIRMED"],
      });
    }
    return result(raw, { issues: ["NOT_A_PROFILE"] });
  }

  const parsed = urls.map(toUrl).filter((u): u is URL => u !== null);
  if (parsed.length === 0) return result(raw, { issues: ["NOT_A_PROFILE"] });
  const fbUrls = parsed.filter((u) => FB_HOSTS.has(u.hostname.toLowerCase()));
  if (fbUrls.length === 0) return result(raw, { issues: ["WRONG_PLATFORM"] });

  const primary = analyseFacebookUrl(fbUrls[0]);
  const alternates = fbUrls.slice(1).map((u) => analyseFacebookUrl(u).url).filter((u): u is string => !!u);
  const issues = [...primary.issues];
  if (alternates.length > 0) issues.push("MULTIPLE_LINKS");
  return result(raw, { ...primary, issues, alternateUrls: alternates });
}

/* ─────────────────────────── Instagram ─────────────────────────── */

function igProfile(handle: string, issues: LinkIssue[]): Omit<NormalizedLink, "raw" | "status" | "alternateUrls"> {
  return { url: `https://www.instagram.com/${handle}/`, handle, dedupeKey: `ig:user:${handle.toLowerCase()}`, issues };
}

function analyseInstagramUrl(u: URL, surroundingText: string): Omit<NormalizedLink, "raw" | "status" | "alternateUrls"> {
  const issues: LinkIssue[] = [];
  const host = u.hostname.toLowerCase();
  if (!IG_HOSTS.has(host)) return { url: null, handle: null, dedupeKey: null, issues: ["WRONG_PLATFORM"] };
  if (u.search) issues.push("TRACKING_PARAMS_REMOVED");

  const segs = splitPath(u);
  const first = (segs[0] ?? "").toLowerCase();
  if (!first) return { url: null, handle: null, dedupeKey: null, issues: ["NOT_A_PROFILE"] };

  if (first === "invites") {
    // Instagram's share text looks like: "I'm on Instagram as @handle. Install the app ..."
    const m = surroundingText.match(/@([A-Za-z0-9._]{1,30})/);
    const handle = m?.[1]?.replace(/\.+$/, "");
    if (handle && IG_USERNAME_RE.test(handle)) return igProfile(handle, ["HANDLE_FROM_TEXT"]);
    return { url: null, handle: null, dedupeKey: null, issues: ["INVITE_LINK"] };
  }
  if (IG_CONTENT_SEGMENTS.has(first)) {
    const code = segs[1] ?? "";
    const kind = first === "reels" ? "reel" : first;
    return {
      url: code ? `https://www.instagram.com/${kind}/${code}/` : null,
      handle: null,
      dedupeKey: code ? `ig:${kind}:${code}` : null,
      issues: [...issues, "POST_OR_REEL_LINK"],
    };
  }
  if (first === "stories" && segs[1]) {
    const handle = segs[1];
    return IG_USERNAME_RE.test(handle) ? igProfile(handle, [...issues, "TRACKING_PARAMS_REMOVED"]) : { url: null, handle: null, dedupeKey: null, issues: ["NOT_A_PROFILE"] };
  }
  if (IG_RESERVED.has(first)) return { url: null, handle: null, dedupeKey: null, issues: ["NOT_A_PROFILE"] };

  const handle = segs[0];
  if (!IG_USERNAME_RE.test(handle)) return { url: null, handle: null, dedupeKey: null, issues: ["NOT_A_PROFILE"] };
  // A handle followed by /reel/<code> or /p/<code> is still a content link.
  if (segs[1] && IG_CONTENT_SEGMENTS.has(segs[1].toLowerCase())) {
    return { ...igProfile(handle, issues), issues: [...issues, "POST_OR_REEL_LINK"] };
  }
  return igProfile(handle, issues);
}

export function normalizeInstagramLink(value: unknown): NormalizedLink {
  const raw = cleanRaw(value);
  if (!raw) return result(raw, { issues: ["MISSING"] });
  if (PLACEHOLDERS.has(raw.toLowerCase())) return result(raw, { issues: ["PLACEHOLDER"] });
  if (EMAIL_RE.test(raw)) return result(raw, { issues: ["EMAIL_ADDRESS"] });

  const urls = extractUrls(raw);
  if (urls.length === 0) {
    const candidate = raw.replace(/^@/, "").trim();
    if (/\s/.test(candidate)) {
      const m = raw.match(/@([A-Za-z0-9._]{1,30})/);
      if (m && /[A-Za-z]/.test(m[1])) return result(raw, igProfile(m[1].replace(/\.+$/, ""), ["HANDLE_FROM_TEXT"]));
      return result(raw, { issues: ["PLAIN_TEXT"] });
    }
    // Usernames must contain a letter; values like "14.210335" are mistyped codes, not handles.
    if (IG_USERNAME_RE.test(candidate) && /[A-Za-z]/.test(candidate) && !/^\.|\.$/.test(candidate)) {
      return result(raw, igProfile(candidate, ["USERNAME_ONLY"]));
    }
    return result(raw, { issues: ["NOT_A_PROFILE"] });
  }

  const parsed = urls.map(toUrl).filter((u): u is URL => u !== null);
  if (parsed.length === 0) return result(raw, { issues: ["NOT_A_PROFILE"] });
  const igUrls = parsed.filter((u) => IG_HOSTS.has(u.hostname.toLowerCase()));
  if (igUrls.length === 0) return result(raw, { issues: ["WRONG_PLATFORM"] });

  const primary = analyseInstagramUrl(igUrls[0], raw);
  const alternates = igUrls.slice(1).map((u) => analyseInstagramUrl(u, raw).url).filter((u): u is string => !!u);
  const issues = [...primary.issues];
  if (alternates.length > 0) issues.push("MULTIPLE_LINKS");
  return result(raw, { ...primary, issues, alternateUrls: alternates });
}

/* ─────────────────────────── YouTube ─────────────────────────── */

const YT_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"]);
const YT_HANDLE_RE = /^[A-Za-z0-9._\-]{3,30}$/;
const YT_CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
const YT_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
/** "@handle" written anywhere in a cell (e.g. "Centre name\n@centrehandle"). */
const YT_HANDLE_IN_TEXT_RE = /(?:^|\s)@([A-Za-z0-9._-]{3,30})(?=\s|$)/;
const YT_URL_RE = /(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:youtube\.com|youtu\.be)\/[^\s"'<>]*/gi;

function ytHandle(handle: string, issues: LinkIssue[]): Omit<NormalizedLink, "raw" | "status" | "alternateUrls"> {
  return { url: `https://www.youtube.com/@${handle}`, handle, dedupeKey: `yt:handle:${handle.toLowerCase()}`, issues };
}

function analyseYoutubeUrl(u: URL): Omit<NormalizedLink, "raw" | "status" | "alternateUrls"> {
  const issues: LinkIssue[] = [];
  const host = u.hostname.toLowerCase();
  if (!YT_HOSTS.has(host)) return { url: null, handle: null, dedupeKey: null, issues: ["WRONG_PLATFORM"] };
  if (u.search) issues.push("TRACKING_PARAMS_REMOVED");
  const segs = splitPath(u);
  const first = segs[0] ?? "";
  // A video link: the sync finds the channel that uploaded it (videos.list), so it is still tracked.
  const videoId = host === "youtu.be" ? first : ["shorts", "live", "embed"].includes(first.toLowerCase()) ? segs[1] : first.toLowerCase() === "watch" ? u.searchParams.get("v") : null;
  if (videoId && YT_VIDEO_ID_RE.test(videoId)) {
    return { url: `https://www.youtube.com/watch?v=${videoId}`, handle: null, dedupeKey: `yt:video:${videoId}`, issues: [...issues, "VIDEO_LINK"] };
  }
  if (host === "youtu.be" || ["watch", "shorts", "live", "embed", "playlist"].includes(first.toLowerCase())) {
    return { url: null, handle: null, dedupeKey: null, issues: [...issues, "POST_OR_REEL_LINK"] };
  }
  if (first.startsWith("@")) {
    const handle = first.slice(1);
    if (!YT_HANDLE_RE.test(handle)) return { url: null, handle: null, dedupeKey: null, issues: ["NOT_A_PROFILE"] };
    return ytHandle(handle, segs.length > 1 ? [...issues, "TRACKING_PARAMS_REMOVED"] : issues);
  }
  if (first.toLowerCase() === "channel" && segs[1] && YT_CHANNEL_ID_RE.test(segs[1])) {
    return { url: `https://www.youtube.com/channel/${segs[1]}`, handle: null, dedupeKey: `yt:id:${segs[1]}`, issues };
  }
  if ((first.toLowerCase() === "c" || first.toLowerCase() === "user") && segs[1]) {
    const kind = first.toLowerCase();
    return { url: `https://www.youtube.com/${kind}/${segs[1]}`, handle: null, dedupeKey: `yt:${kind}:${segs[1].toLowerCase()}`, issues: [...issues, "CUSTOM_URL"] };
  }
  return { url: null, handle: null, dedupeKey: null, issues: ["NOT_A_PROFILE"] };
}

export function normalizeYoutubeLink(value: unknown): NormalizedLink {
  const raw = cleanRaw(value);
  if (!raw) return result(raw, { issues: ["MISSING"] });
  if (PLACEHOLDERS.has(raw.toLowerCase())) return result(raw, { issues: ["PLACEHOLDER"] });
  if (EMAIL_RE.test(raw) && !/youtu\.?be/i.test(raw)) return result(raw, { issues: ["EMAIL_ADDRESS"] });
  const urls = (raw.match(YT_URL_RE) ?? raw.match(ANY_URL_RE) ?? []).map((x) => x.trim());
  if (urls.length === 0) {
    const candidate = raw.replace(/^@/, "").trim();
    if (raw.startsWith("@") && YT_HANDLE_RE.test(candidate)) return result(raw, ytHandle(candidate, ["USERNAME_ONLY"]));
    if (YT_CHANNEL_ID_RE.test(candidate)) return result(raw, { url: `https://www.youtube.com/channel/${candidate}`, dedupeKey: `yt:id:${candidate}`, issues: [] });
    const inText = YT_HANDLE_IN_TEXT_RE.exec(raw);
    if (inText) return result(raw, ytHandle(inText[1], ["USERNAME_ONLY"]));
    return result(raw, { issues: [/\s/.test(candidate) ? "PLAIN_TEXT" : "NOT_A_PROFILE"] });
  }
  const parsed = urls.map(toUrl).filter((x): x is URL => x !== null);
  const ytUrls = parsed.filter((x) => YT_HOSTS.has(x.hostname.toLowerCase()));
  if (ytUrls.length === 0) return result(raw, { issues: [parsed.length ? "WRONG_PLATFORM" : "NOT_A_PROFILE"] });
  const primary = analyseYoutubeUrl(ytUrls[0]);
  const alternates = ytUrls.slice(1).map((x) => analyseYoutubeUrl(x).url).filter((x): x is string => !!x);
  return result(raw, { ...primary, issues: [...primary.issues, ...(alternates.length ? (["MULTIPLE_LINKS"] as LinkIssue[]) : [])], alternateUrls: alternates });
}

export function normalizeLink(platform: Platform, value: unknown): NormalizedLink {
  switch (platform) {
    case "FACEBOOK":
      return normalizeFacebookLink(value);
    case "INSTAGRAM":
      return normalizeInstagramLink(value);
    case "YOUTUBE":
      return normalizeYoutubeLink(value);
  }
}

/** A link we can store and track (not missing, not a placeholder, not unusable text). */
export const isUsableLink = (l: NormalizedLink) => !!l.url && l.status !== "INVALID" && l.status !== "MISSING";

export function describeIssue(issue: LinkIssue): string {
  return LINK_ISSUES[issue]?.label ?? issue;
}
