"use client";

import Link from "next/link";
import { useRef, useState } from "react";

interface Entry { slug: string; title: string; summary: string; text: string }

function isEntry(v: unknown): v is Entry {
  return (
    typeof v === "object" &&
    v !== null &&
    "slug" in v && typeof v.slug === "string" &&
    "title" in v && typeof v.title === "string" &&
    "summary" in v && typeof v.summary === "string" &&
    "text" in v && typeof v.text === "string"
  );
}

// The index is a static file, so a missing or misrouted one can come back as HTML
// or a partial object. Checking the shape here keeps a bad body from being treated
// as a real index, where it would show "Nothing found" for every query.
function isEntryList(v: unknown): v is Entry[] {
  return Array.isArray(v) && v.every(isEntry);
}

/** Client-side search over the JSON index built from the markdown. Loaded on first focus. */
export function DocsSearch() {
  const [index, setIndex] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState("");
  const loading = useRef(false);
  const tried = useRef(false);

  async function load() {
    if (index || loading.current) return;
    loading.current = true;
    tried.current = true;
    setFailed(false);
    try {
      const r = await fetch("/docs/search-index.json");
      const body: unknown = r.ok ? await r.json() : null;
      if (!isEntryList(body)) {
        setFailed(true);
        return;
      }
      setIndex(body);
    } catch {
      setFailed(true);
    } finally {
      // Reset in finally so a later focus can retry after a failure. The guard above
      // still stops a second fetch while one is in flight.
      loading.current = false;
    }
  }

  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const results =
    index && terms.length
      ? index
          .map((e) => {
            const title = e.title.toLowerCase();
            const hay = `${e.summary} ${e.text}`.toLowerCase();
            let score = 0;
            for (const t of terms) {
              if (title.includes(t)) score += 10;
              if (hay.includes(t)) score += 1;
              else if (!title.includes(t)) return { e, score: -1 };
            }
            return { e, score };
          })
          .filter((r) => r.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 6)
      : [];

  return (
    <div className="docs-search" role="search">
      <label htmlFor="docs-q" className="eyebrow">Search the docs</label>
      <input
        id="docs-q"
        type="search"
        value={q}
        placeholder="Try: locked, voice, MCP"
        autoComplete="off"
        onFocus={load}
        onChange={(e) => {
          setQ(e.target.value);
          // Typing never retries: a failed load waits for the next focus.
          if (!tried.current) void load();
        }}
      />
      <div aria-live="polite" className="search-results">
        {failed && terms.length > 0 ? <p className="body-sm muted">Search is unavailable right now. The list of docs pages still works.</p> : null}
        {!failed && index && terms.length > 0 && results.length === 0 ? <p className="body-sm muted">Nothing found. Try another word.</p> : null}
        {results.length > 0 ? (
          <ul>
            {results.map(({ e }) => (
              <li key={e.slug}>
                <Link href={`/docs/${e.slug}/`}>
                  <span className="label">{e.title}</span>
                  <span className="body-sm muted">{e.summary}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
