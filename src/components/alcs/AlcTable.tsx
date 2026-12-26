"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  Download,
  ExternalLink,
  FileUp,
  Plus,
  Search,
  X,
} from "lucide-react";
import { apiFetch, toQuery } from "@/lib/client/api";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  Skeleton,
} from "@/components/ui/primitives";
import {
  LinkStatusBadge,
  Pill,
  SharedBadge,
} from "@/components/ui/StatusBadge";

interface ProfileCell {
  url: string | null;
  status: string;
  shared: boolean;
  adminConfirmed: boolean;
}
interface AlcRow {
  _id: string;
  alcCode: string;
  alcName: string;
  district: string | null;
  isActive: boolean;
  facebook: ProfileCell;
  instagram: ProfileCell;
  youtube?: ProfileCell;
  requiresReview: boolean;
}
interface ListResponse {
  items: AlcRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}
interface Meta {
  totalActive: number;
  inactive: number;
  requiresReview: number;
  districts: string[];
  hasUnassignedDistrict: boolean;
  facebookStatus: Record<string, number>;
  youtubeStatus?: Record<string, number>;
  instagramStatus: Record<string, number>;
}

const FILTER_KEYS = [
  "q",
  "district",
  "platform",
  "linkStatus",
  "review",
  "shared",
  "active",
  "sort",
  "order",
  "page",
] as const;

export function AlcTable({
  canEdit,
  canImport,
}: {
  canEdit: boolean;
  canImport: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filters = useMemo(
    () =>
      Object.fromEntries(
        FILTER_KEYS.map((k) => [k, params.get(k) ?? ""]),
      ) as Record<(typeof FILTER_KEYS)[number], string>,
    [params],
  );

  const [data, setData] = useState<ListResponse | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState(filters.q);

  const setFilters = useCallback(
    (
      patch: Partial<Record<(typeof FILTER_KEYS)[number], string>>,
      resetPage = true,
    ) => {
      const next = {
        ...filters,
        ...patch,
        ...(resetPage && !("page" in patch) ? { page: "" } : {}),
      };
      const qs = toQuery(next);
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [filters, pathname, router],
  );

  // Debounce the search box into the URL.
  useEffect(() => {
    if (search === filters.q) return;
    const t = setTimeout(() => setFilters({ q: search }), 300);
    return () => clearTimeout(t);
  }, [search, filters.q, setFilters]);

  const listQuery = toQuery({ ...filters, pageSize: 25 });
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await apiFetch<ListResponse>(`/api/alcs?${listQuery}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load ALCs");
    } finally {
      setLoading(false);
    }
  }, [listQuery]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    apiFetch<Meta>("/api/alcs/meta")
      .then(setMeta)
      .catch(() => setMeta(null));
  }, []);

  const sortBy = (col: string) => {
    if (filters.sort === col || (!filters.sort && col === "alcCode"))
      setFilters({
        sort: col,
        order: filters.order === "desc" ? "asc" : "desc",
      });
    else setFilters({ sort: col, order: "asc" });
  };
  const SortIcon = ({ col }: { col: string }) => {
    const active = filters.sort === col || (!filters.sort && col === "alcCode");
    if (!active) return null;
    return filters.order === "desc" ? (
      <ArrowDown className="size-3" />
    ) : (
      <ArrowUp className="size-3" />
    );
  };

  const hasFilters = FILTER_KEYS.some(
    (k) => k !== "page" && k !== "sort" && k !== "order" && filters[k],
  );
  const exportHref = (format: "xlsx" | "csv") =>
    `/api/alcs/export?${toQuery({ ...filters, page: "", format })}`;

  return (
    <>
      {/* Title, actions and totals stay pinned under the nav while the list scrolls (phones: too tall, so not pinned). */}
      <div className="z-30 -mx-4 mb-5 bg-[#eef0ff]/85 px-4 pb-1 pt-1 backdrop-blur-md sm:sticky sm:top-20 sm:-mx-8 sm:px-8">
        <PageHeader
          title="ALC Management"
          description="Authorised Learning Centres and their Instagram, Facebook and YouTube links."
          actions={
            <>
              <a
                href={exportHref("xlsx")}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="size-4" /> Excel
              </a>
              <a
                href={exportHref("csv")}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="size-4" /> CSV
              </a>
              {canImport && (
                <Link
                  href="/imports"
                  className="inline-flex h-9 items-center gap-2 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  <FileUp className="size-4" /> Import
                </Link>
              )}
              {canEdit && (
                <Link
                  href="/alcs/new"
                  className="inline-flex h-9 items-center gap-2 rounded-md bg-brand-700 px-3 text-sm font-medium text-white hover:bg-brand-800"
                >
                  <Plus className="size-4" /> Add ALC
                </Link>
              )}
            </>
          }
        />

        {/* Summary strip */}
        <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <SummaryTile label="Active ALCs" value={meta?.totalActive} />
          <SummaryTile
            label="Require review"
            value={meta?.requiresReview}
            tone="amber"
            onClick={() => setFilters({ review: filters.review ? "" : "true" })}
            active={!!filters.review}
          />
          <SummaryTile
            label="Valid Facebook links"
            value={meta?.facebookStatus.VALID ?? (meta ? 0 : undefined)}
            suffix={meta ? `/ ${meta.totalActive}` : undefined}
          />
          <SummaryTile
            label="Valid Instagram links"
            value={meta?.instagramStatus.VALID ?? (meta ? 0 : undefined)}
            suffix={meta ? `/ ${meta.totalActive}` : undefined}
          />
          <SummaryTile
            label="Valid YouTube links"
            value={meta?.youtubeStatus?.VALID ?? (meta ? 0 : undefined)}
            suffix={meta ? `/ ${meta.totalActive}` : undefined}
          />
        </div>
      </div>

      <Card>
        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-4">
          <div className="relative min-w-[220px] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400"
              aria-hidden
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by ALC code or name"
              aria-label="Search ALCs"
              className="input pl-9"
            />
          </div>
          {/* Only useful when there is more than one district to choose from (never for a single-district DCU). */}
          {meta &&
            meta.districts.length + (meta.hasUnassignedDistrict ? 1 : 0) >
              1 && (
              <select
                aria-label="District"
                className="input w-auto"
                value={filters.district}
                onChange={(e) => setFilters({ district: e.target.value })}
              >
                <option value="">All districts</option>
                {meta?.hasUnassignedDistrict && (
                  <option value="__none__">District not set</option>
                )}
                {meta?.districts.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            )}
          <select
            aria-label="Platform"
            className="input w-auto"
            value={filters.platform}
            onChange={(e) => setFilters({ platform: e.target.value })}
          >
            <option value="">All platforms</option>
            <option value="FACEBOOK">Facebook</option>
            <option value="INSTAGRAM">Instagram</option>
            <option value="YOUTUBE">YouTube</option>
          </select>
          <select
            aria-label="Link status"
            className="input w-auto"
            value={filters.linkStatus}
            onChange={(e) => setFilters({ linkStatus: e.target.value })}
          >
            <option value="">Any link status</option>
            <option value="VALID">Valid</option>
            <option value="NEEDS_REVIEW">Needs review</option>
            <option value="INVALID">Invalid</option>
            <option value="MISSING">Missing</option>
          </select>
          <select
            aria-label="Active status"
            className="input w-auto"
            value={filters.active || "true"}
            onChange={(e) =>
              setFilters({
                active: e.target.value === "true" ? "" : e.target.value,
              })
            }
          >
            <option value="true">Active</option>
            <option value="false">Inactive</option>
            <option value="all">All</option>
          </select>
          <label className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700">
            <input
              type="checkbox"
              className="accent-brand-700"
              checked={!!filters.shared}
              onChange={(e) =>
                setFilters({ shared: e.target.checked ? "true" : "" })
              }
            />
            Shared links
          </label>
          {hasFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearch("");
                router.replace(pathname, { scroll: false });
              }}
            >
              <X className="size-3.5" /> Clear
            </Button>
          )}
        </div>

        {/* Table */}
        {error ? (
          <ErrorState message={error} onRetry={load} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="border-b-2 border-slate-200 text-xs font-semibold text-slate-500">
                <tr>
                  <Th onClick={() => sortBy("alcCode")}>
                    ALC Code <SortIcon col="alcCode" />
                  </Th>
                  <Th onClick={() => sortBy("alcName")}>
                    ALC Name <SortIcon col="alcName" />
                  </Th>
                  <Th onClick={() => sortBy("district")}>
                    District <SortIcon col="district" />
                  </Th>
                  <th className="px-4 py-2.5">Facebook</th>
                  <th className="px-4 py-2.5">Instagram</th>
                  <th className="px-4 py-2.5">YouTube</th>
                  <th className="px-4 py-2.5">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading && !data
                  ? Array.from({ length: 8 }).map((_, i) => (
                      <tr key={i}>
                        {Array.from({ length: 7 }).map((__, j) => (
                          <td key={j} className="px-4 py-3">
                            <Skeleton className="h-4 w-full max-w-[140px]" />
                          </td>
                        ))}
                      </tr>
                    ))
                  : data?.items.map((a) => (
                      <tr
                        key={a._id}
                        className={`hover:bg-slate-50 ${loading ? "opacity-60" : ""}`}
                      >
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-[13px] text-slate-900">
                          <Link
                            href={`/alcs/${a._id}`}
                            className="hover:text-brand-700 hover:underline"
                          >
                            {a.alcCode}
                          </Link>
                        </td>
                        <td className="px-4 py-3">
                          <Link
                            href={`/alcs/${a._id}`}
                            className="font-medium text-slate-900 hover:text-brand-700"
                          >
                            {a.alcName}
                          </Link>
                          {!a.isActive && (
                            <span className="ml-2">
                              <Pill>Inactive</Pill>
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                          {a.district ?? (
                            <span className="text-slate-400">Not set</span>
                          )}
                        </td>
                        <ProfileTd p={a.facebook} />
                        <ProfileTd p={a.instagram} />
                        <ProfileTd
                          p={
                            a.youtube ?? {
                              url: null,
                              status: "MISSING",
                              shared: false,
                              adminConfirmed: false,
                            }
                          }
                        />
                        <td className="px-4 py-3">
                          {a.requiresReview ? (
                            <Pill tone="amber">Required</Pill>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
            {data && data.items.length === 0 && !loading && (
              <EmptyState
                title={
                  hasFilters ? "No ALCs match these filters" : "No ALCs yet"
                }
                description={
                  hasFilters
                    ? "Try changing or clearing the filters."
                    : "Import the ALC Excel file to get started."
                }
                action={
                  !hasFilters && canImport ? (
                    <Link
                      href="/imports"
                      className="inline-flex h-9 items-center gap-2 rounded-md bg-brand-700 px-4 text-sm font-medium text-white hover:bg-brand-800"
                    >
                      <FileUp className="size-4" /> Import ALCs
                    </Link>
                  ) : undefined
                }
              />
            )}
          </div>
        )}
        {data && (
          <Pagination
            page={data.page}
            totalPages={data.totalPages}
            total={data.total}
            pageSize={data.pageSize}
            onPage={(p) => setFilters({ page: String(p) }, false)}
          />
        )}
      </Card>
    </>
  );
}

function Th({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <th className="px-4 py-2.5">
      <button
        onClick={onClick}
        className="inline-flex items-center gap-1 hover:text-slate-800"
      >
        {children}
      </button>
    </th>
  );
}

function ProfileTd({ p }: { p: ProfileCell }) {
  return (
    <td className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <LinkStatusBadge status={p.status} confirmed={p.adminConfirmed} />
        {p.shared && <SharedBadge />}
        {p.url && (
          <a
            href={p.url}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded p-0.5 text-slate-400 hover:text-brand-700"
            aria-label="Open profile in a new tab"
            title={p.url}
          >
            <ExternalLink className="size-3.5" />
          </a>
        )}
      </div>
    </td>
  );
}

function SummaryTile({
  label,
  value,
  suffix,
  tone,
  onClick,
  active,
}: {
  label: string;
  value?: number;
  suffix?: string;
  tone?: "amber";
  onClick?: () => void;
  active?: boolean;
}) {
  const content = (
    <>
      <p className="text-xs font-medium text-slate-500">{label}</p>
      {value === undefined ? (
        <Skeleton className="mt-2 h-6 w-16" />
      ) : (
        <p
          className={`mt-1 text-2xl font-semibold tabular-nums ${tone === "amber" && value > 0 ? "text-amber-700" : "text-slate-900"}`}
        >
          {value.toLocaleString("en-IN")}
          {suffix && (
            <span className="ml-1 text-sm font-normal text-slate-400">
              {suffix}
            </span>
          )}
        </p>
      )}
    </>
  );
  const cls = `rounded-lg border bg-white p-4 text-left ${active ? "border-amber-400 ring-2 ring-amber-100" : "border-slate-200"}`;
  return onClick ? (
    <button
      onClick={onClick}
      className={`${cls} transition-colors hover:border-slate-300`}
      aria-pressed={active}
    >
      {content}
    </button>
  ) : (
    <div className={cls}>{content}</div>
  );
}
