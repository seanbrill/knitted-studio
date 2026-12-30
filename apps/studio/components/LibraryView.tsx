"use client";

// The Library: what every project shares. Its Yarn is in every project's Yarn, in the editor
// and for a model, beside the project's own files. A file moves here from a project's Yarn,
// and back into one project when only that one uses it.

import { LIBRARY_ID } from "@knitted/core";
import { PageHeader } from "./AppShell";
import { YarnView } from "./YarnView";

export const LIBRARY_INTRO = "Files here are in every project's Yarn: a logo, a font, a photo you use for every brand. Add them here, or choose Move to the Library on a file in a project. Parts you keep in the library are in every project's Parts, marked Library.";

// The server fallback in library/page.tsx renders this component, not LIBRARY_INTRO. Importing a
// value from a "use client" module into a server component gives a client reference, not the string.
export function LibraryIntro() {
  return (
    <p className="body" style={{ margin: "0 0 var(--space-6)", color: "var(--ink-muted)", maxWidth: 720 }}>
      {LIBRARY_INTRO}
    </p>
  );
}

export function LibraryView() {
  return (
    <div className="page">
      <PageHeader eyebrow="Library" title="What every project shares" />
      <LibraryIntro />
      <YarnView projectId={LIBRARY_ID} />
    </div>
  );
}
