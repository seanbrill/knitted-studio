import { Suspense } from "react";
import { LibraryIntro, LibraryView } from "@/components/LibraryView";
import { PageLoading } from "@/components/AppShell";

export const metadata = { title: "Library" };

// The Library's folder hooks read the URL with useSearchParams, which bails the prerender out to
// this boundary, so the server HTML for /library is the fallback below until hydration.
export default function Page() {
  return (
    <Suspense
      fallback={
        <PageLoading
          eyebrow="Library"
          title="What every project shares"
          section={{ tiles: 3, min: 180, ratio: "1" }}
        >
          <LibraryIntro />
        </PageLoading>
      }
    >
      <LibraryView />
    </Suspense>
  );
}
