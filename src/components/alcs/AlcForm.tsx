"use client";

import { useState } from "react";
import { Button } from "@/components/ui/primitives";

export interface AlcFormValues {
  alcCode: string;
  alcName: string;
  district: string;
  facebookUrl: string;
  instagramUrl: string;
  youtubeUrl: string;
  facebookPageId?: string;
  reviewNotes?: string;
}

export type AlcPayload = Partial<Record<keyof AlcFormValues, string | null>>;

export function AlcForm({
  mode,
  initial,
  submitting,
  onSubmit,
  onCancel,
  serverErrors,
  lockDistrict = false,
}: {
  mode: "create" | "edit";
  initial: AlcFormValues;
  submitting: boolean;
  onSubmit: (values: AlcPayload) => void;
  onCancel: () => void;
  serverErrors?: Record<string, string>;
  /** District admins with one district: the district is fixed. */
  lockDistrict?: boolean;
}) {
  const [v, setV] = useState<AlcFormValues>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof AlcFormValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const allErrors = { ...errors, ...serverErrors };

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (mode === "create" && !/^[A-Za-z0-9-]{3,20}$/.test(v.alcCode.trim())) errs.alcCode = "3-20 letters, digits or hyphens";
    if (v.alcName.trim().length < 2) errs.alcName = "ALC name is required";
    const linkKeys = ["facebookUrl", "instagramUrl", "youtubeUrl"] as const;
    if (mode === "create" && !linkKeys.some((k) => (v[k] ?? "").trim())) errs.links = "Add at least one social media link";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    // Send trimmed values; when editing, send only what changed so untouched links keep their source.
    const payload: AlcPayload = {};
    for (const key of Object.keys(v) as (keyof AlcFormValues)[]) {
      if (mode === "edit" && key === "alcCode") continue;
      const value = (v[key] ?? "").trim();
      if (mode === "edit" && value === (initial[key] ?? "").trim()) continue;
      payload[key] = value || null;
    }
    onSubmit(payload);
  }

  const field = (k: keyof AlcFormValues, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label htmlFor={k} className="label">
        {label}
      </label>
      <input id={k} className="input" value={v[k] ?? ""} onChange={set(k)} aria-invalid={!!allErrors[k]} {...props} />
      {allErrors[k] && <p className="mt-1 text-xs text-red-600">{allErrors[k]}</p>}
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        {field("alcCode", "ALC code", { disabled: mode === "edit", required: true })}
        {field("alcName", "ALC name", { required: true })}
        {field("district", "District", { placeholder: "e.g. Nagpur", disabled: lockDistrict })}
      </div>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-slate-900">Social media links</legend>
        <p className="text-xs text-slate-500">Add at least one. Missing ones can be added any time later.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {field("facebookUrl", "Facebook Page link", { placeholder: "https://www.facebook.com/…" })}
          {field("instagramUrl", "Instagram profile link or @username", { placeholder: "https://www.instagram.com/…" })}
          {field("youtubeUrl", "YouTube channel link", { placeholder: "https://www.youtube.com/@…" })}
        </div>
        {allErrors.links && <p className="text-xs text-red-600">{allErrors.links}</p>}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          {field("facebookPageId", "Facebook Page ID (optional)", { inputMode: "numeric", placeholder: "e.g. 1355702270968127" })}
          <p className="mt-1 text-xs text-slate-500">Page → About → Page transparency → Page ID. Needed to request Facebook access for tracking.</p>
        </div>
      </div>
      {mode === "edit" && (
        <div>
          <label htmlFor="reviewNotes" className="label">
            Review notes
          </label>
          <textarea id="reviewNotes" rows={3} className="input" value={v.reviewNotes ?? ""} onChange={set("reviewNotes")} placeholder="Internal notes about this ALC's data" />
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" loading={submitting}>
          {mode === "create" ? "Create ALC" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}
