import type { Metadata } from "next";
import { LegalPage } from "@/components/layout/LegalPage";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Terms of Service" };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service">
      <section>
        <h2>The service</h2>
        <p>
          {LEGAL.service} is an internal monitoring tool of the Vidarbha AI Awareness Campaign, operated by {LEGAL.operator}. It shows whether participating ALCs
          have posted campaign content on their public Instagram professional accounts and public Facebook Pages.
        </p>
      </section>

      <section>
        <h2>Who may use it</h2>
        <p>
          The public dashboard shows district-level totals to anyone. The coordinator dashboard is only for campaign coordinators given an account. Keep your login
          private; you are responsible for activity under your account.
        </p>
      </section>

      <section>
        <h2>Acceptable use</h2>
        <ul>
          <li>Use the information only to support the campaign.</li>
          <li>Do not copy, publish or resell data from the coordinator dashboard.</li>
          <li>Do not try to access districts or accounts you were not given, or interfere with the service.</li>
        </ul>
      </section>

      <section>
        <h2>Data and third-party platforms</h2>
        <p>
          The service only reads public information and complies with Meta&apos;s Platform Terms and Developer Policies. Counts come from the platforms and may be
          delayed or incomplete. How we handle data is described in the <a href="/privacy" className="font-medium text-brand-700 underline">Privacy Policy</a>.
        </p>
      </section>

      <section>
        <h2>No warranty and changes</h2>
        <p>
          The service is provided as is, without warranty. We may change or end the service, and update these terms; the date above shows the latest version.
          Contact: <a href={`mailto:${LEGAL.contactEmail}`} className="font-medium text-brand-700 underline">{LEGAL.contactEmail}</a>.
        </p>
      </section>
    </LegalPage>
  );
}
