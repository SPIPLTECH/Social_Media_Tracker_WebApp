"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";
import { apiFetch } from "@/lib/client/api";
import { Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/Toast";

interface PendingPage {
  pageId: string;
  suggestedAlcId: string | null;
  suggestedAlc: string | null;
  pageName: string | null;
  username: string | null;
  firstSeenAt: string;
}
interface AlcOption {
  _id: string;
  alcCode: string;
  alcName: string;
  district: string | null;
  connected: boolean;
}
interface LinkedPage {
  _id: string;
  alcCode: string;
  alcName: string;
  district: string | null;
  pageId: string;
  pageName: string | null;
  connectionStatus: "CONNECTED" | "EXPIRED";
  connectedAt: string | null;
  syncStatus: string;
  lastSuccessAt: string | null;
  syncError: string | null;
}
interface Status {
  linked: LinkedPage[];
  configured: boolean;
  accountName: string | null;
  tokenExpiresAt: string | null;
  daysLeft: number | null;
  expiringSoon: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  pending: PendingPage[];
  alcs: AlcOption[];
}

const when = (d: string | null) => (d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "—");

/**
 * Facebook Pages the centres gave the central account access to. Matching Pages are linked automatically by the
 * sync; the ones listed here need the admin to pick the ALC once.
 */
export function FacebookPagesBoard() {
  const toast = useToast();
  const [data, setData] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await apiFetch<Status>("/api/facebook/central-pages"));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load");
    }
  }, []);
  useEffect(() => {
    let alive = true;
    apiFetch<Status>("/api/facebook/central-pages")
      .then((d) => alive && setData(d))
      .catch((err) => alive && setError(err instanceof Error ? err.message : "Could not load"));
    return () => {
      alive = false;
    };
  }, []);

  const freeAlcs = useMemo(() => (data?.alcs ?? []).filter((a) => !a.connected), [data]);

  async function post(body: Record<string, unknown>, key: string, success: (r: Record<string, unknown>) => string) {
    setBusy(key);
    try {
      const r = await apiFetch<Record<string, unknown>>("/api/facebook/central-pages", { method: "POST", body: JSON.stringify(body) });
      toast.success(success(r));
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <>
      <PageHeader
        title="Facebook Pages"
        description="Centres give the central account Facebook access to their Page. Pages that match an ALC are linked automatically; link the rest here once."
        actions={
          <Button
            variant="secondary"
            loading={busy === "refresh"}
            onClick={() => post({ action: "refresh" }, "refresh", (r) => (r.status === "OK" ? `${r.pages} Pages read · ${r.linked} linked · ${r.pending} waiting` : String(r.status)))}
          >
            <RefreshCw className="size-4" aria-hidden /> Check now
          </Button>
        }
      />

      {!data ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="space-y-5">
          <Card>
            <div className="flex flex-wrap items-start gap-3 p-5 text-sm">
              {data.configured && !data.expiringSoon ? (
                <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-hidden />
              ) : (
                <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" aria-hidden />
              )}
              <div className="space-y-1 text-slate-700">
                {data.configured ? (
                  <>
                    <p>
                      Central account: <strong>{data.accountName}</strong> · last checked {when(data.lastSyncAt)}
                    </p>
                    <p className={data.expiringSoon ? "font-medium text-amber-700" : ""}>
                      {data.tokenExpiresAt ? `Token valid until ${when(data.tokenExpiresAt)}` : "Token does not expire"}
                      {data.daysLeft !== null && ` (${data.daysLeft} days left)`}
                      {data.expiringSoon && " - put a new FB_CENTRAL_USER_TOKEN in the settings before it expires (already linked Pages keep working)."}
                    </p>
                  </>
                ) : (
                  <p>Central account not set up yet: add FB_CENTRAL_USER_TOKEN in the settings.</p>
                )}
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Linked Pages" description={`${data.linked.length} ALC(s) whose Facebook Page is read automatically`} />
            {data.linked.length === 0 ? (
              <EmptyState title="No Pages linked yet" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                    <tr>
                      <th className="px-5 py-2.5">ALC</th>
                      <th className="px-4 py-2.5">Facebook Page</th>
                      <th className="px-4 py-2.5">Linked</th>
                      <th className="px-4 py-2.5">Last read</th>
                      <th className="px-4 py-2.5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.linked.map((l) => {
                      const ok = l.connectionStatus === "CONNECTED";
                      return (
                        <tr key={l._id}>
                          <td className="px-5 py-3">
                            <Link href={`/alcs/${l._id}`} className="font-mono text-[13px] text-brand-700 hover:underline">
                              {l.alcCode}
                            </Link>
                            <p className="text-slate-700">{l.alcName}</p>
                          </td>
                          <td className="px-4 py-3">
                            <a href={`https://www.facebook.com/${l.pageId}`} target="_blank" rel="noopener noreferrer" className="text-slate-900 hover:text-brand-700 hover:underline">
                              {l.pageName ?? l.pageId}
                            </a>
                          </td>
                          <td className="px-4 py-3 text-slate-600">{when(l.connectedAt)}</td>
                          <td className="px-4 py-3">
                            <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${ok ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>
                              {l.connectionStatus === "EXPIRED" ? "Access removed - ask the centre to give access again" :  l.lastSuccessAt ? when(l.lastSuccessAt) : "Waiting for first read"}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Button
                              variant="ghost"
                              size="sm"
                              loading={busy === `u${l._id}`}
                              onClick={() => {
                                if (window.confirm(`Unlink ${l.pageName ?? "this Page"} from ${l.alcCode}? Its posts will no longer be read for this ALC.`))
                                  void post({ action: "unlink", alcId: l._id }, `u${l._id}`, () => `${l.alcCode} unlinked`);
                              }}
                            >
                              Unlink
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title="Waiting for an ALC" description={`${data.pending.length} Page(s) shared with the central account and not linked yet`} />
            {data.pending.length === 0 ? (
              <EmptyState title="Nothing waiting" description="New Pages appear here within about 30 minutes after the central account accepts the invite." />
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.pending.map((p) => (
                  <li key={p.pageId} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <a href={`https://www.facebook.com/${p.pageId}`} target="_blank" rel="noopener noreferrer" className="font-medium text-slate-900 hover:text-brand-700 hover:underline">
                        {p.pageName ?? p.pageId}
                      </a>
                      <p className="text-xs text-slate-500">
                        Page ID {p.pageId} · seen {when(p.firstSeenAt)}
                      </p>
                    </div>
                    <select
                      aria-label={`ALC for ${p.pageName ?? p.pageId}`}
                      className="input w-full sm:w-72"
                      value={choice[p.pageId] ?? (p.suggestedAlcId && freeAlcs.some((a) => a._id === p.suggestedAlcId) ? p.suggestedAlcId : "")}
                      onChange={(e) => setChoice((c) => ({ ...c, [p.pageId]: e.target.value }))}
                    >
                      <option value="">Choose the ALC…</option>
                      {freeAlcs.map((a) => (
                        <option key={a._id} value={a._id}>
                          {a.alcCode} · {a.alcName}
                          {a.district ? ` (${a.district})` : ""}
                        </option>
                      ))}
                    </select>
                    <Button
                      variant="primary"
                      disabled={!(choice[p.pageId] ?? (p.suggestedAlcId && freeAlcs.some((a) => a._id === p.suggestedAlcId) ? p.suggestedAlcId : ""))}
                      loading={busy === p.pageId}
                      onClick={() => post({ action: "link", pageId: p.pageId, alcId: choice[p.pageId] ?? p.suggestedAlcId }, p.pageId, (r) => `${r.pageName ?? "Page"} linked to ${r.alcCode}`)}
                    >
                      Link
                    </Button>
                    <Button variant="ghost" size="sm" disabled={busy === `x${p.pageId}`} onClick={() => post({ action: "ignore", pageId: p.pageId, ignored: true }, `x${p.pageId}`, () => "Hidden")}>
                      Not an ALC
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
