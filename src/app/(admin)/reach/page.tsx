import { redirect } from "next/navigation";

/** ALC-wise performance now lives on the dashboard. */
export default function AlcPerformancePage() {
  redirect("/dcu");
}
