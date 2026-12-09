// What a model is doing right now, so a person can watch it work and keep out of its way.
//
// Every tool call a model makes, through either MCP door or the studio's own model, is
// written here when it starts and when it ends (packages/mcp/src/context.mjs): what it is,
// in words, and where it works. The studio streams it (api/events) and shows it.
//
// It lives in the meta table beside the change counter, so it needs no migration, and it
// is written OUTSIDE store.write on purpose: a model reading a pattern is not a change to
// the library, and every open window refetches what it shows on a change. So it has a
// counter of its own. It is in the database rather than in memory because the stdio
// server is a process of its own.

import { tx } from "./db.ts";
import { newId } from "./ids.ts";
import { ValidationError, type Store } from "./store.ts";
import { MODEL_COLORS, type AgentCall, type AgentLive, type AgentSession, type AgentState, type AgentWhere } from "./types.ts";

const KEEP = 30;
// A call that never said it ended: its process stopped. A knit that waits can run long, so this is generous.
const STALE_MS = 15 * 60_000;

const read = (store: Store, key: string) => (store.db.prepare("select value from meta where key = ?").get(key) as { value: string } | undefined)?.value;
const put = (store: Store, key: string, value: string) => store.db.prepare("insert into meta (key, value) values (?, ?) on conflict(key) do update set value = excluded.value").run(key, value);
const bump = (store: Store) => put(store, "agent.rev", String(agentRev(store) + 1));

/** Bumped whenever a call starts or ends or the person pauses: what the change stream polls. */
export function agentRev(store: Store): number {
  return Number(read(store, "agent.rev") ?? 0);
}

export function agentState(store: Store): AgentState {
  let calls: AgentCall[] = [];
  try { calls = JSON.parse(read(store, "agent.calls") ?? "[]"); } catch { /* unreadable: start again */ }
  const now = Date.now();
  return {
    paused: read(store, "agent.paused") === "1",
    calls: calls.map((c) => (c.state === "running" && now - Date.parse(c.startedAt) > STALE_MS ? { ...c, state: "failed", note: "It stopped without saying how it went." } : c)),
    // A run the app closed on was marked interrupted as it started again: its words went with it.
    live: liveNow(store).filter((l) => fresh(l, now) && (!!l.ended || running(store, l.jobId))),
    sessions: sessionsNow(store).filter((x) => now - Date.parse(x.lastAt) < SESSION_SHOWN_MS),
  };
}

// ── sessions: each connection of a model, told apart ─────────────────────────
// Each MCP connection has a session of its own, named for its work: by the model itself
// ("Mothership app redesign"), or, until it does, by the project it works in ("Knitted.studio
// work"), never by its app's name ("Claude Code 2" told the person nothing). Each has its own
// colour, and Follow can keep to one of them. A session is remembered past its last 30 calls, with the last place it
// worked or looked, for Follow to go to when it has stopped.

// A name and a colour are held while the session has made a call in this long: one quiet longer lets them go.
const SESSION_HOLD_MS = 10 * 60_000;
// Sessions the studio is told about: those that made a call this recently.
const SESSION_SHOWN_MS = 24 * 60 * 60_000;
const SESSIONS_KEPT = 24;

function sessionsNow(store: Store): AgentSession[] {
  try { return JSON.parse(read(store, "agent.sessions") ?? "[]"); } catch { return []; }
}
const held = (x: AgentSession, now: number) => now - Date.parse(x.lastAt) < SESSION_HOLD_MS;

/** What a model that has not named itself is called, from the project it works in: "Knitted.studio work". */
function workName(store: Store, where?: AgentWhere): string | undefined {
  if (!where?.projectId) return undefined;
  try { return `${store.getProject(where.projectId).name} work`.slice(0, SESSION_NAME_MAX); } catch { return undefined; }
}
/** A model that has not named itself and has not yet worked in a project. */
const UNNAMED = "A model";

/**
 * The session a call comes in on, as it is after this call: made the first time, named for its
 * work when the model has named itself ("Mothership app redesign"), or else for the first
 * project it works in ("Knitted.studio work"), never by its app; a number only while another
 * of that name is at work; and given the first colour no other session holds. A session keeps
 * its name and colour while it is at work; naming itself, or a first project, keeps its colour.
 */
function touchSession(store: Store, id: string, client: string, at: string, last?: AgentSession["last"], name?: string): AgentSession {
  const now = Date.parse(at);
  const all = sessionsNow(store);
  let me = all.find((x) => x.id === id);
  const others = all.filter((x) => x.id !== id && held(x, now));
  const taken = (label: string) => others.some((x) => x.label === label);
  const renamed = name !== undefined && !!me && name !== me.name;
  const auto = name === undefined && !me?.name ? (me?.auto ?? workName(store, last?.where)) : undefined;
  const placedNow = !!me && !me.name && !me.auto && !!auto;
  if (!me || renamed || placedNow || (!held(me, now) && (taken(me.label) || others.some((x) => x.color === me!.color))) || me.client !== client) {
    const named = name ?? me?.name;
    const base = named ?? auto ?? UNNAMED;
    let label = base;
    for (let n = 2; taken(label); n++) label = `${base} ${n}`;
    let color = 0;
    if ((renamed || placedNow) && !others.some((x) => x.color === me!.color)) color = me!.color;
    else while (color < MODEL_COLORS - 1 && others.some((x) => x.color === color)) color++;
    me = { id, client, ...(named ? { name: named } : auto ? { auto } : {}), label, color, firstAt: me?.firstAt ?? at, lastAt: at };
  }
  me = { ...me, lastAt: at, ...(last ? { last } : {}) };
  const rest = all.filter((x) => x.id !== id).sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt)).slice(0, SESSIONS_KEPT - 1);
  put(store, "agent.sessions", JSON.stringify([me, ...rest]));
  return me;
}

/** A name a model gives itself, as the studio shows it: a few words on one line. */
export const SESSION_NAME_MAX = 64;

/**
 * A model names itself for the work it is doing, like "Mothership app redesign": the studio shows
 * that instead of what its app is called, on what it does and in Follow, with a number while
 * another at work has the same name. Named again, it keeps its colour.
 */
export function nameSession(store: Store, id: string, client: string, name: unknown): AgentSession {
  const clean = String(name ?? "").replace(/\s+/g, " ").trim();
  if (!clean) throw new ValidationError('Give a name of a few words for the work you are doing, like "Mothership app redesign".');
  if (clean.length > SESSION_NAME_MAX) throw new ValidationError(`That name is ${clean.length} characters: keep it to ${SESSION_NAME_MAX}, a few words the person can read at a glance.`);
  let me!: AgentSession;
  tx(store.db, () => { me = touchSession(store, id, client, new Date().toISOString(), undefined, clean); });
  return me;
}

/** The name a session gave itself, or null while it has given none. */
export function sessionName(store: Store, id: string): string | null {
  return sessionsNow(store).find((x) => x.id === id)?.name ?? null;
}

/** Where a call works, if it is somewhere the studio can go: a project at least. */
const placed = (w: AgentWhere) => !!w.projectId;


// A run says it is still going at least this often, so one its process stopped with goes quiet.
const LIVE_STALE_MS = 90_000;
// How long a run's last words stay after it ends.
const LIVE_ENDED_MS = 6_000;
const fresh = (l: AgentLive, now: number) => now - Date.parse(l.at) < (l.ended ? LIVE_ENDED_MS : LIVE_STALE_MS);
function running(store: Store, jobId: string) {
  try { return store.getJob(jobId).status === "running"; } catch { return false; }
}
function liveNow(store: Store): AgentLive[] {
  try { return JSON.parse(read(store, "agent.live") ?? "[]"); } catch { return []; }
}

/**
 * What a run of the studio's own model is writing, as it writes it, or null to take it away. Many
 * times a second at most a few, so it is on the models' own counter, not the library's: a
 * word written is not a change any open window should fetch again for.
 */
export function agentLive(store: Store, jobId: string, live: Omit<AgentLive, "jobId" | "at"> | null) {
  tx(store.db, () => {
    const rest = liveNow(store).filter((l) => l.jobId !== jobId && fresh(l, Date.now()));
    put(store, "agent.live", JSON.stringify(live ? [...rest, { ...live, jobId, at: new Date().toISOString() }].slice(-4) : rest));
    bump(store);
  });
}

/** Change the calls, inside a transaction the caller holds. */
function updateIn(store: Store, fn: (calls: AgentCall[]) => AgentCall[]) {
  put(store, "agent.calls", JSON.stringify(fn(agentState(store).calls).slice(-KEEP)));
  bump(store);
}

/**
 * A call starting. Returns its id, for agentEnd. With a `session`, the call is named and coloured
 * by its session ("Mothership app redesign"), and the session remembers it as the last place it went.
 */
export function agentBegin(store: Store, call: Pick<AgentCall, "client" | "tool" | "summary" | "edits" | "where"> & { session?: string }): string {
  const id = newId("ac");
  const at = new Date().toISOString();
  tx(store.db, () => {
    let named: Pick<AgentCall, "client" | "session" | "color"> = { client: call.client };
    if (call.session) {
      const last = placed(call.where) ? { tool: call.tool, summary: call.summary, where: call.where, edits: call.edits, at } : undefined;
      const me = touchSession(store, call.session, call.client, at, last);
      named = { client: me.label, session: me.id, color: me.color };
    }
    updateIn(store, (calls) => [...calls, { ...call, ...named, id, state: "running", startedAt: at }]);
  });
  return id;
}

/** How a call ended, and what it made (a stitch, a pattern, a job), so the studio can point at it. */
export function agentEnd(store: Store, id: string, end: { state: AgentCall["state"]; note?: string; where?: AgentWhere }) {
  tx(store.db, () => {
    const at = new Date().toISOString();
    let ended: AgentCall | undefined;
    updateIn(store, (calls) => calls.map((c) => (c.id === id ? (ended = { ...c, state: end.state, ...(end.note ? { note: end.note.slice(0, 300) } : {}), where: { ...c.where, ...end.where }, endedAt: at }) : c)));
    // What it made says more about where it is than what it was asked: the frame it added, the knit it started.
    if (ended?.session && end.state !== "failed" && placed(ended.where)) {
      const me = sessionsNow(store).find((x) => x.id === ended!.session);
      // Only when no newer call of the session has begun since: two at once end in any order.
      if (me && (!me.last || Date.parse(me.last.at) <= Date.parse(ended.startedAt))) {
        touchSession(store, me.id, me.client, at, { tool: ended.tool, summary: ended.summary, where: ended.where, edits: ended.edits, at: ended.startedAt });
      }
    }
  });
}

/** The person's hand on the model: while it is paused, its edits are refused and it is told why. */
export function setAgentPaused(store: Store, paused: boolean): AgentState {
  tx(store.db, () => { put(store, "agent.paused", paused ? "1" : "0"); bump(store); });
  return agentState(store);
}
