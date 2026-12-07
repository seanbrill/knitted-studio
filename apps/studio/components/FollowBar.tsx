"use client";

// Following one model: a bar that says whom, and what it is doing, on every page, with Stop.
// On a page that outlines nothing of its work (the Brief, Settings) it is how the person knows
// where they are and why; on a page that does, it is the one place to stop.

import type { CSSProperties } from "react";
import { ago, current, modelColor, placeOf, useAgent, useNow } from "@/lib/agent";
import { useFollow } from "@/lib/follow";

/** "Reading Home" as the rest of a sentence: "reading Home". */
const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

export function FollowBar() {
  const f = useFollow();
  const s = useAgent();
  // A minute's "2 min ago" is kept true while it shows.
  const now = useNow(() => f.on, 15_000);
  if (!f.on || !s || !f.who) return null;
  const x = s.sessions?.find((y) => y.id === f.who);
  const run = s.live?.find((l) => l.jobId === f.who);
  const c = current(s, f.who);
  const label = x?.label ?? run?.client ?? c?.client ?? "the model";
  const color = x?.color ?? c?.color ?? 0;
  const p = placeOf(s, f.who);
  const running = c?.state === "running" || (!!run && !run.ended);
  const what = running && c ? c.summary
    : p ? `last here ${ago(p.at, now)}${c ? `, ${lower(c.summary)}` : ""}`
    : "waiting for its next step";
  return (
    <div className="follow-bar" role="status" aria-label={`Following ${label}`} style={{ "--model": modelColor(color) } as CSSProperties}>
      <span className="follow-bar-what" title={`Following ${label}: ${what}`}><strong>Following {label}</strong>{": "}{what}</span>
      <button type="button" onClick={f.stop}>Stop</button>
    </div>
  );
}
