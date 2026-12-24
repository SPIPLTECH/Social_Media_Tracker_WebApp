import type { Metadata } from "next";
import { LegalPage } from "@/components/layout/LegalPage";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Privacy Policy" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <section>
        <h2>What this service does</h2>
        <p>
          {LEGAL.service} helps the Vidarbha AI Awareness Campaign see, each day, whether participating Authorised Learning Centres (ALCs) have published campaign
          posts on their public Instagram professional accounts and public Facebook Pages, and how many views those posts received.
        </p>
      </section>

      <section>
        <h2>Information we collect</h2>
        <ul>
          <li>
            <strong>ALC records</strong> supplied by campaign coordinators: centre code, centre name, district, and the public Instagram and Facebook Page links the
            centre submitted.
          </li>
          <li>
            <strong>Public post information</strong> from those public Instagram professional accounts and public Facebook Pages: post ID, link, publish time, post
            type, and public counts (likes, comments, views).
          </li>
          <li>
            <strong>Dashboard accounts</strong> for coordinators: name, email address and a securely hashed password.
          </li>
        </ul>
      </section>

      <section>
        <h2>Information we do not collect</h2>
        <ul>
          <li>No data from personal Facebook profiles.</li>
          <li>No information about the people who follow, like or comment on a post: no names, profiles, comment text or messages.</li>
          <li>No private, friends-only or restricted content, and no login to any ALC&apos;s account.</li>
        </ul>
      </section>

      <section>
        <h2>How we use it</h2>
        <p>
          Only to show campaign coordinators (district, regional and campaign administrators) which ALCs have posted, and district-level totals on the public
          campaign dashboard. The public dashboard shows district totals only, never individual centres. We do not sell, rent or share this information, and we do
          not use it for advertising or profiling.
        </p>
      </section>

      <section>
        <h2>Where it is stored and who processes it</h2>
        <p>
          Data is stored in a MongoDB Atlas database and the dashboard runs on Vercel. Public post information is obtained through Meta&apos;s official APIs and,
          for some public Facebook Pages, a public-data provider (Apify). These providers process data only to run this service.
        </p>
      </section>

      <section>
        <h2>How long we keep it</h2>
        <p>Post information is kept for the duration of the campaign and deleted within 90 days after it ends. Dashboard accounts are deleted when no longer needed.</p>
      </section>

      <section>
        <h2>Your choices</h2>
        <p>
          An ALC can ask us to stop tracking its account and delete its data at any time; see the <a href="/data-deletion" className="font-medium text-brand-700 underline">Data Deletion</a> page.
          Questions: <a href={`mailto:${LEGAL.contactEmail}`} className="font-medium text-brand-700 underline">{LEGAL.contactEmail}</a>.
        </p>
      </section>
    </LegalPage>
  );
}
