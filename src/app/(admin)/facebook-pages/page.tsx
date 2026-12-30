import type { Metadata } from "next";
import { FacebookPagesBoard } from "@/components/facebook/FacebookPagesBoard";

export const metadata: Metadata = { title: "Facebook Pages" };

export default function FacebookPagesPage() {
  return <FacebookPagesBoard />;
}
