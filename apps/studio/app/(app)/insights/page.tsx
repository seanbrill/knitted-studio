import { Suspense } from "react";
import { InsightsView } from "@/components/InsightsView";
import { PageLoading } from "@/components/AppShell";

export const metadata = { title: "Insights" };

// The fallback is the server HTML until hydration, because InsightsView reads ?project= with
// useSearchParams, and the server cannot see the URL during prerender. The project Select is
// left out of it: its value comes from that URL, so showing it early could show a wrong
// selection. The Suspense boundary stays, since useSearchParams bails out of the prerender to
// it, and without the boundary the production build fails.
export default function Page() {
  return (
    <Suspense fallback={<PageLoading eyebrow="Insights" title="What works" height={240} />}>
      <InsightsView />
    </Suspense>
  );
}
