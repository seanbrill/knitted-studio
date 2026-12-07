// Automations kept: each project's, and each run of one (automations-pure.ts says what they are).
//
// One a model drafts is saved off: only the person turns an automation on, and a model changes
// only what it drafted while it is off. A run is a conversation (its chat), the knits it made, what
// it cost, and the Brief it brought up to date, applied or waiting in Review for the person.

import { newId } from "./ids.ts";
import { NotFoundError, ValidationError, type Store } from "./store.ts";
import { getBrief, setProfile } from "./brief.ts";
import { DEFAULT_AUTOMATION, cleanAutomation, nextRun, type Automation, type AutomationChange, type AutomationRun, type AutomationRunState, type RunBrief } from "./automations-pure.ts";
import type { Brief } from "./types.ts";

type Row = Record<string, unknown>;
const json = <T,>(v: unknown, d: T): T => { try { return v == null ? d : (JSON.parse(v as string) as T); } catch { return d; } };

const toAutomation = (r: Row): Automation => ({
  id: r.id as string, projectId: r.project_id as string, name: r.name as string, enabled: !!r.enabled,
  does: json(r.does, DEFAULT_AUTOMATION.does), schedule: json(r.schedule, DEFAULT_AUTOMATION.schedule), model: json(r.model, DEFAULT_AUTOMATION.model),
  plan: json(r.plan, DEFAULT_AUTOMATION.plan), output: json(r.output, DEFAULT_AUTOMATION.output), limits: json(r.limits, DEFAULT_AUTOMATION.limits),
  by: r.by === "model" ? "model" : "human",
  nextRunAt: (r.next_run_at as string) ?? null, lastRunAt: (r.last_run_at as string) ?? null, failures: Number(r.failures ?? 0),
  createdAt: r.created_at as string, updatedAt: r.updated_at as string,
}) as Automation;
const toRun = (r: Row): AutomationRun => ({
  id: r.id as string, automationId: r.automation_id as string, projectId: r.project_id as string,
  chatId: (r.chat_id as string) ?? null, jobId: (r.job_id as string) ?? null,
  startedAt: r.started_at as string, endedAt: (r.ended_at as string) ?? null, state: r.state as AutomationRunState, late: !!r.late,
  summary: (r.summary as string) ?? null, knitIds: json(r.knit_ids, [] as string[]), cost: Number(r.cost ?? 0), notes: json(r.notes, [] as string[]),
  brief: json<RunBrief | null>(r.brief, null),
});

export function listAutomations(store: Store, projectId?: string): Automation[] {
  const rows = projectId
    ? store.db.prepare("select * from automations where project_id = ? and deleted_at is null order by created_at").all(projectId)
    : store.db.prepare("select a.* from automations a join projects p on p.id = a.project_id where a.deleted_at is null and p.deleted_at is null order by a.created_at").all();
  return (rows as Row[]).map(toAutomation);
}
export function getAutomation(store: Store, id: string): Automation {
  const r = store.db.prepare("select * from automations where id = ? and deleted_at is null").get(id) as Row | undefined;
  if (!r) throw new NotFoundError("There is no such automation. list_automations gives a project's.");
  return toAutomation(r);
}

const checked = (change: AutomationChange, was?: Automation) => {
  try { return cleanAutomation(change, was); } catch (e) { throw new ValidationError((e as Error).message); }
};

/** A new automation, saved off: the person turns it on (setAutomationEnabled). */
export function createAutomation(store: Store, projectId: string, change: AutomationChange, o: { by?: "human" | "model"; now?: Date } = {}): Automation {
  store.getProject(projectId);
  const a = checked(change);
  const id = newId("au"), t = (o.now ?? new Date()).toISOString();
  store.write(() => {
    store.db.prepare("insert into automations (id, project_id, name, enabled, does, schedule, model, plan, output, limits, by, created_at, updated_at) values (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, projectId, a.name, JSON.stringify(a.does), JSON.stringify(a.schedule), JSON.stringify(a.model), JSON.stringify(a.plan), JSON.stringify(a.output), JSON.stringify(a.limits), o.by ?? "human", t, t);
    store.logRow(projectId, o.by ?? "human", "automation.created", a.name, null);
  });
  return getAutomation(store, id);
}

/** Change an automation: what is not given stays. A model changes only one it drafted, while it is off. */
export function updateAutomation(store: Store, id: string, change: AutomationChange, o: { by?: "human" | "model"; now?: Date } = {}): Automation {
  const was = getAutomation(store, id);
  if (o.by === "model" && (was.by !== "model" || was.enabled)) throw new ValidationError("Only the person changes an automation they made, or one that is on. Draft a new one instead, for them to check.");
  const a = checked(change, was);
  const now = o.now ?? new Date();
  store.write(() => {
    store.db.prepare("update automations set name = ?, does = ?, schedule = ?, model = ?, plan = ?, output = ?, limits = ?, next_run_at = ?, updated_at = ? where id = ?")
      .run(a.name, JSON.stringify(a.does), JSON.stringify(a.schedule), JSON.stringify(a.model), JSON.stringify(a.plan), JSON.stringify(a.output), JSON.stringify(a.limits),
        was.enabled ? nextRun(a.schedule, now) : null, now.toISOString(), id);
  });
  return getAutomation(store, id);
}

/** Turn it on, from the next time its schedule gives, or off. The person's alone: no model calls this. */
export function setAutomationEnabled(store: Store, id: string, on: boolean, o: { now?: Date } = {}): Automation {
  const a = getAutomation(store, id);
  const now = o.now ?? new Date();
  store.write(() => {
    store.db.prepare("update automations set enabled = ?, failures = case when ? then 0 else failures end, next_run_at = ?, updated_at = ? where id = ?")
      .run(on ? 1 : 0, on ? 1 : 0, on ? nextRun(a.schedule, now) : null, now.toISOString(), id);
    store.logRow(a.projectId, "human", on ? "automation.on" : "automation.off", a.name, null);
  });
  return getAutomation(store, id);
}

/** Gone from the list; its runs and the knits they made stay. */
export function deleteAutomation(store: Store, id: string): void {
  const a = getAutomation(store, id);
  store.write(() => {
    store.db.prepare("update automations set deleted_at = ?, enabled = 0, next_run_at = null where id = ?").run(new Date().toISOString(), id);
    store.logRow(a.projectId, "human", "automation.deleted", a.name, null);
  });
}

/** Those on and due by `now`, the longest due first. */
export function dueAutomations(store: Store, now = new Date()): Automation[] {
  return (store.db.prepare("select a.* from automations a join projects p on p.id = a.project_id where a.enabled = 1 and a.deleted_at is null and p.deleted_at is null and a.next_run_at is not null and a.next_run_at <= ? order by a.next_run_at").all(now.toISOString()) as Row[]).map(toAutomation);
}

// ── runs ─────────────────────────────────────────────────────────────────────

/**
 * A run begins. The next one is from now: runs missed while knitted was closed are one run, `late`.
 * `manual`: Run now, which leaves the schedule as it is.
 */
export function startRun(store: Store, id: string, o: { now?: Date; late?: boolean; manual?: boolean } = {}): AutomationRun {
  const a = getAutomation(store, id);
  const now = o.now ?? new Date(), t = now.toISOString();
  const runId = newId("ar", now.getTime());
  store.write(() => {
    store.db.prepare("insert into automation_runs (id, automation_id, project_id, started_at, state, late) values (?, ?, ?, ?, 'running', ?)").run(runId, id, a.projectId, t, o.late ? 1 : 0);
    store.db.prepare("update automations set last_run_at = ?, next_run_at = ? where id = ?").run(t, o.manual ? a.nextRunAt : a.enabled ? nextRun(a.schedule, now) : null, id);
  });
  return getRun(store, runId);
}
export function getRun(store: Store, runId: string): AutomationRun {
  const r = store.db.prepare("select * from automation_runs where id = ?").get(runId) as Row | undefined;
  if (!r) throw new NotFoundError("There is no such run.");
  return toRun(r);
}
/** An automation's runs, the newest first. */
export function listRuns(store: Store, automationId: string, o: { limit?: number } = {}): AutomationRun[] {
  return (store.db.prepare("select * from automation_runs where automation_id = ? order by started_at desc, rowid desc limit ?").all(automationId, o.limit ?? 50) as Row[]).map(toRun);
}
/** How many runs made posts, for the topics each takes in turn. */
export function postRuns(store: Store, automationId: string): number {
  return Number((store.db.prepare("select count(*) as n from automation_runs where automation_id = ? and state = 'done' and knit_ids != '[]'").get(automationId) as Row).n);
}
/** What it cost this calendar month, on Claude. */
export function monthSpend(store: Store, automationId: string, now = new Date()): number {
  const from = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  return Number((store.db.prepare("select coalesce(sum(cost), 0) as c from automation_runs where automation_id = ? and started_at >= ?").get(automationId, from) as Row).c);
}

/** While it runs: its chat, its job, and what it has so far. */
export function updateRun(store: Store, runId: string, p: Partial<Pick<AutomationRun, "chatId" | "jobId" | "summary" | "knitIds" | "cost" | "notes" | "brief">>): AutomationRun {
  const sets: string[] = [], args: (string | number | null)[] = [];
  const put = (col: string, v: string | number | null) => { sets.push(`${col} = ?`); args.push(v); };
  if (p.chatId !== undefined) put("chat_id", p.chatId);
  if (p.jobId !== undefined) put("job_id", p.jobId);
  if (p.summary !== undefined) put("summary", p.summary);
  if (p.knitIds !== undefined) put("knit_ids", JSON.stringify(p.knitIds));
  if (p.cost !== undefined) put("cost", p.cost);
  if (p.notes !== undefined) put("notes", JSON.stringify(p.notes));
  if (p.brief !== undefined) put("brief", p.brief ? JSON.stringify(p.brief) : null);
  if (sets.length) store.write(() => store.db.prepare(`update automation_runs set ${sets.join(", ")} where id = ?`).run(...args, runId));
  return getRun(store, runId);
}

/**
 * A run over. A failed one counts toward turning the automation off: `paused` says this one did.
 * A run that did its work sets the count back to none.
 */
export function finishRun(store: Store, runId: string, end: { state: Exclude<AutomationRunState, "running">; summary?: string; now?: Date } & Partial<Pick<AutomationRun, "knitIds" | "cost" | "notes" | "brief">>): { run: AutomationRun; paused: boolean } {
  updateRun(store, runId, { summary: end.summary, knitIds: end.knitIds, cost: end.cost, notes: end.notes, brief: end.brief });
  const run = getRun(store, runId);
  let paused = false;
  store.write(() => {
    store.db.prepare("update automation_runs set state = ?, ended_at = ? where id = ?").run(end.state, (end.now ?? new Date()).toISOString(), runId);
    const a = store.db.prepare("select * from automations where id = ?").get(run.automationId) as Row | undefined;
    if (!a) return;
    const auto = toAutomation(a);
    if (end.state === "failed") {
      const failures = auto.failures + 1;
      paused = auto.enabled && failures >= auto.limits.pauseAfter;
      store.db.prepare("update automations set failures = ?, enabled = case when ? then 0 else enabled end, next_run_at = case when ? then null else next_run_at end where id = ?").run(failures, paused ? 1 : 0, paused ? 1 : 0, auto.id);
      if (paused) store.logRow(auto.projectId, "human", "automation.off", auto.name, { failures });
    } else if (end.state === "done") store.db.prepare("update automations set failures = 0 where id = ?").run(auto.id);
  });
  return { run: getRun(store, runId), paused };
}

/** Runs knitted closed on: said so, and not counted as failures. */
export function recoverRuns(store: Store, now = new Date()): number {
  return store.write(() => Number(store.db.prepare("update automation_runs set state = 'interrupted', ended_at = ?, summary = coalesce(summary, 'knitted closed while it ran.') where state = 'running'").run(now.toISOString()).changes));
}

/** The knits a run made, marked as its: Review and Knits say which automation made them. */
export function attachKnits(store: Store, runId: string, knitIds: string[]): void {
  const run = getRun(store, runId);
  store.write(() => { const set = store.db.prepare("update knits set automation_id = ?, run_id = ? where id = ?"); for (const id of knitIds) set.run(run.automationId, runId, id); });
}

/** The profile its last posts were made from: what "what's new" is new since. */
export function profileSeen(store: Store, id: string): string | null {
  return ((store.db.prepare("select profile_seen from automations where id = ?").get(id) as Row | undefined)?.profile_seen as string) ?? null;
}
export function setProfileSeen(store: Store, id: string, profile: string): void {
  store.write(() => store.db.prepare("update automations set profile_seen = ? where id = ?").run(profile, id));
}

// ── a Brief brought up to date, waiting in Review ────────────────────────────

/** Runs whose new profile waits for the person: one project's, or every project's. */
export function briefsWaiting(store: Store, projectId?: string): AutomationRun[] {
  const rows = store.db.prepare(`select * from automation_runs where brief is not null and json_extract(brief, '$.state') = 'waiting'${projectId ? " and project_id = ?" : ""} order by started_at`).all(...(projectId ? [projectId] : [])) as Row[];
  return rows.map(toRun);
}

/** The person's answer to a new profile in Review: saved as the Brief (Undo puts the one before back), or let go. */
export function decideBrief(store: Store, runId: string, to: "apply" | "discard"): { run: AutomationRun; brief: Brief } {
  const run = getRun(store, runId);
  if (run.brief?.state !== "waiting") throw new ValidationError("That change to the Brief is not waiting any more.");
  const name = (store.db.prepare("select name from automations where id = ?").get(run.automationId) as Row | undefined)?.name as string | undefined;
  let brief = getBrief(store, run.projectId);
  if (to === "apply") brief = setProfile(store, run.projectId, run.brief.after, { actor: "human", source: { ...brief.source, automation: { id: run.automationId, name: name ?? "An automation", runId } } });
  updateRun(store, runId, { brief: { ...run.brief, state: to === "apply" ? "applied" : "discarded", at: new Date().toISOString() } });
  return { run: getRun(store, runId), brief };
}
