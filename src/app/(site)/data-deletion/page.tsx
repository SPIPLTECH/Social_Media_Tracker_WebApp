import type { Metadata } from "next";
import { LegalPage } from "@/components/layout/LegalPage";

export const metadata: Metadata = { title: "Data Deletion" };

export default function DataDeletionPage() {
  return (
    <LegalPage title="Data Deletion Instructions">
      <section>
        <h2>What we hold</h2>
        <p>
          For each participating ALC we hold its centre details, its public Instagram and Facebook Page links, and public information about its posts (post ID,
          link, publish time and public counts). We hold nothing from personal Facebook profiles and no data about people who interact with posts. See the{" "}
          <a href="/privacy" className="font-medium text-brand-700 underline">Privacy Policy</a>.
        </p>
      </section>

      <section>
        <h2>How long we keep it</h2>
        <p>Stored data is kept for up to 150 days. After 150 days it is permanently deleted.</p>
      </section>
    </LegalPage>
  );
}
