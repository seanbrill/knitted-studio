// A version's notes, as NOTES.md in its release folder: the version's entry in the changelog
// (apps/site/content/changelog.json), which the bot's version commit made from `next`. The app
// reads it to say what a new version has (apps/studio/lib/release-notes.ts reads this shape).
//
//   # knitted 0.1.67
//
//   _2026-12-07_
//
//   Models name themselves for their work
//
//   - A model connected to knitted names itself...
//   - ...

import { readFile } from "node:fs/promises";

/** The NOTES.md for a changelog entry, or null when there is none to write. */
export function notesFor(entry) {
  if (!entry?.version) return null;
  const one = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const items = (Array.isArray(entry.items) ? entry.items : []).map(one).filter(Boolean);
  const title = one(entry.title);
  if (!title && !items.length) return null;
  return [`# knitted ${entry.version}`, "", ...(entry.date ? [`_${entry.date}_`, ""] : []), ...(title ? [title, ""] : []), ...items.map((i) => `- ${i}`)].join("\n").trimEnd() + "\n";
}

/** The NOTES.md for this version, from the changelog file, or null. */
export async function notesOf(version, file = "apps/site/content/changelog.json") {
  const log = JSON.parse(await readFile(file, "utf8"));
  return notesFor((log.entries ?? []).find((e) => e?.version === version));
}
