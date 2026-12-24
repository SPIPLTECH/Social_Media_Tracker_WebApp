import type { Metadata } from "next";
import { LegalPage } from "@/components/layout/LegalPage";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Data Deletion" };

export default function DataDeletionPage() {
  const mail = `mailto:${LEGAL.contactEmail}?subject=${encodeURIComponent("Data deletion request")}`;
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
        <h2>How to request deletion</h2>
        <ul>
          <li>
            Email <a href={mail} className="font-medium text-brand-700 underline">{LEGAL.contactEmail}</a> with the subject &quot;Data deletion request&quot;.
          </li>
          <li>Include the ALC code or name, and the Instagram account or Facebook Page link concerned.</li>
          <li>ALCs can also ask their district coordinator (DCU), who will forward the request.</li>
        </ul>
      </section>

      <section>
        <h2>What happens next</h2>
        <p>
          We confirm the request by email, stop tracking the account immediately, and permanently delete its stored post information within 30 days. We reply
          once deletion is complete.
        </p>
      </section>
    </LegalPage>
  );
}
