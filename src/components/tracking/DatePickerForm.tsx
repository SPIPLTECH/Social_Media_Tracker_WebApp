"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarIcon } from "lucide-react";

/** Date input that updates the `date` query parameter (server pages re-render with it). */
export function DatePickerForm({ value, max }: { value: string; max: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <label className="flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-1.5 shadow-sm">
      <CalendarIcon className="size-4 text-brand-600" aria-hidden />
      <span className="sr-only">Date</span>
      <input
        type="date"
        value={value}
        max={max}
        onChange={(e) => {
          if (!e.target.value) return;
          const sp = new URLSearchParams(params.toString());
          sp.set("date", e.target.value);
          router.push(`${pathname}?${sp.toString()}`);
        }}
        className="border-none bg-transparent text-sm font-medium text-slate-800 outline-none"
      />
    </label>
  );
}
