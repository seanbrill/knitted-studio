"use client";

// What models are doing, for the studio to show: one copy of the state for the whole
// page, kept up through the change stream, and the questions every view asks of it.
// The calls themselves are written by packages/mcp/src/context.mjs.

import { useEffect, useState } from "react";
import { create } from "zustand";
import { api, subscribeAgent } from "@knitted/core/client";
import { MODEL_COLORS, type AgentCall, type AgentState, type AgentWhere, type FolderSection } from "@knitted/core";
import { useFollow } from "./follow.ts";

/** How long a finished call is still "just now" on the canvas: long enough to see, short enough to be true. */
export const RECENT_MS = 6000;
/** How long the presence stays after the last call, so a model thinking between calls does not flicker away. */
export const LINGER_MS = 120_000;

const useAgentStore = create<{ state: AgentState | null }>(() => ({ state: null }));
let users = 0;
let off: (() => void) | null = null;

/** What models have been doing lately, kept current. Every view shares one copy and one stream. */
export function useAgent(): AgentState | null {
  const state = useAgentStore((x) => x.state);
  useEffect(() => {
    if (users++ === 0) {
      api.agent.activity().then((s) => useAgentStore.setState({ state: s })).catch(() => {});
      off = subscribeAgent((s) => useAgentStore.setState({ state: s }));
    }
    return () => { if (--users === 0) { off?.(); off = null; } };
  }, []);
  return state;
}

/** The state as it is, for code outside React: the editor naming who changed a pattern. */
export const agentNow = () => useAgentStore.getState().state;

/** Pause or resume models, and show the answer at once. */
export async function setPaused(paused: boolean) {
  useAgentStore.setState({ state: await api.agent.pause(paused) });
}

/**
 * A clock for "just now" and "12s ago", ticking only while `ticks(now)` says there is
 * something to time. A new call starts it: it ended after the last tick, so it is recent.
 */
export function useNow(ticks: (now: number) => boolean, every = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  const ticking = ticks(now);
  useEffect(() => {
    if (!ticking) return;
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [ticking, every]);
  return now;
}

export const endedAt = (c: AgentCall) => Date.parse(c.endedAt ?? c.startedAt);
const newest = (s: AgentState | null) => s?.calls[s.calls.length - 1];

/** Which model made a call: its session, or its name for a call that came without one (the studio's own runs). */
export const whoOf = (c: AgentCall): string => c.session ?? c.client;
/** A model's colour as CSS, one of six, the first the studio's red: set as --model where it is drawn. */
export const modelColor = (i?: number): string => `var(--model-${(((i ?? 0) % MODEL_COLORS) + MODEL_COLORS) % MODEL_COLORS})`;

/** The call to show: the newest one still running, else the newest; of one model's calls, when it is given. */
export function current(s: AgentState | null, who?: string | null): AgentCall | undefined {
  const calls = (s?.calls ?? []).filter((c) => !who || whoOf(c) === who);
  const running = calls.filter((c) => c.state === "running");
  return running[running.length - 1] ?? calls[calls.length - 1];
}

/** Whether a model is at work: a call running, or one that ended a moment ago. */
export function isActive(s: AgentState | null, now: number): boolean {
  const c = newest(s);
  return !!c && (s!.calls.some((x) => x.state === "running") || now - endedAt(c) < LINGER_MS);
}

// Each section's page, for a call that sorts its folders.
const SECTION_PATH: Record<FolderSection, string> = { patterns: "", yarn: "/yarn", parts: "/parts", swatches: "/swatch", knits: "/knits", reference: "/brief" };

/** The page where a call works: what Follow goes to. */
export function pathFor(c: AgentCall): string | null {
  const w = c.where;
  if (!w.projectId) return null;
  const pj = `/projects/${w.projectId}`;
  if (c.tool === "knit_pattern") return `${pj}/knits`;
  if (c.tool === "get_brief" || c.tool === "set_profile" || c.tool === "capture_website") return `${pj}/brief`;
  if (c.tool === "list_designs") return `${pj}/designs`;
  if (w.section) return pj + SECTION_PATH[w.section];
  if (w.patternId) return `${pj}/patterns/${w.patternId}`;
  if (w.designId) return `${pj}/designs/${w.designId}`;
  if (w.yarnId || c.tool === "import_yarn") return `${pj}/yarn`;
  if (w.swatchId || c.tool === "propose_swatch") return `${pj}/swatch`;
  if (w.partId) return `${pj}/parts`;
  return pj;
}

/** A page for a place a model was, from what it called there: for a session's last place, kept when its calls have scrolled away. */
const placePath = (tool: string, where: AgentWhere) => pathFor({ tool, where } as AgentCall);
/** The page a studio run works on, from what it last said about where it is. */
const runPath = (w: { projectId?: string | null; patternId?: string | null; designId?: string | null }) =>
  !w.projectId ? null : w.patternId ? `/projects/${w.projectId}/patterns/${w.patternId}` : w.designId ? `/projects/${w.projectId}/designs/${w.designId}` : `/projects/${w.projectId}`;

/**
 * Where one model is, or last was: the page of its newest call that has one, a look as much as a
 * change, so a model reading the Brief is followed to the Brief, and one that has stopped leaves
 * the person where it last worked. `who` is a session, a run's job, or a name.
 */
export function placeOf(s: AgentState | null, who: string): { to: string; call?: AgentCall; at: number } | null {
  if (!s) return null;
  const run = s.live?.find((l) => l.jobId === who && !l.ended);
  if (run) { const to = runPath(run.where); if (to) return { to, at: Date.parse(run.at) }; }
  const c = [...s.calls].reverse().find((x) => whoOf(x) === who && x.state !== "refused" && pathFor(x));
  if (c) return { to: pathFor(c)!, call: c, at: Date.parse(c.startedAt) };
  const last = s.sessions?.find((x) => x.id === who)?.last;
  const to = last ? placePath(last.tool, last.where) : null;
  return to && last ? { to, at: Date.parse(last.at) } : null;
}

/** One model at work now, or a moment ago: a row in the rail, a choice of whom to follow. */
export interface Model {
  /** What Follow follows: the session, or a studio run's job. */
  who: string;
  /** Its name as shown: "Mothership app redesign", or "Knitted.studio work" until it names itself. */
  label: string;
  color: number;
  what: string;
  to: string | null;
  running: boolean;
  /** A run of the studio's own model. */
  run?: string;
}

/**
 * Every model at work now or a moment ago (LINGER_MS): each of the studio's own runs, each
 * session from outside by its own name and colour, and any call that came without a session.
 */
export function modelsAtWork(s: AgentState | null, now: number): Model[] {
  if (!s) return [];
  const out: Model[] = [];
  const recent = (c: AgentCall) => c.state === "running" || now - endedAt(c) < LINGER_MS;
  const sessions = s.sessions ?? [];
  for (const x of sessions) {
    const c = current(s, x.id);
    if (!c || !recent(c)) continue;
    out.push({ who: x.id, label: x.label, color: x.color, what: c.summary, to: placeOf(s, x.id)?.to ?? null, running: c.state === "running" });
  }
  const runs = (s.live ?? []).filter((l) => !l.ended);
  runs.forEach((l, i) => out.push({ who: l.jobId, run: l.jobId, label: l.client, color: (sessions.length + i) % MODEL_COLORS, what: l.text.trim().split("\n").filter(Boolean).at(-1) ?? "Thinking", to: placeOf(s, l.jobId)?.to ?? null, running: true }));
  // A call with no session and no run of its own: named by its client, as before sessions.
  const studio = new Set(runs.map((l) => l.client));
  for (const c of [...s.calls].reverse()) {
    if (c.session || studio.has(c.client) || !recent(c) || out.some((m) => m.who === c.client)) continue;
    out.push({ who: c.client, label: c.client, color: c.color ?? 0, what: c.summary, to: placeOf(s, c.client)?.to ?? null, running: c.state === "running" });
  }
  return out;
}

/** The stitches of one pattern a model is changing now, or changed a moment ago, and who it is. */
export function marksOn(s: AgentState | null, patternId: string, now: number): { ids: string[]; who: string; by: string; color: number; running: boolean } | null {
  const calls = (s?.calls ?? []).filter((c) => c.edits && c.where.patternId === patternId && (c.state === "running" || (c.state === "done" && now - endedAt(c) < RECENT_MS)));
  const ids = [...new Set(calls.flatMap((c) => c.where.stitchIds ?? []))];
  if (!ids.length) return null;
  const last = calls[calls.length - 1];
  return { ids, who: last.client, by: whoOf(last), color: last.color ?? 0, running: calls.some((c) => c.state === "running") };
}

/** The model that changed a pattern a moment ago, if one did: who to name when it reloads. A refused call changed nothing. */
export function whoChanged(s: AgentState | null, patternId: string, now: number): string | null {
  const c = [...(s?.calls ?? [])].reverse().find((x) => x.edits && (x.state === "running" || x.state === "done") && x.where.patternId === patternId && now - endedAt(x) < RECENT_MS * 2);
  return c?.client ?? null;
}

/** "just now", "12s ago", "3 min ago". */
export function ago(t: number, now: number): string {
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

/** What a model is doing to one thing, for its card or frame: who (its name, and `by`, its session), the step, its colour, and whether it is at it now. */
export interface Mark { who: string; by: string; color: number; what: string; running: boolean; at: number }

/**
 * The things a model is working on now, or worked on a moment ago, by id: what each card or
 * frame outlines. `of` reads the ids from where a call works. The newest call names each one.
 */
export function marksBy(s: AgentState | null, of: (w: AgentWhere, c: AgentCall) => (string | null | undefined)[] | string | null | undefined, now: number): Map<string, Mark> {
  const out = new Map<string, Mark>();
  for (const c of s?.calls ?? []) {
    if (!(c.state === "running" || (c.state === "done" && now - endedAt(c) < RECENT_MS))) continue;
    const got = of(c.where, c);
    for (const id of Array.isArray(got) ? got : [got]) {
      if (id) out.set(id, { who: c.client, by: whoOf(c), color: c.color ?? 0, what: c.summary, running: c.state === "running" || !!out.get(id)?.running, at: Date.parse(c.startedAt) });
    }
  }
  return out;
}

/** The one a model is on now, of those marked: the newest, of one model's when it is given. Follow brings it into view. */
export const leadOf = (marks: Map<string, Mark>, who?: string | null): string | null =>
  [...marks].filter(([, m]) => !who || m.by === who).sort((a, b) => b[1].at - a[1].at)[0]?.[0] ?? null;

/**
 * The last place one model worked or looked, as a call: its newest call there, or, once its calls
 * have scrolled away, what its session remembers.
 */
export function lastCall(s: AgentState | null, who: string): AgentCall | null {
  const p = placeOf(s, who);
  if (p?.call) return p.call;
  const x = s?.sessions?.find((y) => y.id === who);
  if (!x?.last) return null;
  return { id: `last-${x.id}`, client: x.label, session: x.id, color: x.color, tool: x.last.tool, summary: x.last.summary, edits: x.last.edits, where: x.last.where, state: "done", startedAt: x.last.at, endedAt: x.last.at };
}

/**
 * Following one model, the last thing it worked on or looked at stays outlined after its call
 * ends, however long ago, so a model that has stopped still shows the person where it was.
 */
export function withLastHere(s: AgentState | null, marks: Map<string, Mark>, of: Parameters<typeof marksBy>[1], who: string): Map<string, Mark> {
  const last = lastCall(s, who);
  if (!last || last.state === "refused") return marks;
  const got = of(last.where, last);
  const ids = (Array.isArray(got) ? got : [got]).filter((x): x is string => !!x && !marks.has(x));
  if (!ids.length) return marks;
  const out = new Map(marks);
  const x = s?.sessions?.find((y) => y.id === who);
  for (const id of ids) out.set(id, { who: x?.label ?? last.client, by: who, color: x?.color ?? last.color ?? 0, what: `Last here: ${last.summary}`, running: false, at: Date.parse(last.startedAt) });
  return out;
}

/** marksBy, kept current: a mark goes a moment after the call it is for ends, but for the model followed. */
export function useMarks(of: Parameters<typeof marksBy>[1]): Map<string, Mark> {
  const s = useAgent();
  const now = useNow((t) => (s?.calls ?? []).some((c) => c.state !== "running" && t - endedAt(c) < RECENT_MS));
  const followed = useFollow((f) => (f.on ? f.who : null));
  const marks = marksBy(s, of, now);
  return followed ? withLastHere(s, marks, of, followed) : marks;
}

// The conversations on screen now, so a run that ends in one the person is watching is not announced.
const shownChats = new Map<string, number>();
/** A chat on screen: returns what takes it off again. */
export function showingChat(id: string): () => void {
  shownChats.set(id, (shownChats.get(id) ?? 0) + 1);
  return () => { const n = (shownChats.get(id) ?? 1) - 1; if (n > 0) shownChats.set(id, n); else shownChats.delete(id); };
}
export const chatOnScreen = (id: string) => (shownChats.get(id) ?? 0) > 0;
