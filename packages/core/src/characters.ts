// Characters kept (characters-pure.ts says what one is), and New pose.
//
// New pose is a job: the character's best pictures for the pose are sent with an ask written from
// its description and rules, and the tries that come back wait here, not in Yarn, until the
// person (or their model) keeps the ones they want. Each try is checked against the pictures by a
// model that can see, when one is to hand (`check`: the studio gives the person's Claude key);
// the check is advice, kept with the try. Tries not kept are cleared after a week.

import sharp, { type OverlayOptions } from "sharp";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { newId } from "./ids.ts";
import { NotFoundError, ValidationError, type Store } from "./store.ts";
import { CHARACTER_LIMITS, TRY_LETTERS, VIEW_WORDS, cleanCharacter, pickRefs, posePrompt, type Character, type CharacterChange, type CharacterRef, type PoseBackground, type PoseCheck } from "./characters-pure.ts";
import { GEN_SOURCES, money, type GenAspect, type GenProvider, type GenQuality } from "./gen-pure.ts";
import { madeBy, makeFiles, planGeneration, type GenDeps, type GenInput, type GenPlan } from "./generate.ts";
import { cutOutPicture } from "./cutout.ts";
import { LIBRARY_ID, type Yarn } from "./types.ts";
import { getYarn, importYarn, uploadTempPath, yarnPath } from "./yarn.ts";

type Row = Record<string, unknown>;
const json = <T,>(v: unknown, d: T): T => { try { return v == null ? d : (JSON.parse(v as string) as T); } catch { return d; } };

const toCharacter = (r: Row): Character => ({
  id: r.id as string, projectId: r.project_id as string, name: r.name as string, description: (r.description as string) ?? "",
  keep: json(r.keep, [] as string[]), style: (r.style as Character["style"]) ?? "flat", refs: json(r.refs, [] as CharacterRef[]),
  modelYarnId: (r.model_yarn_id as string) ?? null, by: r.by === "model" ? "model" : "human",
  createdAt: r.created_at as string, updatedAt: r.updated_at as string,
});

export function listCharacters(store: Store, projectId: string): Character[] {
  store.getProject(projectId);
  return (store.db.prepare("select * from characters where project_id = ? and deleted_at is null order by created_at").all(projectId) as Row[]).map(toCharacter);
}

export function getCharacter(store: Store, id: string): Character {
  const r = store.db.prepare("select * from characters where id = ? and deleted_at is null").get(id) as Row | undefined;
  if (!r) throw new NotFoundError("There is no such character. list_characters gives a project's.");
  return toCharacter(r);
}

/** A project's character by its id or its name. */
export function characterIn(store: Store, projectId: string, idOrName: string): Character {
  const want = String(idOrName ?? "").trim();
  const all = listCharacters(store, projectId);
  const c = all.find((x) => x.id === want) ?? all.find((x) => x.name.toLowerCase() === want.toLowerCase());
  if (c) return c;
  throw new NotFoundError(all.length ? `There is no character "${want}" in this project. It has ${all.map((x) => `${x.name} (${x.id})`).join(", ")}.` : `This project has no characters yet. set_character makes one from its pictures in Yarn.`);
}

/** Each picture is a picture the project can see (its own, or the Library's), still there. */
function checkPictures(store: Store, projectId: string, c: Pick<Character, "refs" | "modelYarnId">) {
  for (const r of c.refs) {
    let y: Yarn;
    try { y = getYarn(store, r.yarnId); } catch { throw new ValidationError(`There is no picture ${r.yarnId} in Yarn. list_yarn gives the project's.`); }
    if (y.deletedAt) throw new ValidationError(`${y.name} is not in Yarn any more.`);
    if (y.projectId !== projectId && y.projectId !== LIBRARY_ID) throw new ValidationError(`${y.name} is in another project's Yarn. Copy it here first.`);
    if (y.kind !== "image") throw new ValidationError(`${y.name} is not a picture, so it cannot be one of the character's pictures.`);
  }
  if (c.modelYarnId) {
    let y: Yarn;
    try { y = getYarn(store, c.modelYarnId); } catch { throw new ValidationError(`There is no file ${c.modelYarnId} in Yarn.`); }
    if (!/model\/gltf/.test(y.mime)) throw new ValidationError(`${y.name} is not a 3D model (.glb).`);
  }
}

const cleaned = (change: CharacterChange, was?: Character) => {
  try { return cleanCharacter(change, was); } catch (e) { throw new ValidationError((e as Error).message); }
};
const nameTaken = (store: Store, projectId: string, name: string, not?: string) =>
  listCharacters(store, projectId).some((x) => x.id !== not && x.name.toLowerCase() === name.toLowerCase());

export function createCharacter(store: Store, projectId: string, change: CharacterChange, o: { by?: "human" | "model" } = {}): Character {
  store.getProject(projectId);
  const c = cleaned(change);
  if (nameTaken(store, projectId, c.name)) throw new ValidationError(`This project already has a character called ${c.name}. Change that one, or give this one another name.`);
  checkPictures(store, projectId, c);
  const id = newId("ch"), t = new Date().toISOString(), by = o.by ?? "human";
  store.write(() => {
    store.db.prepare("insert into characters (id, project_id, name, description, keep, style, refs, model_yarn_id, by, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, projectId, c.name, c.description, JSON.stringify(c.keep), c.style, JSON.stringify(c.refs), c.modelYarnId, by, t, t);
    store.logRow(projectId, by, "character.created", c.name, null);
  });
  return getCharacter(store, id);
}

/** Change a character: what is not given stays. */
export function updateCharacter(store: Store, id: string, change: CharacterChange, o: { by?: "human" | "model" } = {}): Character {
  const was = getCharacter(store, id);
  const c = cleaned(change, was);
  if (nameTaken(store, was.projectId, c.name, id)) throw new ValidationError(`This project already has a character called ${c.name}.`);
  checkPictures(store, was.projectId, c);
  store.write(() => {
    store.db.prepare("update characters set name = ?, description = ?, keep = ?, style = ?, refs = ?, model_yarn_id = ?, updated_at = ? where id = ?")
      .run(c.name, c.description, JSON.stringify(c.keep), c.style, JSON.stringify(c.refs), c.modelYarnId, new Date().toISOString(), id);
    store.logRow(was.projectId, o.by ?? "human", "character.changed", c.name, null);
  });
  return getCharacter(store, id);
}

/** Gone from the Brief; its pictures stay in Yarn. The person's to do. */
export function deleteCharacter(store: Store, id: string): void {
  const c = getCharacter(store, id);
  store.write(() => {
    store.db.prepare("update characters set deleted_at = ? where id = ?").run(new Date().toISOString(), id);
    store.logRow(c.projectId, "human", "character.deleted", c.name, null);
  });
}

// ---- New pose ----

export interface PoseInput {
  /** What it is doing, in words. */
  pose: string;
  background?: PoseBackground;
  /** How many to try, 1 to 4: 4 if left out. */
  count?: number;
  provider?: GenProvider;
  model?: string;
  quality?: GenQuality;
  aspect?: GenAspect;
  /** Which of its pictures to send, by Yarn id, instead of those picked for the pose. */
  refs?: string[];
  /** A picture whose pose to follow, by Yarn id: its 3D model posed (pose_model), or a sketch. */
  follow?: string;
  actor?: "human" | "model";
}

export interface PoseTry {
  letter: string;
  /** Its file, in the job's folder of tries. */
  file: string;
  check: PoseCheck | null;
  keptAs?: { id: string; name: string };
}

export interface PoseResult {
  characterId: string;
  characterName: string;
  pose: string;
  prompt: string;
  refs: (CharacterRef & { name: string })[];
  /** The picture whose pose it followed. */
  follow?: { yarnId: string; name: string };
  provider: GenProvider;
  model: string;
  cost: number;
  tries: PoseTry[];
  /** The model that checked the tries, or null when none could. */
  checkedBy: string | null;
  checkCost: number;
  /** Anything the person should know: why it was not checked, or a try not cut out. */
  notes: string[];
}

/** The person's model that can see, given by the studio: the tries checked against the pictures. */
export type PoseChecker = (o: {
  character: Character; pose: string; projectId: string;
  refs: { view: CharacterRef["view"]; note?: string; data: Buffer; mime: string }[];
  tries: { letter: string; data: Buffer; mime: string }[];
}) => Promise<{ checks: Record<string, PoseCheck>; by: string; cost: number }>;

export interface PoseDeps extends GenDeps { check?: PoseChecker | null }

export interface PosePlan {
  character: Character;
  plan: GenPlan;
  prompt: string;
  refs: CharacterRef[];
  follow?: { yarnId: string; name: string };
  /** OpenAI makes a see-through background itself; another provider is asked for plain white, cut out here. */
  transparent: boolean;
  cutAfter: boolean;
  say: string;
}

export const posesDir = (store: Store) => join(store.paths.cacheDir, "poses");
export const poseTryPath = (store: Store, jobId: string, file: string) => join(posesDir(store), jobId.replace(/[^\w-]/g, ""), file.replace(/[^\w.-]/g, ""));

/** What a new pose will be: the pictures sent, the ask, the provider and its price. Throws in words. */
export async function planPose(store: Store, characterId: string, input: PoseInput, deps: GenDeps = {}): Promise<PosePlan> {
  const character = getCharacter(store, characterId);
  const pose = String(input.pose ?? "").replace(/\s+/g, " ").trim();
  if (!pose) throw new ValidationError(`Say what ${character.name} is doing: "waving hello, facing us".`);
  if (pose.length > 500) throw new ValidationError("Say the pose in under 500 characters.");
  let refs: CharacterRef[];
  if (input.refs?.length) {
    refs = input.refs.map((id) => {
      const r = character.refs.find((x) => x.yarnId === id);
      if (!r) throw new ValidationError(`${id} is not one of ${character.name}'s pictures. get_character lists them.`);
      return r;
    }).slice(0, 4);
  } else refs = pickRefs(character.refs, pose, 4);
  if (!refs.length) throw new ValidationError(`${character.name} has no pictures yet. Add at least its front view (set_character refs), so a new pose looks like it.`);
  const count = Math.max(1, Math.min(4, Math.floor(input.count ?? 4)));
  const bg: PoseBackground = input.background ?? { kind: "clear" };
  if (bg.kind === "color" && !/^#[0-9a-f]{6}$/i.test(bg.color)) throw new ValidationError("A background colour is #rrggbb, like #fff3e6.");
  if (bg.kind === "scene" && !bg.scene?.trim()) throw new ValidationError("Say what the scene is: \"a sunny cafe counter\".");
  let follow: Yarn | undefined;
  if (input.follow) {
    try { follow = getYarn(store, input.follow); } catch { throw new ValidationError(`There is no picture ${input.follow} in Yarn to follow.`); }
    if (follow.kind !== "image" || follow.deletedAt) throw new ValidationError(`${follow.name} is not a picture, so its pose cannot be followed.`);
  }
  const base: GenInput = { kind: "image", prompt: pose, from: [...refs.map((r) => r.yarnId), ...(follow ? [follow.id] : [])], count, aspect: input.aspect ?? "1:1", quality: input.quality, provider: input.provider, model: input.model, actor: input.actor };
  let plan = await planGeneration(store, base, deps);
  const transparent = bg.kind === "clear" && plan.provider === "openai";
  if (transparent) plan = await planGeneration(store, { ...base, provider: plan.provider, model: plan.model, transparent: true }, deps);
  const cutAfter = bg.kind === "clear" && !transparent;
  const prompt = posePrompt(character, { pose, background: cutAfter ? { kind: "color", color: "#ffffff" } : bg, refs, follow: !!follow });
  const say = `${count} ${count === 1 ? "try" : "tries"} of ${character.name} ${pose}, with ${GEN_SOURCES[plan.provider].name}, for about ${money(plan.cost)}`;
  return { character, plan, prompt, refs, ...(follow ? { follow: { yarnId: follow.id, name: follow.name } } : {}), transparent, cutAfter, say };
}

/** Plan it, then make the tries as a job. Returns at once, with the job and the plan. */
export async function startPose(store: Store, characterId: string, input: PoseInput, deps: PoseDeps = {}) {
  const p = await planPose(store, characterId, input, deps);
  const job = store.createJob("pose", p.character.projectId, { characterId, pose: input.pose, count: p.plan.count, say: p.say });
  runPose(store, job.id, p, input, deps).catch(() => { /* kept on the job */ });
  return { job, ...p };
}

/** A picture as a model that can see is sent one: no bigger than 768 on its long side. */
async function forLooking(data: Buffer | string): Promise<{ data: Buffer; mime: string }> {
  const img = sharp(data).rotate().resize(768, 768, { fit: "inside", withoutEnlargement: true });
  const { hasAlpha } = await img.metadata();
  // On white, so a see-through background reads as a plain one rather than black.
  return hasAlpha ? { data: await img.flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer(), mime: "image/jpeg" } : { data: await img.jpeg({ quality: 88 }).toBuffer(), mime: "image/jpeg" };
}

/** Make the tries, keep them aside, check them. The job's work. */
export async function runPose(store: Store, jobId: string, p: PosePlan, input: PoseInput, deps: PoseDeps = {}): Promise<PoseResult> {
  const progress = (x: unknown) => store.updateJob(jobId, { status: "running", progress: x });
  const c = p.character;
  try {
    progress({ step: "making", say: p.say });
    const made = await makeFiles(store, c.projectId, p.plan, { kind: "image", prompt: p.prompt, from: [...p.refs.map((r) => r.yarnId), ...(p.follow ? [p.follow.yarnId] : [])], count: p.plan.count, aspect: p.plan.aspect, quality: p.plan.quality, provider: p.plan.provider, model: p.plan.model, transparent: p.transparent }, deps);
    const dir = join(posesDir(store), jobId);
    await mkdir(dir, { recursive: true });
    const notes: string[] = [];
    const tries: PoseTry[] = [];
    for (const [i, f] of made.files.slice(0, TRY_LETTERS.length).entries()) {
      const letter = TRY_LETTERS[i];
      let data = f.data, ext = f.mime === "image/jpeg" ? ".jpg" : f.mime === "image/webp" ? ".webp" : ".png";
      if (p.cutAfter) {
        try { data = (await cutOutPicture(f.data, { edges: true })).png; ext = ".png"; }
        catch { notes.push(`${letter} came back without a plain background, so it is not cut out: Cut out it later, or keep it as it is.`); }
      }
      await writeFile(join(dir, `${letter}${ext}`), data);
      tries.push({ letter, file: `${letter}${ext}`, check: null });
    }
    const refs = p.refs.map((r) => ({ ...r, name: getYarn(store, r.yarnId).name }));
    const result: PoseResult = {
      characterId: c.id, characterName: c.name, pose: String(input.pose).trim(), prompt: p.prompt, refs, ...(p.follow ? { follow: p.follow } : {}),
      provider: p.plan.provider, model: p.plan.model, cost: made.cost, tries, checkedBy: null, checkCost: 0, notes,
    };
    if (deps.check) {
      progress({ step: "checking", say: p.say });
      try {
        const lookRefs = await Promise.all(p.refs.map(async (r) => ({ view: r.view, ...(r.note ? { note: r.note } : {}), ...(await forLooking(await readFile(yarnPath(store, getYarn(store, r.yarnId))))) })));
        const lookTries = await Promise.all(tries.map(async (t) => ({ letter: t.letter, ...(await forLooking(join(dir, t.file))) })));
        const r = await deps.check({ character: c, pose: result.pose, projectId: c.projectId, refs: lookRefs, tries: lookTries });
        for (const t of tries) t.check = r.checks[t.letter] ?? null;
        result.checkedBy = r.by;
        result.checkCost = r.cost;
      } catch (e) { notes.push(`The tries were not checked: ${String((e as Error)?.message ?? e).slice(0, 200)}`); }
    } else notes.push("The tries were not checked: that needs a model that can see, like Claude with your key. Look at each beside the pictures.");
    store.updateJob(jobId, { status: "done", progress: { step: "done", say: p.say }, result });
    return result;
  } catch (e) {
    const why = e instanceof ValidationError ? e.message : `The tries could not be made: ${String((e as Error)?.message ?? e).slice(0, 200)}`;
    store.updateJob(jobId, { status: "failed", error: why });
    throw e;
  }
}

/** A finished New pose job and what it made. */
export function poseJob(store: Store, jobId: string): PoseResult {
  const job = store.getJob(jobId);
  if (job.kind !== "pose") throw new ValidationError(`${jobId} is not a New pose job.`);
  if (job.status !== "done") throw new ValidationError(job.status === "failed" ? `That New pose did not finish: ${job.error ?? "it failed"}.` : "Those tries are still being made. get_job with waitSeconds waits for them.");
  return job.result as PoseResult;
}

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
const VERDICT = (c: PoseCheck | null) => c?.onModel === true ? { words: "On-model", color: "#2f7d4f" } : c?.onModel === false ? { words: "Off-model", color: "#b3412e" } : { words: c ? "Could not say" : "Not checked", color: "#76716b" };

/**
 * A New pose job as one picture, to look at: the pictures it was sent with, small, along the top,
 * and the tries under them, each with its letter and what the check said.
 */
export async function poseSheet(store: Store, jobId: string): Promise<{ data: Buffer; mime: string }> {
  const r = poseJob(store, jobId);
  const gap = 20, label = 26, refCell = 140, tryCell = 360;
  const refs = await Promise.all(r.refs.map(async (x) => {
    try { return await sharp(yarnPath(store, getYarn(store, x.yarnId))).rotate().resize(refCell, refCell, { fit: "inside" }).png().toBuffer(); } catch { return null; }
  }));
  const tries = await Promise.all(r.tries.map(async (t) => {
    try { return await sharp(poseTryPath(store, jobId, t.file)).resize(tryCell, tryCell, { fit: "inside" }).png().toBuffer(); } catch { return null; }
  }));
  const cols = Math.max(1, Math.min(4, tries.length));
  const W = Math.max(cols * (tryCell + gap) + gap, r.refs.length * (refCell + gap) + gap);
  const refTop = gap + 22, tryTop = refTop + refCell + label + gap + 22;
  const H = tryTop + Math.ceil(tries.length / cols) * (tryCell + label + gap) + gap;
  const text = (s: string, x: number, y: number, o: { size?: number; color?: string; weight?: number; width: number; anchor?: string }) => ({
    input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${o.width}" height="${(o.size ?? 13) + 10}"><text x="${o.anchor === "middle" ? o.width / 2 : 0}" y="${(o.size ?? 13) + 2}" font-family="Helvetica, Arial" font-size="${o.size ?? 13}" font-weight="${o.weight ?? 400}" fill="${o.color ?? "#55524e"}" text-anchor="${o.anchor ?? "start"}">${esc(s)}</text></svg>`),
    left: x, top: y,
  });
  const layers: OverlayOptions[] = [];
  layers.push(text(`${r.characterName}: the pictures it was sent with`, gap, gap, { width: W - 2 * gap, weight: 600 }));
  for (const [i, buf] of refs.entries()) {
    const x = gap + i * (refCell + gap);
    if (buf) { const m = await sharp(buf).metadata(); layers.push({ input: buf, left: x + Math.round((refCell - m.width!) / 2), top: refTop + Math.round((refCell - m.height!) / 2) }); }
    layers.push(text(VIEW_WORDS[r.refs[i].view], x, refTop + refCell + 4, { width: refCell, anchor: "middle", size: 12 }));
  }
  layers.push(text(`The tries: ${r.pose}`.slice(0, 90), gap, tryTop - 22, { width: W - 2 * gap, weight: 600 }));
  for (const [i, buf] of tries.entries()) {
    const x = gap + (i % cols) * (tryCell + gap), y = tryTop + Math.floor(i / cols) * (tryCell + label + gap);
    layers.push({ input: { create: { width: tryCell, height: tryCell, channels: 4, background: "#f4f1ec" } }, left: x, top: y });
    if (buf) { const m = await sharp(buf).metadata(); layers.push({ input: buf, left: x + Math.round((tryCell - m.width!) / 2), top: y + Math.round((tryCell - m.height!) / 2) }); }
    const t = r.tries[i], v = VERDICT(t.check);
    layers.push(text(`${t.letter}  ${v.words}${t.keptAs ? ", kept" : ""}`, x, y + tryCell + 4, { width: tryCell, color: v.color, weight: 600, size: 14 }));
  }
  const data = await sharp({ create: { width: W, height: H, channels: 4, background: "#ffffff" } }).composite(layers).png().toBuffer();
  return { data, mime: "image/png" };
}

const shortPose = (pose: string) => pose.replace(/\s+/g, " ").split(/[,.;]/)[0].trim().slice(0, 40);

/**
 * Keep tries in Yarn, under Characters/<name>/Poses, made from the pictures they were sent with,
 * with what the check said. asRefs: they join the character's pictures too, as poses.
 */
export async function keepPoses(store: Store, jobId: string, letters: string[], o: { asRefs?: boolean; actor?: "human" | "model" } = {}): Promise<{ kept: Yarn[]; character: Character; notes: string[] }> {
  const result = poseJob(store, jobId);
  let character = getCharacter(store, result.characterId);
  const want = [...new Set(letters.map((l) => String(l).trim().toUpperCase()))];
  if (!want.length) throw new ValidationError("Say which tries to keep, by letter: [\"A\", \"C\"].");
  for (const l of want) if (!result.tries.some((t) => t.letter === l)) throw new ValidationError(`There is no try ${l}. This job made ${result.tries.map((t) => t.letter).join(", ")}.`);
  const folder = `Characters/${character.name}/Poses`;
  const from = [...result.refs.map((r) => ({ id: r.yarnId, name: r.name })), ...(result.follow ? [{ id: result.follow.yarnId, name: result.follow.name }] : [])];
  const costEach = result.tries.length ? result.cost / result.tries.length : 0;
  const kept: Yarn[] = [];
  const notes: string[] = [];
  for (const l of want) {
    const t = result.tries.find((x) => x.letter === l)!;
    if (t.keptAs) { notes.push(`${l} was kept already, as ${t.keptAs.name}.`); kept.push(getYarn(store, t.keptAs.id)); continue; }
    const file = poseTryPath(store, jobId, t.file);
    try { await stat(file); } catch { throw new ValidationError(`Try ${l} is not here any more: tries are kept a week. Make the pose again.`); }
    const tmp = uploadTempPath(store, character.projectId);
    await mkdir(join(tmp, ".."), { recursive: true });
    await writeFile(tmp, await readFile(file));
    const name = `${character.name}, ${shortPose(result.pose)}${want.length > 1 ? ` ${l}` : ""}`;
    const made = { ...madeBy({ provider: result.provider, model: result.model }, result.prompt, from, costEach), ...(t.check ? { check: { onModel: t.check.onModel, summary: t.check.summary, character: character.name } } : {}) };
    const r = await importYarn(store, character.projectId, tmp, `${name}${t.file.slice(t.file.lastIndexOf("."))}`, { name, folder, tags: ["made", "pose"], actor: o.actor ?? "human", made });
    t.keptAs = { id: r.yarn.id, name: r.yarn.name };
    kept.push(r.yarn);
  }
  const job = store.getJob(jobId);
  store.updateJob(jobId, { result: { ...(job.result as PoseResult), tries: result.tries } });
  if (o.asRefs) {
    const add = kept.filter((y) => !character.refs.some((r) => r.yarnId === y.id));
    const room = CHARACTER_LIMITS.refs - character.refs.length;
    if (add.length > room) notes.push(`${character.name} keeps up to ${CHARACTER_LIMITS.refs} pictures, so ${add.length - Math.max(0, room)} ${add.length - Math.max(0, room) === 1 ? "was" : "were"} not added to them.`);
    if (room > 0 && add.length) character = updateCharacter(store, character.id, { refs: [...character.refs, ...add.slice(0, room).map((y) => ({ yarnId: y.id, view: "pose" as const, note: shortPose(result.pose) }))] }, { by: o.actor ?? "human" });
  }
  return { kept, character, notes };
}

/** Tries not kept, cleared once they are a week old. At the studio's start. */
export async function emptyOldPoses(store: Store, days = 7, now = Date.now()): Promise<number> {
  let n = 0;
  let dirs: string[] = [];
  try { dirs = await readdir(posesDir(store)); } catch { return 0; }
  for (const d of dirs) {
    const full = join(posesDir(store), d);
    try { if (now - (await stat(full)).mtimeMs > days * 86_400_000) { await rm(full, { recursive: true, force: true }); n++; } } catch { /* gone already */ }
  }
  return n;
}
