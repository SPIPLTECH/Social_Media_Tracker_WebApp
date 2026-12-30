"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, ClientApiError } from "@/lib/client/api";
import { Card, PageHeader } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/Toast";
import { AlcForm, type AlcPayload } from "@/components/alcs/AlcForm";

export function NewAlc({ defaultDistrict = "", lockDistrict = false }: { defaultDistrict?: string; lockDistrict?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});

  async function create(values: AlcPayload) {
    setSubmitting(true);
    setServerErrors({});
    try {
      const res = await apiFetch<{ _id: string }>("/api/alcs", { method: "POST", body: JSON.stringify(values) });
      toast.success(`ALC ${values.alcCode} created`);
      router.push(`/alcs/${res._id}`);
    } catch (err) {
      if (err instanceof ClientApiError && err.code === "DUPLICATE") setServerErrors({ alcCode: err.message });
      else if (err instanceof ClientApiError && Array.isArray(err.details)) {
        setServerErrors(Object.fromEntries((err.details as { path: string; message: string }[]).map((d) => [d.path, d.message])));
      }
      toast.error(err instanceof Error ? err.message : "Could not create ALC");
      setSubmitting(false);
    }
  }

  return (
    <>
      <PageHeader back={{ href: "/alcs", label: "All ALCs" }} title="Add ALC" description="Add a single centre. Add at least one social media link; the rest can be added later. Use Upload list for many centres." />
      <Card className="max-w-3xl p-5">
        <AlcForm
          mode="create"
          initial={{ alcCode: "", alcName: "", district: defaultDistrict, facebookUrl: "", instagramUrl: "", youtubeUrl: "", facebookPageId: "" }}
          lockDistrict={lockDistrict}
          submitting={submitting}
          serverErrors={serverErrors}
          onSubmit={create}
          onCancel={() => router.push("/alcs")}
        />
      </Card>
    </>
  );
}
