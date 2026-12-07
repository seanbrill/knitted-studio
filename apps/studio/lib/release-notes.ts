/**
 * A release's notes, as scripts/release-notes.mjs writes NOTES.md from the version's entry in
 * the changelog: "# knitted 0.1.67", the date in underscores, the title, then "- " items.
 * Read for the card at the foot of the sidebar and What's new (Updates.tsx).
 */
export interface ReleaseNotes {
  version: string | null;
  /** 2026-12-07 */
  date: string | null;
  title: string | null;
  items: string[];
}

export function parseNotes(md: string | null | undefined): ReleaseNotes | null {
  if (!md || typeof md !== "string") return null;
  const out: ReleaseNotes = { version: null, date: null, title: null, items: [] };
  for (const raw of md.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const head = /^#\s+knitted\s+v?(\S+)$/i.exec(line);
    const date = /^_(\d{4}-\d{2}-\d{2})_$/.exec(line);
    if (head) out.version = head[1];
    else if (date) out.date = date[1];
    else if (/^[-*]\s+/.test(line)) out.items.push(line.replace(/^[-*]\s+/, ""));
    else if (!line.startsWith("#") && !out.title) out.title = line;
  }
  return out.title || out.items.length ? out : null;
}

/** "7 December 2026", in the person's own way of writing dates. */
export function noteDate(date: string | null): string | null {
  if (!date) return null;
  const d = new Date(`${date}T12:00:00`);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
}
