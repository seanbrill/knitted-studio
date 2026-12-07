"use client";

// What a model is doing, on every page outside the editor (which shows it on the canvas):
// who, the step it is on, and the last thing it wrote, with a way to go and see it there and
// to Follow it. Small, in a corner, and it can be made smaller still.

import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { Button, IconButton, icons } from "@knitted/ui";
import { current, isActive, modelColor, pathFor, placeOf, useAgent, useNow, whoOf } from "@/lib/agent";
import { useFollow } from "@/lib/follow";
import { FollowChoice, followable } from "./ModelPresence";

const { Minimize2, Eye } = icons;

/** `right`: how far in from the right it sits, clear of a panel there. */
export function ModelAtWork({ right = 16 }: { right?: number } = {}) {
  const s = useAgent();
  const now = useNow((t) => isActive(s, t));
  const pathname = usePathname();
  const router = useRouter();
  const followed = useFollow((f) => (f.on ? f.who : null));
  const [small, setSmall] = useState(false);
  if (!s || !isActive(s, now) || pathname.startsWith("/ask")) return null; // the chat shows it there
  // The one followed, or the newest at work.
  const c = current(s, followed);
  if (!c) return null;
  const who = c.client ?? "Your model";
  const session = s.sessions?.find((x) => x.id === whoOf(c));
  const color = session?.color ?? c.color ?? 0;
  // A model named for its work ("Mothership app redesign") says which app it is in, quietly.
  const app = session?.name ? session.client : null;
  const running = c.state === "running" && !s.paused;
  const what = s.paused ? "Paused, its changes wait for you" : `${c.summary}${c.state === "failed" ? ", failed" : c.state === "refused" ? ", refused" : ""}`;
  const note = (s.live ?? []).filter((l) => !l.ended && l.text.trim()).at(-1)?.text.trim().split("\n").filter(Boolean).at(-1);
  const m = followed ? null : followable(s, now);
  const to = placeOf(s, followed ?? m?.who ?? whoOf(c))?.to ?? pathFor(c);
  const dot = <span aria-hidden className={running ? "working" : undefined} style={{ width: 8, height: 8, borderRadius: "50%", flexShrink: 0, ...(running ? {} : { background: modelColor(color) }) }} />;

  if (small) return (
    <button className="chip chip-button floating" onClick={() => setSmall(false)} aria-label={`${who}: ${what}. Show more.`}
      style={{ position: "fixed", right, bottom: "calc(16px + var(--floor, 0px))", zIndex: 39, maxWidth: 360, gap: 8 }}>
      {dot}<span style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{who}</span>
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--ink-muted)" }}>{what}</span>
    </button>
  );
  return (
    <section className="panel floating" aria-label={`What ${who} is doing`} style={{ position: "fixed", right, bottom: "calc(16px + var(--floor, 0px))", zIndex: 39, width: 340, padding: "var(--space-3)", display: "grid", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {dot}<strong className="label" style={{ flex: 1 }}>{who}{running ? " is working" : ""}{app && <span style={{ fontWeight: 400, color: "var(--ink-muted)" }}> · {app}</span>}</strong>
        <IconButton label="Make smaller" onClick={() => setSmall(true)}><Minimize2 size={14} aria-hidden /></IconButton>
      </div>
      <p className="body-sm" role="status" aria-live="polite" style={{ margin: 0 }}>{what}</p>
      {note && <p className="body-sm" style={{ margin: 0, color: "var(--ink-muted)", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{note}</p>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 2, alignItems: "start" }}>
        {to && to !== pathname && <Button size="sm" onClick={() => router.push(to)}><Eye size={13} aria-hidden /> Show me</Button>}
        <FollowChoice s={s} now={now} />
      </div>
    </section>
  );
}
