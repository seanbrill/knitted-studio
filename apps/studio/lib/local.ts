// Models on this computer, for the studio (phase 6): what this computer has, the catalogue and
// what fits, what is downloaded, the download as a job, and the one runtime this server keeps.
//
// The runtime is llama.cpp's server, a child of this server. It stops on its own after 15
// minutes unused; Electron's main process stops it when knitted quits, from the record it
// leaves (electron/local-model.mjs); one left behind by a crash is stopped when the server
// starts again (instrumentation.ts).

import { join } from "node:path";
import { readFile } from "node:fs/promises";
import {
  anyRuntime, createRuntime, describeComputer, describeSpeed, ensureRuntime, fitModel, getCatalogue, hasRuntime, installModel,
  installedModels, measureSpeed, pathsFor, pickModels, removeModel, roomFor, runtimeFor, thisComputer,
} from "@knitted/local";
import { NotFoundError, ValidationError, type Store } from "@knitted/core/node";
import { openaiProvider } from "@knitted/agent";

export type LocalUse = "everything" | "small" | "nothing";
export interface LocalSettings { use: LocalUse; model: string | null }
const DEFAULTS: LocalSettings = { use: "nothing", model: null };

type Runtime = ReturnType<typeof createRuntime>;
type Computer = Awaited<ReturnType<typeof thisComputer>>;
type Catalogue = Awaited<ReturnType<typeof getCatalogue>>["catalogue"];
type Entry = Catalogue["models"][number];

const g = globalThis as unknown as { __knittedLocal?: { runtime: Runtime; computer?: Promise<Computer>; downloads: Map<string, AbortController>; booted?: boolean } };

const where = (s: Store) => ({ modelsDir: s.paths.modelsDir, logFile: join(s.paths.root, "logs", "local-model.log"), record: join(s.paths.modelsDir, "runtime.json") });

function local(s: Store) {
  g.__knittedLocal ??= { runtime: createRuntime({ logFile: where(s).logFile, record: where(s).record }), downloads: new Map() };
  return g.__knittedLocal;
}

/** The one runtime this server keeps. */
export const localRuntime = (s: Store) => local(s).runtime;

/** What this computer has, read once per server: it does not change while knitted runs. */
export function computer(s: Store): Promise<Computer> {
  const l = local(s);
  l.computer ??= thisComputer().catch((e) => { l.computer = undefined; throw e; });
  return l.computer;
}

/** The catalogue: the published one, kept a day, or the one that came with knitted. */
export const catalogue = (s: Store) => getCatalogue({ cacheFile: join(s.paths.modelsDir, "catalogue.json") });

export function localSettings(s: Store): LocalSettings {
  return { ...DEFAULTS, ...s.getSetting("local", DEFAULTS) };
}

const GB = 1024 ** 3;
const gb = (b: number) => `${Math.round((b / GB) * 10) / 10} GB`;
const bytesOf = (m: Entry) => m.weights.bytes + (m.projector?.bytes ?? 0) + (m.extra ?? []).reduce((a, f) => a + f.bytes, 0);

/** Everything Settings shows: this computer, the models grouped by how they fit, what is downloaded, what is running. */
export async function localView(s: Store, use: "small" | "pages" | "everything" = "small") {
  const [c, { catalogue: cat, from }, installed] = await Promise.all([computer(s), catalogue(s), installedModels(s.paths.modelsDir)]);
  const room = roomFor(c);
  const chat = cat.models.filter((m) => m.kind === "chat");
  const picks = pickModels(chat, c, use);
  const card = (r: { model: Entry; fit: ReturnType<typeof fitModel> }) => ({
    id: r.model.id, name: r.model.name, description: r.model.description, kind: r.model.kind,
    bytes: bytesOf(r.model), sees: r.model.sees, tools: r.model.tools, licence: r.model.licence,
    scores: r.model.knitted?.scores ?? null, trialAt: r.model.knitted?.trialAt ?? null,
    fit: { ...r.fit, note: r.fit.group === "big" ? `Needs ${gb(r.fit.need)}; this computer has room for ${gb(r.fit.room)}.` : null },
    downloaded: installed.some((i) => i.id === r.model.id),
  });
  const settings = localSettings(s);
  const going = s.listJobs({ kind: "local-download", active: true });
  const speed = s.getSetting<{ model: string; wordsPerSecond: number; at: string } | null>("local.speed", null);
  return {
    computer: { text: describeComputer(c, room), os: c.os, arch: c.arch, gpu: c.gpu, memory: c.memory, room },
    catalogue: { from, publishedAt: cat.publishedAt, runtime: cat.runtime.llama.tag },
    groups: { well: picks.well.map(card), slowly: picks.slowly.map(card), big: picks.big.map(card) },
    recommended: picks.recommended,
    installed: installed.map((i) => ({ id: i.id, name: i.entry.name, kind: i.entry.kind, bytes: i.bytes, at: i.at })),
    downloads: going.map((j) => ({ jobId: j.id, ...(j.input as object), progress: j.progress })),
    status: localRuntime(s).status(),
    speed: speed ? { ...speed, text: describeSpeed(speed.wordsPerSecond) } : null,
    settings,
  };
}

/** Save what the model on this computer is used for, and which one. */
export async function saveLocalSettings(s: Store, patch: Partial<LocalSettings>) {
  const next = { ...localSettings(s), ...patch };
  if (patch.model) {
    const ok = (await installedModels(s.paths.modelsDir)).some((m) => m.id === patch.model);
    if (!ok) throw new ValidationError("That model is not downloaded yet. Download it first.");
  }
  if (next.use !== "nothing" && !next.model) throw new ValidationError("Choose a downloaded model first.");
  s.setSetting("local", next);
  return next;
}

async function entryOf(s: Store, id: string): Promise<Entry> {
  const { catalogue: cat } = await catalogue(s);
  const m = cat.models.find((x) => x.id === id) ?? (await installedModels(s.paths.modelsDir)).find((x) => x.id === id)?.entry;
  if (!m) throw new NotFoundError("knitted does not offer that model.");
  return m as Entry;
}

/**
 * Download a model, and the runtime with it the first time, as a job: progress shows
 * anywhere and it carries on after a restart (a partial file resumes). One at a time per model.
 */
export async function startDownload(s: Store, id: string) {
  const going = s.listJobs({ kind: "local-download", active: true }).find((j) => (j.input as { id?: string })?.id === id);
  if (going) return going;
  const entry = await entryOf(s, id);
  const c = await computer(s);
  if (entry.kind === "chat" && fitModel(entry, c).group === "big") throw new ValidationError(`${entry.name} is too big for this computer.`);
  const { catalogue: cat } = await catalogue(s);
  const rt = entry.kind === "chat" ? runtimeFor(cat, c) : null;
  if (entry.kind === "chat" && !rt) throw new ValidationError("knitted has no runtime for this computer yet.");
  const tag = cat.runtime.llama.tag;
  const needRuntime = rt ? !(await hasRuntime(rt, { modelsDir: s.paths.modelsDir, tag })) : false;
  const runtimeBytes = needRuntime && rt ? rt.bytes + (rt.with ?? []).reduce((a, f) => a + f.bytes, 0) : 0;
  const total = bytesOf(entry) + runtimeBytes;
  const job = s.createJob("local-download", null, { id, name: entry.name, bytes: total });
  const ctl = new AbortController();
  local(s).downloads.set(job.id, ctl);
  let last = 0;
  const report = (p: { step: string; file: string; have: number }, force = false) => {
    const t = Date.now();
    if (!force && t - last < 400) return;
    last = t;
    try { s.updateJob(job.id, { status: "running", progress: { ...p, bytes: total } }); } catch { /* removed */ }
  };
  s.updateJob(job.id, { status: "running", progress: { step: needRuntime ? "runtime" : "model", file: "", have: 0, bytes: total } });
  void (async () => {
    try {
      if (needRuntime && rt) {
        await ensureRuntime(rt, { modelsDir: s.paths.modelsDir, tag, os: c.os, signal: ctl.signal, onProgress: (done: number) => report({ step: "runtime", file: rt.file, have: done }) });
      }
      await installModel(entry, { modelsDir: s.paths.modelsDir, signal: ctl.signal, onProgress: (p: { file: string; have: number }) => report({ step: "model", file: p.file, have: runtimeBytes + p.have }) });
      s.updateJob(job.id, { status: "done", progress: { step: "done", file: "", have: total, bytes: total }, result: { id, bytes: bytesOf(entry) } });
      // The first model downloaded is the one used, until the person picks another.
      const set = localSettings(s);
      if (!set.model) s.setSetting("local", { ...set, model: id });
    } catch (e) {
      const stopped = ctl.signal.aborted;
      try { s.updateJob(job.id, stopped ? { status: "cancelled", error: "Paused. The part downloaded is kept: Resume carries on from there." } : { status: "failed", error: (e as Error).message }); } catch { /* removed */ }
    } finally { local(s).downloads.delete(job.id); }
  })();
  return s.getJob(job.id);
}

/** Pause a download: what is downloaded so far is kept, and the next start carries on from it. */
export function pauseDownload(s: Store, jobId: string) {
  local(s).downloads.get(jobId)?.abort();
  return s.getJob(jobId);
}

/** Remove a downloaded model, stopping it first if it is running. */
export async function removeLocalModel(s: Store, id: string) {
  const rt = localRuntime(s);
  if (rt.status().model === id) await rt.stop();
  const r = await removeModel(id, { modelsDir: s.paths.modelsDir });
  if (!r.removed) throw new NotFoundError("That model is not downloaded.");
  const set = localSettings(s);
  if (set.model === id) {
    const next = (await installedModels(s.paths.modelsDir)).find((m) => m.entry.kind === "chat")?.id ?? null;
    s.setSetting("local", { use: next ? set.use : "nothing", model: next });
  }
  return r;
}

/**
 * The model running, started if it isn't: the one chosen in Settings unless another is named.
 * Gives the runtime's status, with its base URL.
 */
export async function ensureLocalModel(s: Store, id?: string) {
  const want = id ?? localSettings(s).model;
  if (!want) throw new ValidationError("No model on this computer is chosen. Download one in Settings, Your model.");
  const m = (await installedModels(s.paths.modelsDir)).find((x) => x.id === want);
  if (!m) throw new ValidationError("That model is not downloaded. Download it in Settings, Your model.");
  const rt = localRuntime(s);
  const st = rt.status();
  if (st.state === "running" && st.model === want) { rt.touch(); return st; }
  const c = await computer(s);
  const fit = fitModel(m.entry, c);
  if (fit.group === "big") throw new ValidationError(`${m.entry.name} needs ${gb(fit.need)}; this computer has room for ${gb(fit.room)}. Choose a smaller model.`);
  const { catalogue: cat } = await catalogue(s);
  const file = runtimeFor(cat, c);
  let server: string | null = null;
  if (file) server = await ensureRuntime(file, { modelsDir: s.paths.modelsDir, tag: cat.runtime.llama.tag, os: c.os }).catch(() => null);
  // Offline with a newer catalogue: the runtime already here does.
  server ??= (await anyRuntime({ modelsDir: s.paths.modelsDir, compute: file?.compute ?? c.gpu?.compute ?? "cpu", os: c.os }))?.path ?? null;
  if (!server) throw new ValidationError("The runtime that runs models is not downloaded, and could not be fetched. Connect to the internet once, then try again.");
  const p = pathsFor(s.paths.modelsDir, m.entry);
  return rt.start(want, { command: [server], weights: p.weights, projector: p.projector, context: fit.context!, where: fit.where! });
}

/** Stop the model running, giving its memory back. */
export const stopLocalModel = (s: Store) => localRuntime(s).stop();

/** Start the chosen model if need be, time a short reply, and keep the result for Settings. */
export async function testSpeed(s: Store, id?: string) {
  const st = await ensureLocalModel(s, id);
  const r = await measureSpeed(st.baseUrl!);
  localRuntime(s).touch();
  s.setSetting("local.speed", { model: st.model, wordsPerSecond: r.wordsPerSecond, tokensPerSecond: r.tokensPerSecond, at: new Date().toISOString() });
  return { ...r, model: st.model, text: describeSpeed(r.wordsPerSecond), sample: r.text };
}

/** The last lines of the runtime's log, for Settings. */
export async function localLog(s: Store, lines = 200) {
  const text = await readFile(where(s).logFile, "utf8").catch(() => "");
  return text.split(/\r?\n/).filter(Boolean).slice(-lines);
}

/**
 * When the server starts: a model a crash left running is stopped, and downloads the app
 * closed on carry on.
 */
export async function bootLocal(s: Store) {
  const l = local(s);
  if (l.booted) return;
  l.booted = true;
  await l.runtime.stopLeftover().catch(() => false);
  const recent = Date.now() - 7 * 86_400_000;
  const closed = s.listJobs({ kind: "local-download", status: "interrupted", limit: 20 }).filter((j) => Date.parse(j.updatedAt) > recent);
  const ids = [...new Set(closed.map((j) => (j.input as { id?: string })?.id).filter((x): x is string => !!x))];
  const done = new Set((await installedModels(s.paths.modelsDir)).map((m) => m.id));
  for (const id of ids) {
    // Only when nothing newer about it happened: a pause, a finish, or a removal since.
    const newest = s.listJobs({ kind: "local-download", limit: 50 }).find((j) => (j.input as { id?: string })?.id === id);
    if (newest?.status === "interrupted" && !done.has(id)) await startDownload(s, id).catch((e) => console.error(`Could not carry on downloading ${id}: ${(e as Error).message}`));
  }
}

/** Billions of parameters, from the catalogue's "4B" or "0.8B". */
const billions = (p: string) => Number.parseFloat(p) || 0;

/**
 * knitted's own agent on the model chosen for this computer (phase 7): it starts when first
 * asked ("Starting Qwen3.5 4B, about 10 seconds") and every request keeps it from stopping
 * as idle. A model under 3B is asked without thinking, which it can end a reply with alone.
 */
export async function localProvider(s: Store, id?: string) {
  const want = id ?? localSettings(s).model;
  if (!want) throw new ValidationError("No model on this computer is chosen. Download one in Settings, Your model.");
  const m = (await installedModels(s.paths.modelsDir)).find((x) => x.id === want);
  if (!m) throw new ValidationError("The model chosen for this computer is not downloaded any more. Choose another in Settings, Your model.");
  const fit = fitModel(m.entry, await computer(s));
  if (fit.group === "big") throw new ValidationError(`${m.entry.name} needs ${gb(fit.need)}; this computer has room for ${gb(fit.room)}. Choose a smaller model.`);
  const seconds = Math.max(5, Math.round((m.entry.weights.bytes / GB) * 3 / 5) * 5);
  return openaiProvider({
    id: `local:${m.id}`, name: m.entry.name, context: fit.context!, sees: !!(m.entry.sees && m.entry.projector),
    thinking: billions(m.entry.model.parameters) >= 3,
    endpoint: async () => { const st = await ensureLocalModel(s, m.id); return { baseUrl: st.baseUrl!, model: m.id }; },
    prepare: async ({ onEvent }: { onEvent: (e: object) => void }) => {
      const st = localRuntime(s).status();
      if (!(st.state === "running" && st.model === m.id)) onEvent({ type: "note", text: `Starting ${m.entry.name}, about ${seconds} seconds.` });
      await ensureLocalModel(s, m.id);
    },
  });
}

/**
 * Where a run goes. "local" in the picker is the model on this computer; with Auto,
 * Settings says: Everything goes there, Small tasks (work on a pattern) go there and the rest
 * to Claude when there is a key, Nothing keeps it all on Claude. Gives the provider when it is
 * the model here, and the tools for the task.
 */
export function routeRun(s: Store, model: string, { patternId, hasKey, small = !!patternId }: { patternId?: string | null; hasKey: boolean; small?: boolean }) {
  const set = localSettings(s);
  const toolSet = patternId ? "patterns" : "start";
  const here = model === "local" || (model === "auto" && !!set.model && (set.use === "everything" || (set.use === "small" && (small || !hasKey))));
  return here ? { provider: localProvider(s), toolSet } : null;
}

/** "On this computer: Qwen3.5 4B", among the models to pick, once one is downloaded and chosen. */
export async function localChoice(s: Store): Promise<{ id: string; label: string } | null> {
  const set = localSettings(s);
  if (!set.model) return null;
  const m = (await installedModels(s.paths.modelsDir)).find((x) => x.id === set.model);
  return m ? { id: "local", label: `On this computer: ${m.entry.name} (free and private)` } : null;
}
