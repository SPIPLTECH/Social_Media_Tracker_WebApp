import type { Metadata } from "next";

export const metadata: Metadata = { title: "About" };

export default function AboutPage() {
  return (
    <div className="max-w-3xl">
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">About</h1>
      <p className="mt-3 text-slate-600">
        The Social Media Tracker follows the daily Instagram and Facebook posting of Authorised Learning Centres (ALCs) taking part in the Vidarbha AI Awareness
        Campaign across Nagpur, Gondia, Gadchiroli, Bhandara, Chandrapur and Wardha.
      </p>
    </div>
  );
}
