"use client";

import { useState } from "react";
import { Button } from "@/components/ui/primitives";

export interface AlcFormValues {
  alcCode: string;
  alcName: string;
  district: string;
  memberName: string;
  email: string;
  facebookUrl: string;
  instagramUrl: string;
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
}: {
  mode: "create" | "edit";
  initial: AlcFormValues;
  submitting: boolean;
  onSubmit: (values: AlcPayload) => void;
  onCancel: () => void;
  serverErrors?: Record<string, string>;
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
    if (v.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) errs.email = "Enter a valid email address";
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
        {field("district", "District", { placeholder: "e.g. Nagpur" })}
        {field("memberName", "Member name")}
        {field("email", "Email", { type: "email" })}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {field("facebookUrl", "Facebook profile link", { placeholder: "https://www.facebook.com/…" })}
        {field("instagramUrl", "Instagram profile link or @username", { placeholder: "https://www.instagram.com/…" })}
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
