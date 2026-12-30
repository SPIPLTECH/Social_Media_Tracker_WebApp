"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ExternalLink, Pencil, Power, RotateCcw } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { describeIssue, type LinkIssue } from "@/lib/social-links";
import { Button, Card, CardHeader, ErrorState, PageHeader, Skeleton } from "@/components/ui/primitives";
import { LinkStatusBadge, Pill, SharedBadge } from "@/components/ui/StatusBadge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { AlcForm, type AlcPayload } from "./AlcForm";

interface Profile {
  url: string | null;
  raw: string | null;
  status: string;
  issues: string[];
  alternateUrls: string[];
  source: "IMPORT" | "ADMIN";
  adminConfirmed: boolean;
  confirmedAt: string | null;
}
interface Detail {
  alc: {
    _id: string;
    alcCode: string;
    alcName: string;
    originalExcelId: string | null;
    district: string | null;
    memberName: string | null;
    email: string | null;
    isActive: boolean;
    reviewNotes: string | null;
    facebookPageId?: string | null;
    facebookPartner?: { pageId?: string | null; pageName?: string | null; requestedPageId?: string | null; requestedAt?: string | null } | null;
    facebook: Profile;
    instagram: Profile;
    youtube?: Profile;
    youtubeSync?: { status: string; lastSuccessAt: string | null; error: string | null; channelTitle: string | null; subscriberCount: number | null };
    instagramSync?: { status: string; lastSuccessAt: string | null; lastCheckedAt: string | null; error: string | null; followersCount: number | null; mediaCount: number | null; accountName: string | null };
    originalImport: { fileName: string; rowNumber: number; importedAt: string; batchId: string; values: Record<string, string | null> } | null;
    createdAt: string;
    updatedAt: string;
  };
  sharedWith: { facebook: { _id: string; alcCode: string; alcName: string }[]; instagram: { _id: string; alcCode: string; alcName: string }[] };
  recentPosts: { _id: string; permalink: string | null; productType: string | null; mediaType: string | null; likeCount: number | null; commentsCount: number | null; publishedAt: string; publishedDate: string; caption: string | null }[];
  history: { _id: string; action: string; actorEmail: string | null; changes: { field: string; from: unknown; to: unknown }[]; createdAt: string }[];
}

const ACTION_LABELS: Record<string, string> = {
  ALC_CREATED: "Created",
  ALC_UPDATED: "Updated",
  ALC_DEACTIVATED: "Deactivated",
  ALC_REACTIVATED: "Reactivated",
  ALC_LINK_CONFIRMED: "Link confirmed",
  TRACKING_MARKED: "Post check recorded",
  TRACKING_CLEARED: "Post check cleared",
};

const fmtDate = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
const fmtValue = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));

export function AlcDetail({ id, canEdit }: { id: string; canEdit: boolean }) {
  const toast = useToast();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await apiFetch<Detail>(`/api/alcs/${id}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load ALC");
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  async function patch(body: Record<string, unknown>, key: string, success: string) {
    setBusy(key);
    try {
      setData(await apiFetch<Detail>(`/api/alcs/${id}`, { method: "PATCH", body: JSON.stringify(body) }));
      toast.success(success);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function save(values: AlcPayload) {
    if (Object.keys(values).length === 0) return setEditing(false);
    if (await patch(values, "save", "ALC details saved")) setEditing(false);
  }

  if (error) return <Card><ErrorState message={error} onRetry={load} /></Card>;
  if (!data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const { alc, sharedWith, history, recentPosts } = data;

  return (
    <>
      <PageHeader
        back={{ href: "/alcs", label: "All ALCs" }}
        title={alc.alcName}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{alc.alcCode}</span>
            {!alc.isActive && <Pill tone="red">Inactive</Pill>}
          </span>
        }
        actions={
          canEdit &&
          !editing && (
            <>
              <Button variant="secondary" onClick={() => setEditing(true)}>
                <Pencil className="size-4" /> Edit
              </Button>
              {alc.isActive ? (
                <Button variant="secondary" onClick={() => setConfirmDeactivate(true)}>
                  <Power className="size-4" /> Deactivate
                </Button>
              ) : (
                <Button variant="secondary" loading={busy === "active"} onClick={() => patch({ isActive: true }, "active", "ALC reactivated")}>
                  <RotateCcw className="size-4" /> Reactivate
                </Button>
              )}
            </>
          )
        }
      />

      {editing ? (
        <Card className="mb-6">
          <CardHeader title="Edit ALC" description="Links are re-validated on save. The original imported values are kept unchanged for audit." />
          <div className="p-5">
            <AlcForm
              mode="edit"
              initial={{
                alcCode: alc.alcCode,
                alcName: alc.alcName,
                district: alc.district ?? "",
                facebookUrl: alc.facebook.url ?? alc.facebook.raw ?? "",
                instagramUrl: alc.instagram.url ?? alc.instagram.raw ?? "",
                youtubeUrl: alc.youtube?.url ?? alc.youtube?.raw ?? "",
                facebookPageId: alc.facebookPageId ?? "",
                reviewNotes: alc.reviewNotes ?? "",
              }}
              submitting={busy === "save"}
              onSubmit={save}
              onCancel={() => setEditing(false)}
            />
          </div>
        </Card>
      ) : (
        <div className="mb-6 grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-1">
            <CardHeader title="Centre information" />
            <dl className="divide-y divide-slate-100 text-sm">
              <Row label="ALC code" value={<span className="font-mono">{alc.alcCode}</span>} />
              <Row label="ALC name" value={alc.alcName} />
              <Row label="District" value={alc.district} />
              <Row label="Original Excel ID" value={alc.originalExcelId} />
              {alc.reviewNotes && <Row label="Review notes" value={<span className="whitespace-pre-line">{alc.reviewNotes}</span>} />}
              <Row label="Last updated" value={fmtDate(alc.updatedAt)} />
            </dl>
          </Card>
          <div className="space-y-6 lg:col-span-2">
            <ProfileCard
              platform="Facebook"
              profile={alc.facebook}
              shared={sharedWith.facebook}
              canEdit={canEdit}
              busy={busy === "fb"}
              onConfirm={(v) => patch({ confirmFacebook: v }, "fb", v ? "Facebook link confirmed" : "Confirmation removed")}
            />
            <ProfileCard
              platform="Instagram"
              profile={alc.instagram}
              shared={sharedWith.instagram}
              canEdit={canEdit}
              busy={busy === "ig"}
              onConfirm={(v) => patch({ confirmInstagram: v }, "ig", v ? "Instagram link confirmed" : "Confirmation removed")}
            />
            <OtherLinks alc={alc} />
          </div>
        </div>
      )}

      <InstagramActivity sync={alc.instagramSync} posts={recentPosts} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Original imported values"
            description={alc.originalImport ? `${alc.originalImport.fileName} · row ${alc.originalImport.rowNumber} · ${fmtDate(alc.originalImport.importedAt)}` : "This ALC was added manually."}
            actions={
              alc.originalImport && canEdit ? (
                <Link href={`/imports/${alc.originalImport.batchId}`} className="text-sm font-medium text-brand-700 hover:underline">
                  View import
                </Link>
              ) : undefined
            }
          />
          {alc.originalImport && (
            <dl className="divide-y divide-slate-100 text-sm">
              {Object.entries(alc.originalImport.values).map(([k, v]) => (
                <Row key={k} label={k} value={v === null ? null : <span className="whitespace-pre-wrap break-all font-mono text-[12.5px]">{v}</span>} />
              ))}
            </dl>
          )}
        </Card>

        <Card>
          <CardHeader title="Change history" description="Every administrative change to this ALC." />
          {history.length === 0 ? (
            <p className="px-5 py-6 text-sm text-slate-500">No changes since import.</p>
          ) : (
            <ol className="divide-y divide-slate-100">
              {history.map((h) => (
                <li key={h._id} className="px-5 py-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">{ACTION_LABELS[h.action] ?? h.action}</span>
                    <span className="text-xs text-slate-500">
                      {h.actorEmail ?? "system"} · {fmtDate(h.createdAt)}
                    </span>
                  </div>
                  {h.changes.length > 0 && (
                    <ul className="mt-1.5 space-y-0.5 text-xs text-slate-600">
                      {h.changes.map((c, i) => (
                        <li key={i} className="break-all">
                          <span className="font-medium">{c.field}</span>: <span className="text-slate-400 line-through">{fmtValue(c.from)}</span> → {fmtValue(c.to)}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={confirmDeactivate}
        title="Deactivate this ALC?"
        message={
          <>
            <strong>{alc.alcName}</strong> will be hidden from active lists and excluded from tracking. All its data and history are kept, and you can reactivate it at any time.
          </>
        }
        confirmLabel="Deactivate"
        danger
        loading={busy === "active"}
        onCancel={() => setConfirmDeactivate(false)}
        onConfirm={async () => {
          if (await patch({ isActive: false }, "active", "ALC deactivated")) setConfirmDeactivate(false);
        }}
      />
    </>
  );
}

const SYNC_LABEL: Record<string, string> = {
  OK: "Tracked automatically",
  PENDING: "Waiting for first check",
  NOT_PROFESSIONAL: "Can't track: personal account or username not found",
  NO_HANDLE: "Can't track: no valid Instagram username",
  ERROR: "Last check failed",
};

function InstagramActivity({ sync, posts }: { sync: Detail["alc"]["instagramSync"]; posts: Detail["recentPosts"] }) {
  const status = sync?.status ?? "PENDING";
  return (
    <Card className="mb-6">
      <CardHeader
        title="Instagram activity"
        description={`${SYNC_LABEL[status] ?? status}${sync?.lastSuccessAt ? ` · last checked ${fmtDate(sync.lastSuccessAt)}` : ""}`}
        actions={
          sync?.followersCount !== null && sync?.followersCount !== undefined ? (
            <span className="text-sm text-slate-600">
              <span className="font-semibold text-slate-900">{sync.followersCount.toLocaleString("en-IN")}</span> followers · {sync.mediaCount ?? 0} posts
            </span>
          ) : undefined
        }
      />
      {status === "ERROR" && sync?.error && <p className="border-b border-slate-100 px-5 py-2 text-xs text-red-700">{sync.error}</p>}
      {posts.length === 0 ? (
        <p className="px-5 py-6 text-sm text-slate-500">{status === "OK" ? "No posts found on this account yet." : "No posts detected yet."}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {posts.map((p) => (
            <li key={p._id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2.5 text-sm">
              <span className="w-28 shrink-0 text-slate-600">{new Date(p.publishedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}</span>
              <Pill tone={p.productType === "REELS" ? "navy" : "slate"}>{p.productType === "REELS" ? "Reel" : p.mediaType === "CAROUSEL_ALBUM" ? "Carousel" : p.mediaType === "VIDEO" ? "Video" : "Post"}</Pill>
              <span className="min-w-0 flex-1 truncate text-slate-600">{p.caption ?? ""}</span>
              <span className="text-xs text-slate-500">
                {p.likeCount ?? "–"} likes · {p.commentsCount ?? "–"} comments
              </span>
              {p.permalink && (
                <a href={p.permalink} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline" aria-label="Open post">
                  <ExternalLink className="size-3.5" />
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-3 gap-3 px-5 py-2.5">
      <dt className="text-slate-500">{label}</dt>
      <dd className="col-span-2 min-w-0 text-slate-900">{value ?? <span className="text-slate-400">Not provided</span>}</dd>
    </div>
  );
}

function ProfileCard({
  platform,
  profile,
  shared,
  canEdit,
  busy,
  onConfirm,
}: {
  platform: string;
  profile: Profile;
  shared: { _id: string; alcCode: string; alcName: string }[];
  canEdit: boolean;
  busy: boolean;
  onConfirm: (value: boolean) => void;
}) {
  const visibleIssues = profile.issues.filter((i) => i !== "TRACKING_PARAMS_REMOVED");
  const canConfirm = canEdit && !profile.adminConfirmed && profile.status !== "INVALID" && (profile.status !== "VALID" || shared.length > 0);

  return (
    <Card>
      <CardHeader
        title={`${platform} profile`}
        actions={
          <div className="flex items-center gap-1.5">
            <LinkStatusBadge status={profile.status} />
            {shared.length > 0 && <SharedBadge />}
          </div>
        }
      />
      <div className="space-y-3 p-5 text-sm">
        {profile.url ? (
          <a href={profile.url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1.5 break-all font-medium text-brand-700 hover:underline">
            {profile.url} <ExternalLink className="size-3.5 shrink-0" />
          </a>
        ) : (
          <p className="text-slate-500">No usable profile link.</p>
        )}
        {profile.raw && profile.raw !== profile.url && (
          <p className="text-xs text-slate-500">
            Entered as: <span className="break-all font-mono">{profile.raw}</span>
          </p>
        )}
        {visibleIssues.length > 0 && (
          <ul className="space-y-1">
            {visibleIssues.map((i) => (
              <li key={i} className="flex gap-2 text-slate-700">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber-500" />
                {describeIssue(i as LinkIssue)}
              </li>
            ))}
          </ul>
        )}
        {profile.alternateUrls.length > 0 && (
          <div className="text-xs text-slate-600">
            Other links provided:
            <ul className="mt-1 space-y-0.5">
              {profile.alternateUrls.map((u) => (
                <li key={u}>
                  <a href={u} target="_blank" rel="noopener noreferrer" className="break-all text-brand-700 hover:underline">
                    {u}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
        {shared.length > 0 && (
          <p className="rounded-md bg-violet-50 px-3 py-2 text-xs text-violet-800">
            Also used by:{" "}
            {shared.map((s, i) => (
              <span key={s._id}>
                {i > 0 && ", "}
                <Link href={`/alcs/${s._id}`} className="font-medium underline">
                  {s.alcCode} {s.alcName}
                </Link>
              </span>
            ))}
          </p>
        )}
        {profile.adminConfirmed && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="size-3.5" />
              {profile.status === "MISSING" ? "Admin confirmed this ALC has no profile on this platform" : "Confirmed by an admin"}
              {profile.confirmedAt && ` · ${fmtDate(profile.confirmedAt)}`}
            </span>
            {canEdit && (
              <button onClick={() => onConfirm(false)} disabled={busy} className="font-medium underline disabled:opacity-50">
                Undo
              </button>
            )}
          </div>
        )}
        {canConfirm && (
          <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
            <Button size="sm" variant="secondary" loading={busy} onClick={() => onConfirm(true)}>
              <CheckCircle2 className="size-3.5" />
              {profile.status === "MISSING" ? "Confirm no profile exists" : "Mark as checked"}
            </Button>
            <span className="text-xs text-slate-500">
              {profile.status === "MISSING" ? "Use when the ALC has confirmed it has no account." : "Open the link first and confirm it is the correct ALC profile."}
            </span>
          </div>
        )}
      </div>
    </Card>
  );
}

/** The YouTube channel link and its automatic tracking state. */
function OtherLinks({ alc }: { alc: Detail["alc"] }) {
  const rows: { label: string; profile?: Profile; note: string }[] = [
    {
      label: "YouTube channel",
      profile: alc.youtube,
      note:
        alc.youtubeSync?.status === "OK"
          ? `Tracked automatically${alc.youtubeSync.channelTitle ? ` · ${alc.youtubeSync.channelTitle}` : ""}`
          : alc.youtubeSync?.error ?? "Tracked automatically (YouTube Data API)",
    },
  ];
  return (
    <Card>
      <CardHeader title="YouTube" description="Add or change the channel link with Edit." />
      <ul className="divide-y divide-slate-100 text-sm">
        {rows.map((r) => (
          <li key={r.label} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
            <div className="min-w-0">
              <p className="font-medium text-slate-900">{r.label}</p>
              <p className="text-xs text-slate-500">{r.profile?.url ? r.note : "Not added"}</p>
            </div>
            {r.profile?.url ? (
              <a href={r.profile.url} target="_blank" rel="noopener noreferrer" className="max-w-full truncate text-sm text-brand-700 hover:underline">
                {r.profile.url.replace(/^https?:\/\//, "")}
              </a>
            ) : r.profile?.raw ? (
              <span className="text-xs text-amber-700">Link not recognised: {r.profile.raw}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
