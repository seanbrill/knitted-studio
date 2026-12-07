"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type CSSProperties } from "react";
import type { AgentCall, AgentState } from "@knitted/core";
import { Button, Popover, icons } from "@knitted/ui";
import { RECENT_MS, ago, current, endedAt, isActive, modelColor, modelsAtWork, placeOf, setPaused, useAgent, useNow, whoOf, type Model } from "@/lib/agent";
import { useFollow } from "@/lib/follow";

const { Check, X, AlertTriangle } = icons;

/** Moves come a second apart at most, so a model making quick calls in two places does not flicker the page between them. */
const MOVE_MS = 1000;
/** A model followed that has made no call for this long has gone: Follow stops. */
const GONE_MS = 30 * 60_000;

/** The model Follow takes when the person presses Follow without choosing: the one at work, or the newest. */
export function followable(s: AgentState, now: number): Model | null {
  const ms = modelsAtWork(s, now);
  if (ms.length) return ms.find((m) => m.running) ?? ms[0];
  const c = current(s);
  if (!c) return null;
  const who = whoOf(c);
  const x = s.sessions?.find((y) => y.id === who);
  return { who, label: x?.label ?? c.client, color: x?.color ?? c.color ?? 0, what: c.summary, to: placeOf(s, who)?.to ?? null, running: c.state === "running" };
}

/** Start following one model: go where it is, or last was, and keep going as it moves. */
function useStartFollowing() {
  const follow = useFollow();
  const router = useRouter();
  const pathname = usePathname();
  return (m: Model) => {
    if (!m.to) return;
    follow.start(m.to, pathname, m.who);
    if (m.to !== pathname) router.push(m.to);
  };
}

/**
 * A model at work, where the person can see it: who it is, what it is doing and where,
 * with Follow (go where it works, and keep going as it moves) and Pause (its changes are
 * refused until Resume). In the nav rail on every page, and in the editor's top bar.
 */
export function ModelPresence({ variant, patternId }: { variant: "rail" | "rail-collapsed" | "bar"; patternId?: string }) {
  const s = useAgent();
  const now = useNow((t) => isActive(s, t));
  const router = useRouter();
  const pathname = usePathname();
  const following = useFollow((f) => f.on);
  const followed = useFollow((f) => (f.on ? f.who : null));
  const [tick, setTick] = useState(0);

  // Following: go where the one model followed is, as each of its calls comes in, a look as much
  // as a change; when it stops, where it last was. One effect, so a page the person went to
  // themselves is seen before anything could take them away from it.
  useEffect(() => {
    const f = useFollow.getState();
    if (!f.on || !s) return;
    // On the way: the page it is leaving still shows. A move that has not landed in a few seconds is made again.
    if (pathname === f.from && Date.now() - f.at < 4000) return;
    if (pathname === f.from && f.target) { f.went(f.target, pathname); router.push(f.target); return; }
    if (pathname !== f.target) { f.stop(); return; } // somewhere else, by their own hand
    if (f.from) f.arrived();
    const who = f.who ?? followable(s, Date.now())?.who;
    const p = who ? placeOf(s, who) : null;
    if (!p) return;
    if (Date.now() - p.at > GONE_MS && current(s, who)?.state !== "running") { f.stop(); return; }
    if (p.to === pathname) return;
    const wait = f.at + MOVE_MS - Date.now();
    if (wait > 0) { const t = setTimeout(() => setTick((n) => n + 1), wait); return () => clearTimeout(t); }
    f.went(p.to, pathname);
    router.push(p.to);
  }, [s, following, followed, pathname, router, tick]);

  if (!s || (!isActive(s, now) && !s.paused)) return null;
  const c = current(s, followed);
  const who = c?.client ?? "Your model";
  const color = c ? (s.sessions?.find((x) => x.id === whoOf(c))?.color ?? c.color ?? 0) : 0;
  const running = c?.state === "running" && !s.paused;
  const here = !!patternId && c?.where.patternId === patternId && (running || (!!c && now - endedAt(c) < RECENT_MS));
  const what = s.paused ? "Paused, its changes wait for you" : !c ? "" : running ? c.summary : `${c.summary}${c.state === "refused" ? ", refused" : c.state === "failed" ? ", failed" : ""}`;
  const shown = variant === "bar" && here && running ? `editing this pattern: ${what}` : what;
  // Its name is what it shows, then what it does not: when, and what pressing it does.
  const rest = `${running || s.paused || !c ? "" : `, ${ago(endedAt(c), now)}`}. Show what it is doing.`;
  const label = `${who}: ${shown}${rest}`;

  const dot = (
    <span aria-hidden className={running ? "working" : undefined}
      style={{ width: 8, height: 8, borderRadius: "50%", flexShrink: 0, ...(running ? {} : s.paused ? { border: "1.5px solid var(--ember)" } : { background: modelColor(color) }) }} />
  );
  // The space between name and summary draws nothing, but keeps the words shown words of
  // the button's name, as a person using voice control says them (WCAG 2.5.3).
  // A long name (up to 64 characters) ends in an ellipsis; the tooltip has it whole.
  const name = <span style={{ fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{who}</span>;
  const trigger = variant === "rail-collapsed" ? (
    <button className="icon-btn" aria-label={label} title={label} style={{ width: 40, height: 36, display: "grid", placeItems: "center" }}>{dot}</button>
  ) : variant === "rail" ? (
    <button aria-label={label} title={label} style={{ display: "grid", gridTemplateColumns: "8px minmax(0, 1fr)", gap: "2px 10px", alignItems: "center", textAlign: "left", padding: "8px 12px", borderRadius: "var(--radius-md)", border: "1px solid rgba(246, 243, 239, 0.14)", background: "transparent", color: "var(--on-rail)", font: "inherit", fontSize: 13, cursor: "pointer", marginBottom: "var(--space-2)" }}>
      {dot}{name}{" "}
      <span style={{ gridColumn: 2, fontSize: 12, color: "var(--on-rail-muted)", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{shown}</span>
    </button>
  ) : (
    <button className="chip chip-button" aria-label={label} title={label} style={{ maxWidth: 380, borderColor: here ? modelColor(color) : undefined }}>
      {dot}{name}{" "}
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--ink-muted)" }}>{shown}</span>
    </button>
  );
  const popover = <Popover trigger={trigger} align="start"><Panel s={s} now={now} who={who} /></Popover>;
  const many = variant === "rail" && !s.paused ? modelsAtWork(s, now) : [];
  if (many.length < 2) return popover;
  return (
    <>
      {popover}
      <AtWork list={many} />
    </>
  );
}

/** More than one at work: a row for each in its own colour, and pressing one follows that one. */
function AtWork({ list }: { list: Model[] }) {
  const follow = useFollow();
  const start = useStartFollowing();
  return (
    <ul aria-label={`${list.length} at work`} style={{ listStyle: "none", margin: "0 0 var(--space-2)", padding: 0, display: "grid", gap: 4 }}>
      {list.map((w) => {
        const on = follow.on && follow.who === w.who;
        return (
          <li key={w.who} style={{ "--model": modelColor(w.color) } as CSSProperties}>
            <button disabled={!w.to} aria-pressed={on} aria-label={`${on ? "Following" : "Follow"} ${w.label}: ${w.what}`} title={`${w.label}: ${w.what}`}
              onClick={() => { if (on) { follow.stop(); return; } start(w); }}
              style={{ width: "100%", display: "grid", gridTemplateColumns: "8px 1fr", gap: "0 10px", alignItems: "center", textAlign: "left", padding: "6px 12px", borderRadius: "var(--radius-md)", border: `1px solid ${on ? "var(--model)" : "rgba(246, 243, 239, 0.14)"}`, background: "transparent", color: "var(--on-rail)", font: "inherit", fontSize: 12, cursor: w.to ? "pointer" : "default" }}>
              <span aria-hidden className={w.running ? "working" : undefined} style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--model)" }} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--on-rail-muted)" }}><span style={{ color: "var(--on-rail)", fontWeight: 600 }}>{on ? `Following ${w.label}` : w.label}</span>{" "}{w.what}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Follow, or Stop following. With more than one model at work it asks which: a row for each,
 * in its colour, with what it is doing, and following one moves the person only for that one.
 */
export function FollowChoice({ s, now }: { s: AgentState; now: number }) {
  const follow = useFollow();
  const start = useStartFollowing();
  if (follow.on) return <Button size="sm" variant="ghost" onClick={follow.stop}>Stop following</Button>;
  const ms = modelsAtWork(s, now);
  if (ms.length < 2) {
    const m = followable(s, now);
    return <Button size="sm" variant="ghost" disabled={!m?.to} onClick={() => m && start(m)}>Follow</Button>;
  }
  return (
    <div role="group" aria-label="Follow which model?" style={{ display: "grid", gap: 6, flex: "1 1 100%" }}>
      <span className="label" aria-hidden>Follow which?</span>
      <ul className="follow-choose">
        {ms.map((m) => (
          <li key={m.who} style={{ "--model": modelColor(m.color) } as CSSProperties}>
            <button type="button" disabled={!m.to} aria-label={`Follow ${m.label}: ${m.what}`} title={`${m.label}: ${m.what}`} onClick={() => start(m)}>
              <span aria-hidden className="follow-choose-dot" />
              <strong>{m.label}</strong>
              <span className="follow-choose-what">{m.what}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StateMark({ c }: { c: AgentCall }) {
  if (c.state === "running") return <span aria-label="Working" className="working" style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", margin: 4 }} />;
  if (c.state === "done") return <Check size={14} aria-label="Done" style={{ color: "var(--success)" }} />;
  if (c.state === "refused") return <X size={14} aria-label="Refused" style={{ color: "var(--ember-ink)" }} />;
  return <AlertTriangle size={14} aria-label="Failed" style={{ color: "var(--danger)" }} />;
}

/** What it did lately, newest first, with the two things a person can do about it. */
function Panel({ s, now, who }: { s: AgentState; now: number; who: string }) {
  const calls = [...s.calls].reverse().slice(0, 12);
  // With more than one model, each row says whose it is, in its colour.
  const several = new Set(calls.map(whoOf)).size > 1;
  const colorOf = (x: AgentCall) => s.sessions?.find((y) => y.id === x.session)?.color ?? x.color ?? 0;
  return (
    <div role="region" aria-label="What your model is doing" style={{ width: 340, display: "grid", gap: "var(--space-3)" }}>
      <p className="body-sm" style={{ margin: 0 }}>
        <strong>{who}</strong>{s.paused ? " is paused. It can still look, but its changes are refused until you resume it." : " is working in this studio. Its changes appear as it makes them, and Undo leaves them alone."}
      </p>
      <ol aria-label="What it did" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6, maxHeight: 260, overflow: "auto" }}>
        {calls.map((x) => (
          <li key={x.id} className="body-sm" style={{ display: "grid", gridTemplateColumns: "16px 1fr auto", gap: 8, alignItems: "start" }}>
            <StateMark c={x} />
            <span>
              {/* The name in ink, the colour beside it: coloured words would not read on the dark theme. */}
              {several && <strong style={{ marginRight: 6, whiteSpace: "nowrap" }}><span aria-hidden style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", background: modelColor(colorOf(x)), marginRight: 5 }} />{x.client}</strong>}
              {x.summary}{x.note && <span style={{ display: "block", color: "var(--ink-muted)" }}>{x.note}</span>}
            </span>
            <span style={{ color: "var(--ink-muted)", whiteSpace: "nowrap" }}>{x.state === "running" ? "now" : ago(endedAt(x), now)}</span>
          </li>
        ))}
      </ol>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)", alignItems: "start" }}>
        <Button size="sm" onClick={() => void setPaused(!s.paused)}>{s.paused ? "Resume" : "Pause"}</Button>
        <FollowChoice s={s} now={now} />
      </div>
    </div>
  );
}
