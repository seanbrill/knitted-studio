// A 3D model of a character made from its pictures (December plan, phase 11b), with the person's
// Tripo or Meshy key: the pictures go to the provider, which makes a textured model; it is
// checked for a rig and rigged with Mixamo's bones (so knitted's poses fit it), kept in Yarn
// under Characters/<name>/3D, and becomes the character's model. Then it is drawn from the front,
// the side and the back and checked against the character's pictures, as a new pose is.
//
// It is a job: a model takes a few minutes. Its price is worked out first and held against the
// Spending limits. A key goes only to its own provider, never into an error, a log or the
// database; the files come back from addresses the provider signs, fetched without the key.
// KNITTED_GENERATE_API sends every address to a stand-in, as <that>/<host>/<path>: the tests'.
//
// The providers' requests follow their docs as read on 2026-12-08 (claude-workspace notes in
// 11b-providers.md); answers are read leniently, wherever the field is.

import sharp from "sharp";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ValidationError, type Store } from "./store.ts";
import { getSecret } from "./secrets.ts";
import { recordUsage, spendCheck, spendLimits, spentSince, monthStart } from "./usage.ts";
import { money } from "./gen-pure.ts";
import { MODEL3D_SOURCES, MODEL3D_VIEWS, model3dCost, model3dKey, type Model3dProvider } from "./make3d-pure.ts";
import { MODEL_MAX_BYTES, modelFacts } from "./glb-pure.ts";
import { VIEW_WORDS, type Character, type CharacterRef, type PoseCheck } from "./characters-pure.ts";
import { getCharacter, updateCharacter, type PoseChecker } from "./characters.ts";
import { LIBRARY_ID, type MadeBy, type Yarn } from "./types.ts";
import { getYarn, importYarn, uploadTempPath, yarnPath } from "./yarn.ts";

export interface Make3dDeps {
  fetch?: typeof fetch;
  key?: (p: Model3dProvider) => Promise<string | null>;
  /** Where every address goes instead (tests). */
  base?: string;
  /** How long to wait between asking how a task is going (tests: none). */
  pollMs?: number;
  /** The engine: a model in Yarn drawn from these views, see-through PNGs. */
  views?: (yarnId: string, views: string[]) => Promise<{ view: string; png: Buffer }[]>;
  /** The engine: a model's thumbnail in Yarn. */
  thumb?: (yarnId: string) => Promise<unknown>;
  /** The person's model that can see: the drawn views checked against the pictures. */
  check?: PoseChecker | null;
}

export interface Make3dInput {
  provider?: Model3dProvider;
  /** Rigged with Mixamo's bones, so it can be posed: true if left out. */
  rig?: boolean;
  /** Which of its pictures, by Yarn id. Left out: its front, then three-quarter, side and back. */
  refs?: string[];
  /** It becomes the character's model: true if left out. */
  setAsModel?: boolean;
  name?: string;
  actor?: "human" | "model";
}

export interface Make3dPlan {
  character: Character;
  provider: Model3dProvider;
  model: string;
  rig: boolean;
  refs: CharacterRef[];
  cost: number;
  say: string;
}

export interface Make3dResult {
  characterId: string;
  characterName: string;
  yarn: { id: string; name: string };
  provider: Model3dProvider;
  rigged: boolean;
  skeleton: "mixamo" | "other" | null;
  triangles: number;
  cost: number;
  /** The drawn views checked against the pictures, or null when they were not. */
  check: { onModel: boolean | null; summary: string; by: string; cost: number; views: Record<string, PoseCheck | null> } | null;
  setAsModel: boolean;
  notes: string[];
}

class Make3dError extends Error {}

const keyFor = (store: Store, deps: Make3dDeps) => (p: Model3dProvider) => (deps.key ? deps.key(p) : getSecret(model3dKey(p), store.paths.root));
const via = (url: string, base: string | undefined) => (base ? `${base.replace(/\/$/, "")}/${url.replace(/^https?:\/\//, "")}` : url);
const baseOf = (deps: Make3dDeps) => deps.base ?? process.env.KNITTED_GENERATE_API;

/** Which provider: the one asked for, else the first with a key. Throws in words. */
async function providerFor(store: Store, deps: Make3dDeps, asked?: Model3dProvider): Promise<Model3dProvider> {
  const key = keyFor(store, deps);
  if (asked) {
    if (!MODEL3D_SOURCES[asked]) throw new ValidationError(`knitted makes 3D models with ${Object.values(MODEL3D_SOURCES).map((s) => s.name).join(" or ")}.`);
    if (!(await key(asked).catch(() => null))) throw new ValidationError(`${MODEL3D_SOURCES[asked].name} needs your key first. Add it in Settings, Photos and video.`);
    return asked;
  }
  for (const p of ["tripo", "meshy"] as Model3dProvider[]) if (await key(p).catch(() => null)) return p;
  throw new ValidationError("Making a 3D model needs a Tripo or Meshy key. Add one in Settings, Photos and video.");
}

/** What a new model will be: the pictures sent, the provider and its price. Throws in words. */
export async function plan3d(store: Store, characterId: string, input: Make3dInput = {}, deps: Make3dDeps = {}): Promise<Make3dPlan> {
  const character = getCharacter(store, characterId);
  const provider = await providerFor(store, deps, input.provider);
  const src = MODEL3D_SOURCES[provider];
  const rig = input.rig !== false;
  let refs: CharacterRef[];
  if (input.refs?.length) {
    refs = input.refs.map((id) => {
      const r = character.refs.find((x) => x.yarnId === id);
      if (!r) throw new ValidationError(`${id} is not one of ${character.name}'s pictures. get_character lists them.`);
      return r;
    });
    refs.sort((a, b) => (a.view === "front" ? -1 : 0) - (b.view === "front" ? -1 : 0));
  } else refs = MODEL3D_VIEWS.map((v) => character.refs.find((r) => r.view === v)).filter((r): r is CharacterRef => !!r);
  if (!refs.length || refs[0].view !== "front") throw new ValidationError(`${character.name} needs a picture of its front first: a 3D model is made from it. Add one with set_character, marked front.`);
  refs = refs.slice(0, src.pictures);
  for (const r of refs) {
    const y = getYarn(store, r.yarnId);
    if (y.kind !== "image") throw new ValidationError(`${y.name} is not a picture, so a model cannot be made from it.`);
  }
  const cost = model3dCost(provider, rig);
  const ok = spendCheck(store);
  if (!ok.ok) throw new ValidationError(ok.why);
  const l = spendLimits(store);
  if (l.monthly != null) {
    const left = l.monthly - spentSince(store, monthStart());
    if (cost > left) throw new ValidationError(`That would cost about ${money(cost)}, and your monthly limit has ${money(Math.max(0, left))} left. Raise it in Settings, Spending.`);
  }
  const from = refs.length === 1 ? "its front picture" : `${refs.length} of its pictures (${refs.map((r) => VIEW_WORDS[r.view].toLowerCase()).join(", ")})`;
  const say = `a ${rig ? "rigged " : ""}3D model of ${character.name} from ${from}, with ${src.name}, for about ${money(cost)}`;
  return { character, provider, model: src.model, rig, refs, cost, say };
}

/** Plan it, then make it as a job. Returns at once, with the job and the plan. */
export async function start3d(store: Store, characterId: string, input: Make3dInput = {}, deps: Make3dDeps = {}) {
  const p = await plan3d(store, characterId, input, deps);
  const job = store.createJob("make3d", p.character.projectId, { characterId, provider: p.provider, rig: p.rig, say: p.say });
  run3d(store, job.id, p, input, deps).catch(() => { /* kept on the job */ });
  return { job, ...p };
}

// ── asking the providers ──────────────────────────────────────────────────────

type Json = Record<string, unknown>;

async function ask(deps: Make3dDeps, name: string, url: string, init: RequestInit, timeoutMs = 60_000): Promise<Json> {
  const f = deps.fetch ?? globalThis.fetch;
  let res: Response;
  try { res = await f(via(url, baseOf(deps)), { ...init, signal: AbortSignal.timeout(timeoutMs) }); }
  catch (e) { throw new Make3dError((e as Error).name === "TimeoutError" ? `${name} took too long to answer. Try again.` : `${name} did not answer. Check the internet connection.`); }
  const text = await res.text();
  let body: Json = {};
  try { body = text ? (JSON.parse(text) as Json) : {}; } catch { /* said below */ }
  const said = String((body.message ?? (body.error as Json | undefined)?.message ?? body.error ?? "") as string).replace(/\s+/g, " ").slice(0, 300);
  const code = Number(body.code ?? 0);
  if (res.status === 402 || code === 2010 || /balance|credit|insufficient/i.test(said)) throw new Make3dError(`${name} says the key is out of credit. Top it up on ${name}'s site, then try again.`);
  if (res.status === 401 || res.status === 403) throw new Make3dError(`${name} did not take the key. Check it in Settings, Photos and video.`);
  if (res.status === 429 || code === 1007 || code === 2000) throw new Make3dError(`${name} says too many at once for now. Wait a minute, and try again.`);
  if (!res.ok) throw new Make3dError(`${name} answered ${res.status}${said ? `: ${said}` : ""}.`);
  if (code !== 0) throw new Make3dError(`${name} could not do it${said ? `: ${said}` : ""}.`);
  return body;
}

/** The first string under any of these keys, however deep: providers move their fields about. */
function find(v: unknown, keys: string[], depth = 0): string | undefined {
  if (!v || typeof v !== "object" || depth > 6) return undefined;
  const o = v as Json;
  for (const k of keys) if (typeof o[k] === "string" && o[k]) return o[k] as string;
  for (const x of Object.values(o)) { const r = find(x, keys, depth + 1); if (r) return r; }
  return undefined;
}
function findBool(v: unknown, key: string, depth = 0): boolean | undefined {
  if (!v || typeof v !== "object" || depth > 6) return undefined;
  const o = v as Json;
  if (typeof o[key] === "boolean") return o[key] as boolean;
  for (const x of Object.values(o)) { const r = findBool(x, key, depth + 1); if (r !== undefined) return r; }
  return undefined;
}
/** A .glb's address in an answer. */
function glbUrl(v: unknown, depth = 0): string | undefined {
  if (!v || typeof v !== "object" || depth > 6) return undefined;
  for (const [k, x] of Object.entries(v as Json)) {
    if (typeof x === "string" && /^https?:\/\//.test(x) && (/\.glb(\?|$)/i.test(x) || /glb|model_url|pbr_model/i.test(k))) return x;
  }
  for (const x of Object.values(v as Json)) { const r = glbUrl(x, depth + 1); if (r) return r; }
  return undefined;
}

interface Step {
  say: (s: string) => void;
  cancelled: () => boolean;
  /** What a step cost, kept with the key's spending as soon as the provider has charged it. */
  charge: (usd: number) => void;
}

/** Ask how a task is going until it is done; its answer. */
async function waitFor(deps: Make3dDeps, name: string, url: string, headers: Record<string, string>, step: Step, what: string): Promise<Json> {
  const pollMs = deps.pollMs ?? (baseOf(deps) ? 10 : 5000);
  const tries = Math.ceil((20 * 60_000) / Math.max(pollMs, 1000)) + 5;
  for (let i = 0; i < tries; i++) {
    if (step.cancelled()) throw new Make3dError("Cancelled.");
    const r = await ask(deps, name, url, { headers });
    const status = String(find(r, ["status"]) ?? "").toLowerCase();
    const progress = Number(find(r, ["progress"]) ?? (r.data as Json | undefined)?.progress ?? r.progress ?? NaN);
    if (["success", "succeeded", "done", "completed"].includes(status)) return r;
    if (["failed", "cancelled", "canceled", "banned", "expired", "unknown"].includes(status)) {
      const why = find(r, ["error_message", "message"]) ?? status;
      throw new Make3dError(`${name} could not ${what}: ${why.slice(0, 200)}.`);
    }
    if (Number.isFinite(progress)) step.say(`${what[0].toUpperCase()}${what.slice(1)}, ${Math.round(progress)}%`);
    await new Promise((res) => setTimeout(res, pollMs));
  }
  throw new Make3dError(`${name} took more than 20 minutes to ${what}. Try again later.`);
}

/** A picture as a provider takes one: PNG, 256 to 2048 on its long side, on white when see-through. */
async function pictureOf(store: Store, y: Yarn): Promise<Buffer> {
  const img = sharp(await readFile(yarnPath(store, y)), y.mime === "image/svg+xml" ? { density: 300 } : undefined).rotate();
  const m = await img.metadata();
  const long = Math.max(m.width ?? 0, m.height ?? 0);
  const sized = long > 2048 ? img.resize(2048, 2048, { fit: "inside" }) : long < 256 ? img.resize(512, 512, { fit: "inside" }) : img;
  return sized.flatten({ background: "#ffffff" }).png().toBuffer();
}

interface Made3d { url: string; rigged: boolean; notes: string[]; model: string }

async function tripo(key: string, p: Make3dPlan, pictures: Buffer[], deps: Make3dDeps, step: Step): Promise<Made3d> {
  const T = "https://openapi.tripo3d.ai/v3";
  const auth = { authorization: `Bearer ${key}` };
  const json = { ...auth, "content-type": "application/json" };
  step.say("Sending its picture to Tripo");
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(pictures[0])], { type: "image/png" }), "front.png");
  const up = await ask(deps, "Tripo", `${T}/files`, { method: "POST", headers: auth, body: form }, 120_000);
  const token = find(up, ["file_token", "token"]);
  if (!token) throw new Make3dError("Tripo took the picture but gave nothing to make the model from. Try again.");
  const made = await ask(deps, "Tripo", `${T}/generation/image-to-model`, { method: "POST", headers: json, body: JSON.stringify({ input: { type: "png", file_token: token }, model: p.model, texture: true, pbr: true }) });
  const task = find(made, ["task_id", "id"]);
  if (!task) throw new Make3dError("Tripo did not say which task is making the model. Try again.");
  const done = await waitFor(deps, "Tripo", `${T}/tasks/${task}`, auth, step, "make the model");
  step.charge(MODEL3D_SOURCES.tripo.price.model);
  let url = glbUrl(done);
  if (!url) throw new Make3dError("Tripo made the model but gave no .glb for it.");
  const notes: string[] = [];
  let rigged = false;
  if (p.rig) {
    step.say("Checking it can be rigged");
    const check = await ask(deps, "Tripo", `${T}/animations/rig-check`, { method: "POST", headers: json, body: JSON.stringify({ input: task }) });
    const checkTask = find(check, ["task_id"]);
    const checked = checkTask ? await waitFor(deps, "Tripo", `${T}/tasks/${checkTask}`, auth, step, "check the rig") : check;
    const riggable = findBool(checked, "riggable");
    const kind = find(checked, ["rig_type"]) ?? "biped";
    if (riggable === false) notes.push("Tripo says this model cannot be rigged, so it is kept without a rig: it can be placed and turned, not posed.");
    else {
      step.say("Rigging it with Mixamo's bones");
      const rig = await ask(deps, "Tripo", `${T}/animations/rig`, { method: "POST", headers: json, body: JSON.stringify({ input: task, model: "v3.0-20260909", rig_type: kind, spec: "mixamo", out_format: "glb" }) });
      const rigTask = find(rig, ["task_id", "id"]);
      if (!rigTask) throw new Make3dError("Tripo did not say which task is rigging the model. Try again.");
      const r = await waitFor(deps, "Tripo", `${T}/tasks/${rigTask}`, auth, step, "rig the model");
      step.charge(MODEL3D_SOURCES.tripo.price.rig);
      const ru = glbUrl(r);
      if (ru) { url = ru; rigged = true; } else notes.push("Tripo rigged it but gave no .glb for the rig, so the model is kept without one.");
    }
  }
  return { url, rigged, notes, model: p.model };
}

/** Meshy's rig check, 1 of the rig's 6 credits: charged even when it says no. */
const MESHY_CHECK = 0.02;

async function meshy(key: string, p: Make3dPlan, pictures: Buffer[], deps: Make3dDeps, step: Step): Promise<Made3d> {
  const M = "https://api.meshy.ai/openapi/v2";
  const auth = { authorization: `Bearer ${key}` };
  const json = { ...auth, "content-type": "application/json" };
  step.say(`Sending ${pictures.length === 1 ? "its picture" : `${pictures.length} pictures`} to Meshy`);
  const uris = pictures.map((b) => `data:image/png;base64,${b.toString("base64")}`);
  const common = { ai_model: p.model, should_texture: true, pose_mode: "a-pose" };
  const made = uris.length > 1
    ? await ask(deps, "Meshy", `${M}/multi-image-to-3d`, { method: "POST", headers: json, body: JSON.stringify({ image_urls: uris, ...common }) }, 180_000)
    : await ask(deps, "Meshy", `${M}/image-to-3d`, { method: "POST", headers: json, body: JSON.stringify({ image_url: uris[0], ...common }) }, 180_000);
  const task = find(made, ["result", "id", "task_id"]);
  if (!task) throw new Make3dError("Meshy did not say which task is making the model. Try again.");
  const done = await waitFor(deps, "Meshy", `${M}/tasks/${task}`, auth, step, "make the model");
  step.charge(MODEL3D_SOURCES.meshy.price.model);
  let url = glbUrl(done);
  if (!url) throw new Make3dError("Meshy made the model but gave no .glb for it.");
  const notes: string[] = [];
  let rigged = false;
  if (p.rig) {
    step.say("Checking it can be rigged");
    const check = await ask(deps, "Meshy", `${M}/rigging/check`, { method: "POST", headers: json, body: JSON.stringify({ input_task_id: task }) });
    step.charge(MESHY_CHECK);
    if (findBool(check, "riggable") === false) {
      const why = (Array.isArray(check.reasons) ? (check.reasons as unknown[]).map(String).join("; ") : "").slice(0, 200);
      notes.push(`Meshy says this model cannot be rigged${why ? ` (${why})` : ""}, so it is kept without a rig: it can be placed and turned, not posed.`);
    } else {
      step.say("Rigging it with Mixamo's bones");
      const rig = await ask(deps, "Meshy", `${M}/rigging`, { method: "POST", headers: json, body: JSON.stringify({ input_task_id: task, animation_type: "biped", height_meters: 1.7, skeleton_template: "mixamo" }) });
      const rigTask = find(rig, ["result", "id", "task_id"]);
      if (!rigTask) throw new Make3dError("Meshy did not say which task is rigging the model. Try again.");
      const r = await waitFor(deps, "Meshy", `${M}/tasks/${rigTask}`, auth, step, "rig the model");
      step.charge(MODEL3D_SOURCES.meshy.price.rig - MESHY_CHECK);
      const ru = find(r, ["rigged_character_glb_url"]) ?? glbUrl(r);
      if (ru) { url = ru; rigged = true; } else notes.push("Meshy rigged it but gave no .glb for the rig, so the model is kept without one.");
    }
  }
  return { url, rigged, notes, model: p.model };
}

/** The made file, from the address the provider signed: without the key, and no bigger than Yarn keeps. */
async function download(deps: Make3dDeps, name: string, url: string): Promise<Buffer> {
  if (!/^https:\/\//.test(url)) throw new Make3dError(`${name} gave an address knitted will not fetch.`);
  const f = deps.fetch ?? globalThis.fetch;
  let res: Response;
  try { res = await f(via(url, baseOf(deps)), { signal: AbortSignal.timeout(300_000) }); }
  catch { throw new Make3dError(`${name} did not send the model. Check the internet connection.`); }
  if (!res.ok) throw new Make3dError(`${name} answered ${res.status} for the model's file.`);
  const n = Number(res.headers.get("content-length") ?? 0);
  if (n > MODEL_MAX_BYTES) throw new Make3dError(`${name}'s model is ${(n / 1024 ** 2).toFixed(0)} MB, more than the ${MODEL_MAX_BYTES / 1024 ** 2} MB Yarn keeps.`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MODEL_MAX_BYTES) throw new Make3dError(`${name}'s model is more than the ${MODEL_MAX_BYTES / 1024 ** 2} MB Yarn keeps.`);
  return buf;
}

const CHECK_LETTERS: Record<string, string> = { front: "A", side: "B", back: "C" };

/** Make it, rig it, keep it, check it. The job's work. */
export async function run3d(store: Store, jobId: string, p: Make3dPlan, input: Make3dInput = {}, deps: Make3dDeps = {}): Promise<Make3dResult> {
  const c = p.character;
  const src = MODEL3D_SOURCES[p.provider];
  const step: Step = {
    say: (s) => store.updateJob(jobId, { status: "running", progress: { step: s, say: p.say } }),
    cancelled: () => store.getJob(jobId).status === "cancelled",
    charge: (usd) => {
      spent += usd;
      recordUsage(store, { kind: "make-3d", model: `${p.provider}:${p.model}`, projectId: c.projectId === LIBRARY_ID ? null : c.projectId, chatId: null, input: 0, output: 1, cacheWrite: 0, cacheRead: 0, cost: usd });
    },
  };
  let spent = 0;
  try {
    const key = await keyFor(store, deps)(p.provider);
    if (!key) throw new Make3dError(`${src.name} needs your key first. Add it in Settings, Photos and video.`);
    const from = p.refs.map((r) => getYarn(store, r.yarnId));
    const pictures = await Promise.all(from.map((y) => pictureOf(store, y)));
    const made = p.provider === "tripo" ? await tripo(key, p, pictures, deps, step) : await meshy(key, p, pictures, deps, step);
    const cost = Math.round(spent * 100) / 100;

    step.say("Keeping it in Yarn");
    const bytes = await download(deps, src.name, made.url);
    let facts;
    try { facts = modelFacts(bytes); } catch (e) { throw new Make3dError(`${src.name}'s file is not a model knitted can keep: ${(e as Error).message}`); }
    const notes = [...made.notes];
    if (made.rigged && facts.skeleton !== "mixamo") notes.push(`Its rig does not have Mixamo's bone names${facts.rigged ? "" : " (it has no bones at all)"}, so knitted's poses may not fit it.`);
    const name = input.name?.trim() || `${c.name}, 3D`;
    const tmp = uploadTempPath(store, c.projectId);
    await mkdir(join(tmp, ".."), { recursive: true });
    await writeFile(tmp, bytes);
    const madeBy: MadeBy = { by: "provider", provider: src.name, model: made.model, prompt: `A ${made.rigged ? "rigged " : ""}3D model of ${c.name}, from its pictures.`, at: new Date().toISOString(), costUsd: Math.round(cost * 10000) / 10000, from: from.map((y) => ({ id: y.id, name: y.name })) };
    let y = (await importYarn(store, c.projectId, tmp, `${name}.glb`, { name, folder: `Characters/${c.name}/3D`, tags: ["made", "3d"], actor: input.actor ?? "human", made: madeBy })).yarn;
    if (deps.thumb) await deps.thumb(y.id).catch(() => notes.push("Its picture in Yarn could not be drawn."));

    const result: Make3dResult = {
      characterId: c.id, characterName: c.name, yarn: { id: y.id, name: y.name }, provider: p.provider, rigged: facts.rigged, skeleton: facts.skeleton,
      triangles: facts.triangles, cost, check: null, setAsModel: input.setAsModel !== false, notes,
    };
    if (deps.views && deps.check) {
      step.say("Checking it against its pictures");
      try {
        const drawn = await deps.views(y.id, ["front", "side", "back"]);
        const refs = await Promise.all(MODEL3D_VIEWS.flatMap((v) => getCharacter(store, c.id).refs.filter((r) => r.view === v)).slice(0, 4).map(async (r) => ({ view: r.view, ...(r.note ? { note: r.note } : {}), ...(await onWhite(await readFile(yarnPath(store, getYarn(store, r.yarnId))))) })));
        const tries = await Promise.all(drawn.map(async (d) => ({ letter: CHECK_LETTERS[d.view], ...(await onWhite(d.png)) })));
        const r = await deps.check({ character: c, pose: "the character itself, as a 3D model standing still: A from the front, B from the side, C from the back. Judge its shape, proportions, colours and style; ignore that it stands still in a plain pose", projectId: c.projectId, refs, tries });
        const views = Object.fromEntries(drawn.map((d) => [d.view, r.checks[CHECK_LETTERS[d.view]] ?? null]));
        const all = Object.values(views);
        const onModel = all.some((v) => v?.onModel === false) ? false : all.every((v) => v?.onModel === true) ? true : null;
        const off = drawn.filter((d) => views[d.view]?.onModel === false).map((d) => `from the ${d.view}: ${views[d.view]!.summary}`);
        const summary = onModel === true ? `It matches ${c.name}'s pictures from the front, the side and the back.` : onModel === false ? `It is off-model ${off.join("; ")}`.slice(0, 400) : "The check could not say whether it matches its pictures.";
        result.check = { onModel, summary, by: r.by, cost: r.cost, views };
        y = setMadeCheck(store, y, { onModel, summary, character: c.name });
      } catch (e) { notes.push(`It was not checked against its pictures: ${String((e as Error)?.message ?? e).slice(0, 200)}`); }
    } else notes.push("It was not checked against its pictures: that needs a model that can see, like Claude with your key. Look at it with view_yarn beside them.");
    if (result.setAsModel) updateCharacter(store, c.id, { modelYarnId: y.id }, { by: input.actor ?? "human" });
    store.updateJob(jobId, { status: "done", progress: { step: "done", say: p.say }, result });
    return result;
  } catch (e) {
    const why = e instanceof Make3dError || e instanceof ValidationError ? e.message : `The model could not be made: ${String((e as Error)?.message ?? e).slice(0, 200)}`;
    if (store.getJob(jobId).status !== "cancelled") store.updateJob(jobId, { status: "failed", error: why });
    throw e instanceof Make3dError ? new ValidationError(e.message) : e;
  }
}

/** A picture as a model that can see is sent one: on white, no bigger than 768. */
async function onWhite(data: Buffer): Promise<{ data: Buffer; mime: string }> {
  return { data: await sharp(data).rotate().resize(768, 768, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer(), mime: "image/jpeg" };
}

function setMadeCheck(store: Store, y: Yarn, check: NonNullable<MadeBy["check"]>): Yarn {
  const meta = { ...y.meta, made: { ...y.meta.made!, check } };
  store.write(() => store.db.prepare("update yarn set meta = ? where id = ?").run(JSON.stringify(meta), y.id));
  return getYarn(store, y.id);
}

/**
 * A posed model's picture kept in Yarn, see-through: under Characters/<name>/Poses when it is a
 * character's model, else beside the model. Made on this computer, from the model, for free.
 */
export async function keepModelPicture(store: Store, modelId: string, png: Buffer, o: { pose: string; name?: string; character?: Character | null; actor?: "human" | "model" }): Promise<{ yarn: Yarn; existing: boolean }> {
  const m = getYarn(store, modelId);
  if (m.kind !== "model") throw new ValidationError(`${m.name} is not a 3D model.`);
  const c = o.character ?? null;
  const name = o.name?.trim() || `${c?.name ?? m.name}, ${o.pose}`.slice(0, 90);
  const tmp = uploadTempPath(store, m.projectId);
  await mkdir(join(tmp, ".."), { recursive: true });
  let tight = png;
  try { tight = await sharp(png).trim({ threshold: 0 }).toBuffer(); } catch { /* nothing to trim */ }
  await writeFile(tmp, await sharp(tight).extend({ top: 24, bottom: 24, left: 24, right: 24, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer());
  const made: MadeBy = { by: "knitted", tool: "posed from its 3D model", prompt: o.pose, at: new Date().toISOString(), from: [{ id: m.id, name: m.name }] };
  return importYarn(store, m.projectId, tmp, `${name}.png`, { name, folder: c ? `Characters/${c.name}/Poses` : m.folder ?? undefined, tags: ["pose", "3d"], actor: o.actor ?? "human", made });
}

/** A finished Make a 3D model job and what it made. */
export function make3dJob(store: Store, jobId: string): Make3dResult {
  const job = store.getJob(jobId);
  if (job.kind !== "make3d") throw new ValidationError(`${jobId} is not a 3D model job.`);
  if (job.status !== "done") throw new ValidationError(job.status === "failed" ? `That model was not made: ${job.error ?? "it failed"}.` : "It is still being made. get_job with waitSeconds waits for it.");
  return job.result as Make3dResult;
}

/** Whether a key works, without making anything: a 401 or 403 is a key not taken; anything else, taken. */
export async function test3dKey(store: Store, provider: Model3dProvider, deps: Make3dDeps = {}): Promise<{ ok: true } | { ok: false; why: string }> {
  const src = MODEL3D_SOURCES[provider];
  const key = await keyFor(store, deps)(provider).catch(() => null);
  if (!key) return { ok: false, why: `There is no ${src.name} key yet.` };
  const url = provider === "tripo" ? "https://openapi.tripo3d.ai/v3/tasks/knitted-key-test" : "https://api.meshy.ai/openapi/v2/tasks/knitted-key-test";
  try {
    const res = await (deps.fetch ?? globalThis.fetch)(via(url, baseOf(deps)), { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) });
    await res.body?.cancel().catch(() => {});
    if (res.status === 401 || res.status === 403) return { ok: false, why: `${src.name} did not take the key. Check it, and that its plan allows the API.` };
    return { ok: true };
  } catch { return { ok: false, why: `${src.name} did not answer. Check the internet connection.` }; }
}
