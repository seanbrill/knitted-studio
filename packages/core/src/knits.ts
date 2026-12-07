// Knits: what a Knit produced. Output files live under the project's knits
// directory; this table is how the gallery, the job runner and MCP find them.

import { existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { newId } from "./ids.ts";
import { posterMs } from "./motion.ts";
import { hasTool, run } from "./proc.ts";
import { NotFoundError, type Store } from "./store.ts";
import { folderNamed } from "./folders.ts";
import { SIZES, sizeNamed } from "./types.ts";
import { readUnit, settleHead, versionsOf, type KnitVersion } from "./knit-versions.ts";

export interface KnitIssue { level: "error" | "warning"; code: string; message: string; stitchId?: string; slot?: string; }
/** What goes with a knit when it is posted. `audioId` is a track in the project's Yarn. */
export interface KnitPost {
  caption?: string; hashtags?: string[]; audioId?: string | null; audioWhy?: string;
  /** Who wrote it last, and what the person asked for when the model wrote it. */
  by?: "model" | "human"; ask?: string; at?: string;
  /** The captions it had before, newest first, to go back to. */
  earlier?: { caption: string; hashtags?: string[]; by?: "model" | "human"; ask?: string; at?: string }[];
}
/** One file of a version: the same picture as another type or at another scale. */
export interface KnitFormat { id: string; kind: "image" | "video"; format: string; scale: number; width: number; height: number; bytes: number; fps?: number }
export interface KnitRecord {
  id: string; projectId: string; patternId: string | null; patternName: string; jobId: string | null; batchId: string | null;
  label: string; file: string; kind: "image" | "video"; format: string; width: number; height: number; bytes: number;
  durationMs: number | null; hash: string; report: { issues?: KnitIssue[]; lufs?: number; truePeak?: number; frames?: number; fps?: number; checks?: string[] };
  /** The folder in Knits it is filed in. "" is the top, where each knit lands. Filing it never moves the file on disk. */
  folder: string;
  /** Words to find it by, as Yarn has them. */
  tags: string[];
  post: KnitPost;
  /** When the person first opened or downloaded it. Null: nobody has looked at it yet. */
  seenAt: string | null;
  /** Marked as one the person likes, to find again with the Favourites filter. */
  favorite: boolean;
  createdAt: string;
  /** Which knit it is a file of, and which version: see knit-versions.ts. Null on a file not yet sorted. */
  unit: string | null; look: string | null;
  /** 1, or 2 for a file knitted at twice the size. */
  scale: number;
  /** When the person picked this file, or knitted it again. */
  chosenAt: string | null;
  /** The file Knits shows for its knit. */
  head: boolean;
  /** When it was moved to the Trash. Null: it is not in the Trash. Only the Trash lists it. */
  trashedAt: string | null;
  /** What the move that trashed it took: the whole knit, versions of it, or formats of a version. */
  trashedAs: "knit" | "version" | "format" | null;
  /** Review: "waiting" until the person approves or trashes it, then "approved". Null: it was never sent to Review. */
  review: "waiting" | "approved" | null;
  reviewedAt: string | null;
  /** Approved to keep where it is, or to post at the next free time. */
  approvedTo: "keep" | "post" | null;
  /** Why an automation kept it in Review instead of posting it: no words, a claim it can't back. */
  reviewNote: string | null;
  /** The automation, and its run, that made it (phase 8). */
  automationId: string | null; runId: string | null;
  /** Set by a listing: its pattern was saved after it was made, so it may be out of date. */
  patternChangedSince?: boolean;
  /** Set by a listing of knits: how many versions it has, which one this is, and this version's files, this one first. */
  versions?: number; versionNo?: number; formats?: KnitFormat[];
}
type Row = Record<string, unknown>;

const toKnit = (r: Row): KnitRecord => ({
  id: r.id as string, projectId: r.project_id as string, patternId: (r.pattern_id as string) ?? null, patternName: r.pattern_name as string,
  jobId: (r.job_id as string) ?? null, batchId: (r.batch_id as string) ?? null, label: r.label as string, file: r.file as string,
  kind: r.kind as "image" | "video", format: r.format as string, width: Number(r.width), height: Number(r.height), bytes: Number(r.bytes),
  durationMs: r.duration_ms == null ? null : Number(r.duration_ms), hash: r.hash as string, report: JSON.parse(r.report as string), folder: (r.folder as string) ?? "", tags: JSON.parse((r.tags as string) ?? "[]"), post: JSON.parse((r.post as string) ?? "{}"), seenAt: (r.seen_at as string) ?? null, favorite: r.favorite_at != null, createdAt: r.created_at as string,
  unit: (r.unit as string) ?? null, look: (r.look as string) ?? null, scale: Number(r.scale ?? 1) || 1, chosenAt: (r.chosen_at as string) ?? null, head: r.head == null ? true : Number(r.head) === 1,
  trashedAt: (r.trashed_at as string) ?? null, trashedAs: (r.trashed_as as KnitRecord["trashedAs"]) ?? null, review: (r.review as KnitRecord["review"]) ?? null, reviewedAt: (r.reviewed_at as string) ?? null,
  approvedTo: (r.approved_to as KnitRecord["approvedTo"]) ?? null, reviewNote: (r.review_note as string) ?? null, automationId: (r.automation_id as string) ?? null, runId: (r.run_id as string) ?? null,
});
/** A video's frame rate is part of which file it is: 60 fps is another format of the same version. */
const formatOf = (k: KnitRecord): KnitFormat => ({ id: k.id, kind: k.kind, format: k.format, scale: k.scale, width: k.width, height: k.height, bytes: k.bytes, ...(k.kind === "video" && k.report?.fps && k.report.fps !== 30 ? { fps: k.report.fps } : {}) });

export const knitPath = (store: Store, k: Pick<KnitRecord, "projectId" | "file">) => join(store.paths.outDir(k.projectId), k.file);

// ── posters ─────────────────────────────────────────────────────────────────────────────
// A video knit's poster: the picture its card and its player show before it plays, the moment
// its pattern shows whole (posterMs). The knit draws it with the video, from the same page
// (engine/runner.mjs). They are kept out of sight beside the knits, as Yarn keeps its thumbnails.

const POSTERS = ".posters";
/** A poster is at most this many pixels on its long side: a card is small, and the player not much bigger. */
const POSTER_PX = 1080;
export const knitPosterPath = (store: Store, k: Pick<KnitRecord, "projectId" | "id">) => join(store.paths.outDir(k.projectId), POSTERS, `${k.id}.jpg`);
/** The picture of the file a knit job is drawing now, for the queue: its poster, before the knit is. */
export const jobPreviewPath = (store: Store, projectId: string, jobId: string) => join(store.paths.outDir(projectId), POSTERS, `job-${jobId}.jpg`);

/** Save a picture, from a screenshot or a frame, as a poster at `target`. Written whole, then put in place. */
export async function savePoster(picture: Buffer, target: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  const part = `${target}.${process.pid}-${Date.now()}.part`;
  try {
    await sharp(picture).resize(POSTER_PX, POSTER_PX, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82, mozjpeg: true }).toFile(part);
    await rename(part, target);
  } finally { await rm(part, { force: true }); }
}

/**
 * A video knit's poster, made from the video when it has none: a knit made before posters were
 * drawn with it. At the moment its pattern, as it is now, shows whole. The path, or null when it
 * cannot be made (no ffmpeg, a file gone): the card then shows the video's first frame.
 */
export async function ensureKnitPoster(store: Store, k: KnitRecord): Promise<string | null> {
  if (k.kind !== "video") return null;
  const target = knitPosterPath(store, k);
  if (existsSync(target)) return target;
  if (!existsSync(knitPath(store, k)) || !(await hasTool("ffmpeg"))) return null;
  let motion;
  try { motion = k.patternId ? store.getPattern(k.patternId).motion : undefined; } catch { motion = undefined; }
  const at = posterMs({ motion, durationMs: k.durationMs ?? 0 }, k.report.fps ?? 30);
  try {
    const { out } = await run("ffmpeg", ["-v", "error", "-ss", (at / 1000).toFixed(3), "-i", knitPath(store, k), "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"], { binary: true, timeoutMs: 60_000 });
    await savePoster(out, target);
    return target;
  } catch { return null; }
}

// Now, but after every knit this process made or picked: files of one knit made in the same
// millisecond would otherwise sort either way, and the current version with them.
let lastAt = 0;
const madeAt = () => { lastAt = Math.max(Date.now(), lastAt + 1); return new Date(lastAt).toISOString(); };

type NewKnit = Omit<KnitRecord, "id" | "createdAt" | "folder" | "tags" | "post" | "seenAt" | "favorite" | "unit" | "look" | "scale" | "chosenAt" | "head" | "trashedAt" | "trashedAs" | "review" | "reviewedAt" | "approvedTo" | "reviewNote" | "automationId" | "runId"> & { unit?: string | null; look?: string | null; scale?: number };
/**
 * A file a knit made. A new version, or a new format, of a knit there is already is filed with
 * it: in its folder, with its tags, its caption and its star, and shown in its place when it is
 * the newest version.
 */
export function insertKnit(store: Store, k: NewKnit): KnitRecord {
  const id = newId("kn"), t = madeAt();
  const unit = k.unit ?? null;
  store.write(() => {
    const was = unit ? store.db.prepare("select folder, tags, post, favorite_at from knits where project_id = ? and unit = ? order by head desc, created_at desc limit 1").get(k.projectId, unit) as Row | undefined : undefined;
    store.db.prepare("insert into knits (id, project_id, pattern_id, pattern_name, job_id, batch_id, label, file, kind, format, width, height, bytes, duration_ms, hash, report, created_at, unit, look, scale, folder, tags, post, favorite_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, k.projectId, k.patternId, k.patternName, k.jobId, k.batchId, k.label, k.file, k.kind, k.format, k.width, k.height, k.bytes, k.durationMs, k.hash, JSON.stringify(k.report), t,
        unit, k.look ?? null, k.scale ?? 1, (was?.folder as string) ?? "", (was?.tags as string) ?? "[]", (was?.post as string) ?? "{}", (was?.favorite_at as string) ?? null);
    settleHead(store, k.projectId, unit);
    store.db.prepare("update projects set updated_at = ? where id = ?").run(t, k.projectId);
  });
  return getKnit(store, id);
}
/** The ids of every file of the knit `id` is one of: its versions and formats. */
function sameKnit(store: Store, id: string): string[] {
  const k = getKnit(store, id);
  if (!k.unit) return [id];
  return (store.db.prepare("select id from knits where project_id = ? and unit = ?").all(k.projectId, k.unit) as Row[]).map((r) => r.id as string);
}
export function getKnit(store: Store, id: string): KnitRecord {
  const r = store.db.prepare("select * from knits where id = ?").get(id) as Row | undefined;
  if (!r) throw new NotFoundError("That knit is not here any more.");
  return toKnit(r);
}
/** `folder`: only what is in that folder, or in the folders inside it. `favorite`: only the person's favourites. */
type KnitFilter = {
  patternId?: string; batchId?: string; folder?: string; favorite?: boolean;
  /** Pictures or videos. */
  kind?: "image" | "video";
  /** A named size, as SIZES has them, at any scale; or "Other" for every other shape. */
  size?: string;
  /** Every file, each version and format of each knit; not only the one shown for each. */
  every?: boolean;
  /** The files in the Trash, instead of the knits that are not. */
  trash?: boolean;
  /** Only knits waiting in Review, or approved there. */
  review?: "waiting" | "approved";
};
// The same test as sizeNamed: within a hundredth of the shape.
const shapeSql = "abs(width * ? - height * ?) <= 0.01 * height * ?";
function knitWhere(store: Store, projectId: string, f: KnitFilter) {
  const where = ["project_id = ?"]; const args: (string | number)[] = [projectId];
  // What is in the Trash is listed only as the Trash.
  where.push(f.trash ? "trashed_at is not null" : "trashed_at is null");
  // A batch's own files are what it made, whichever versions they are now.
  if (!f.every && !f.batchId && !f.trash) where.push("head = 1");
  if (f.review) { where.push("review = ?"); args.push(f.review); }
  if (f.patternId) { where.push("pattern_id = ?"); args.push(f.patternId); }
  if (f.batchId) { where.push("batch_id = ?"); args.push(f.batchId); }
  if (f.favorite) where.push("favorite_at is not null");
  if (f.kind) { where.push("kind = ?"); args.push(f.kind); }
  if (f.size === "Other") { where.push(`not (${SIZES.map(() => shapeSql).join(" or ")})`); for (const s of SIZES) args.push(s.h, s.w, s.w); }
  else if (f.size) {
    const s = SIZES.find((x) => x.name.toLowerCase() === f.size!.toLowerCase());
    if (!s) throw new Error(`No size is called ${f.size}. Use one of: ${[...SIZES.map((x) => x.name), "Other"].join(", ")}.`);
    where.push(shapeSql); args.push(s.h, s.w, s.w);
  }
  const folder = folderNamed(store, projectId, "knits", f.folder);
  // substr and length both count characters, as the folder's own names do.
  if (folder) { where.push("(folder = ? or substr(folder, 1, length(?)) = ?)"); args.push(folder, `${folder}/`, `${folder}/`); }
  return { sql: where.join(" and "), args };
}
export function listKnits(store: Store, projectId: string, f: KnitFilter & { limit?: number; offset?: number } = {}): KnitRecord[] {
  const w = knitWhere(store, projectId, f);
  return (store.db.prepare(`select * from knits where ${w.sql} order by created_at desc, rowid desc limit ? offset ?`).all(...w.args, f.limit ?? 500, f.offset ?? 0) as Row[]).map(toKnit);
}
export function countKnits(store: Store, projectId: string, f: KnitFilter = {}): number {
  const w = knitWhere(store, projectId, f);
  return Number((store.db.prepare(`select count(*) as n from knits where ${w.sql}`).get(...w.args) as Row).n);
}
/**
 * The knits whose pattern has been saved since they were made: what they show may be out of
 * date. A fixed pattern whose old knit stayed in the folder, unmarked, went out wrong.
 */
export function changedSince(store: Store, knits: Pick<KnitRecord, "id" | "patternId" | "createdAt">[]): Set<string> {
  const ids = [...new Set(knits.map((k) => k.patternId).filter(Boolean))] as string[];
  if (!ids.length) return new Set();
  const saved = new Map((store.db.prepare(`select id, updated_at from patterns where id in (${ids.map(() => "?").join(",")})`).all(...ids) as Row[]).map((r) => [r.id as string, r.updated_at as string]));
  return new Set(knits.filter((k) => k.patternId && (saved.get(k.patternId) ?? "") > k.createdAt).map((k) => k.id));
}
/** A previous knit with exactly these inputs, if its file is still there. With `unit`, only a file of that knit. */
export function findKnitByHash(store: Store, projectId: string, hash: string, unit?: string): KnitRecord | null {
  const r = (unit
    ? store.db.prepare("select * from knits where project_id = ? and hash = ? and (unit = ? or unit is null) order by created_at desc limit 1").get(projectId, hash, unit)
    : store.db.prepare("select * from knits where project_id = ? and hash = ? order by created_at desc limit 1").get(projectId, hash)) as Row | undefined;
  return r ? toKnit(r) : null;
}
/** Each knit's versions and its shown version's files, for a listing of shown files. */
export function withVersions(store: Store, knits: KnitRecord[]): KnitRecord[] {
  const units = [...new Set(knits.map((k) => k.unit).filter(Boolean))] as string[];
  if (!units.length) return knits.map((k) => ({ ...k, versions: 1, versionNo: 1, formats: [formatOf(k)] }));
  const rows = (store.db.prepare(`select * from knits where project_id = ? and unit in (${units.map(() => "?").join(",")}) and trashed_at is null`).all(knits[0]!.projectId, ...units) as Row[]).map(toKnit);
  const byUnit = new Map<string, KnitRecord[]>();
  for (const r of rows) { const l = byUnit.get(r.unit!); if (l) l.push(r); else byUnit.set(r.unit!, [r]); }
  return knits.map((k) => {
    const all = k.unit ? byUnit.get(k.unit) : undefined;
    if (!all?.length) return { ...k, versions: 1, versionNo: 1, formats: [formatOf(k)] };
    const { versions } = versionsOf(all);
    const mine = versions.find((v) => v.files.some((f) => f.id === k.id))!;
    return { ...k, versions: versions.length, versionNo: mine.no, formats: [k, ...mine.files.filter((f) => f.id !== k.id)].map(formatOf) };
  });
}
/** A knit's versions, oldest first, which one is current, and what size and row it is. */
export function knitVersions(store: Store, id: string): { size: { name: string; w: number; h: number }; row: number | null; current: number; versions: (Omit<KnitVersion<KnitRecord>, "rank">)[] } {
  const k = getKnit(store, id);
  const live = k.unit ? (store.db.prepare("select * from knits where project_id = ? and unit = ? and trashed_at is null").all(k.projectId, k.unit) as Row[]).map(toKnit) : [k];
  const { versions, current } = versionsOf(live.length ? live : [k]);
  const u = readUnit(k.unit);
  return {
    size: { name: u?.sizeName && !u.sizeName.startsWith("?") ? u.sizeName : (sizeNamed(k.width, k.height) ?? "Custom"), w: Math.round(k.width / k.scale), h: Math.round(k.height / k.scale) },
    row: u?.row ?? null, current: current.no,
    versions: versions.map(({ rank: _, ...v }) => v),
  };
}
/**
 * Show this file for its knit: its version becomes the current one, and it the file shown and
 * posted. Also what knitting it again does.
 */
export function chooseKnit(store: Store, id: string): KnitRecord {
  const k = getKnit(store, id);
  store.write(() => {
    // Knitted again, a file in the Trash comes back out of it.
    store.db.prepare("update knits set chosen_at = ?, trashed_at = null, trashed_as = null, head = case when unit is null then 1 else head end where id = ?").run(madeAt(), id);
    settleHead(store, k.projectId, k.unit);
  });
  return getKnit(store, id);
}
/** A knit's tags, each once, in the order given, without blanks. They are the knit's, so every version and format has them. */
export function setKnitTags(store: Store, id: string, tags: string[]): KnitRecord {
  const ids = sameKnit(store, id);
  const clean = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
  store.write(() => { const set = store.db.prepare("update knits set tags = ? where id = ?"); for (const x of ids) set.run(JSON.stringify(clean), x); });
  return getKnit(store, id);
}
/** Hashtags as a post wants them: each once, with its #, no spaces or punctuation inside. */
export function cleanHashtags(tags: string[]): string[] {
  const out: string[] = [];
  for (const t of tags) {
    const w = t.trim().replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
    if (w && !out.some((x) => x.toLowerCase() === `#${w}`.toLowerCase())) out.push(`#${w}`);
  }
  return out.slice(0, 30);
}
/**
 * Change what goes with a knit when it is posted. What is not given stays as it was. A caption
 * written over is kept in `earlier`, the last ten, to go back to. It is the knit's, so every
 * version and format has it.
 */
export function setKnitPost(store: Store, id: string, change: KnitPost): KnitRecord {
  const k = getKnit(store, id);
  const { earlier: _, ...asked } = change;
  const post: KnitPost = { ...k.post, ...asked, at: new Date().toISOString() };
  if (change.hashtags) post.hashtags = cleanHashtags(change.hashtags);
  if (post.caption !== undefined) post.caption = post.caption.slice(0, 5000);
  const was = k.post.caption?.trim();
  if (was && post.caption !== undefined && post.caption.trim() !== was) {
    const before = { caption: k.post.caption!, hashtags: k.post.hashtags, by: k.post.by, ask: k.post.ask, at: k.post.at };
    post.earlier = [before, ...(k.post.earlier ?? []).filter((e) => e.caption.trim() !== was && e.caption.trim() !== post.caption!.trim())].slice(0, 10);
  }
  const ids = sameKnit(store, id);
  store.write(() => { const set = store.db.prepare("update knits set post = ? where id = ?"); for (const x of ids) set.run(JSON.stringify(post), x); });
  return getKnit(store, id);
}
/** Mark knits as favourites, or not. A favourite marked again keeps when it was first marked. Returns how many changed. */
export function setKnitFavorite(store: Store, ids: string[], favorite: boolean): number {
  // A star is the knit's: every version and format has it, and it counts once.
  const knits = ids.map((id) => sameKnit(store, id));
  const t = new Date().toISOString();
  return store.write(() => knits.reduce((n, all) => n + Math.min(1, all.reduce((m, id) => m + Number((favorite
    ? store.db.prepare("update knits set favorite_at = ? where id = ? and favorite_at is null").run(t, id)
    : store.db.prepare("update knits set favorite_at = null where id = ? and favorite_at is not null").run(id)).changes), 0)), 0));
}

/** The person has looked at these knits. One seen before keeps the time it was first seen. */
export function markKnitsSeen(store: Store, ids: string[]): number {
  if (!ids.length) return 0;
  const t = new Date().toISOString();
  return store.write(() => ids.reduce((n, id) => n + Number(store.db.prepare("update knits set seen_at = ? where id = ? and seen_at is null").run(t, id).changes), 0));
}
/** Every knit in a project, seen. */
export function markAllKnitsSeen(store: Store, projectId: string): number {
  const t = new Date().toISOString();
  return store.write(() => Number(store.db.prepare("update knits set seen_at = ? where project_id = ? and seen_at is null").run(t, projectId).changes));
}
/** How many knits in a project nobody has opened yet: a knit with a new version is one of them. */
export const unseenKnits = (store: Store, projectId: string): number =>
  Number((store.db.prepare("select count(*) as n from knits where project_id = ? and head = 1 and seen_at is null").get(projectId) as { n: number }).n);
/** Delete one file for good. When it was the one shown for its knit, the next one along is. */
export async function deleteKnit(store: Store, id: string): Promise<void> {
  await deleteKnitFiles(store, id, "file");
}

/** Which files of a knit a delete or a move to the Trash takes. `live`: only those not in the Trash already. */
function filesOf(store: Store, k: KnitRecord, what: "file" | "version" | "earlier" | "all", live: boolean): KnitRecord[] {
  if (what === "file" || !k.unit) return [k];
  const rows = (store.db.prepare(`select * from knits where project_id = ? and unit = ?${live ? " and trashed_at is null" : ""}`).all(k.projectId, k.unit) as Row[]).map(toKnit);
  if (what === "all") return rows;
  if (what === "version") return rows.filter((r) => (r.look ?? r.id) === (k.look ?? k.id));
  const shown = rows.filter((r) => !r.trashedAt);
  if (!shown.length) return [];
  const { versions, current } = versionsOf(shown);
  return versions.filter((v) => v !== current).flatMap((v) => v.files);
}
/** Take files off the disk, and their posters. A file another row still names stays: knitted again the same day, two rows can share one. */
async function removeFiles(store: Store, gone: KnitRecord[]) {
  const going = new Set(gone.map((g) => g.id));
  const named = store.db.prepare("select id from knits where project_id = ? and file = ?");
  for (const g of gone) {
    if (!(named.all(g.projectId, g.file) as Row[]).some((r) => !going.has(r.id as string))) await rm(knitPath(store, g), { force: true });
    await rm(knitPosterPath(store, g), { force: true });
  }
}
/** Units touched, each once, to settle their heads. */
const unitsOf = (rows: KnitRecord[]) => [...new Map(rows.map((r) => [`${r.projectId}\u0000${r.unit}`, [r.projectId, r.unit] as const])).values()];

/**
 * Delete files of a knit for good: `file`, this one; `version`, every format of its version;
 * `earlier`, every version but the current one; `all`, the whole knit. Says how many went and how
 * much room that made. Only the person does this: from the Trash, or Delete forever.
 */
export async function deleteKnitFiles(store: Store, id: string, what: "file" | "version" | "earlier" | "all"): Promise<{ deleted: number; bytes: number }> {
  const k = getKnit(store, id);
  const gone = filesOf(store, k, what, false);
  await removeFiles(store, gone);
  store.write(() => {
    const del = store.db.prepare("delete from knits where id = ?");
    for (const g of gone) del.run(g.id);
    settleHead(store, k.projectId, k.unit);
  });
  return { deleted: gone.length, bytes: gone.reduce((n, g) => n + g.bytes, 0) };
}

// ── the Trash ───────────────────────────────────────────────────────────────────────────
// Deleting a knit, a version or a format moves it to the Trash. Its row and its file stay
// until the Trash is emptied, by the person or after the days set in Settings, Storage. What
// one move put there is one thing in the Trash: its files share the time they were trashed.

/** Move files of a knit to the Trash, as deleteKnitFiles chooses them. The knit shows its next version, or goes from Knits when none is left. */
export function trashKnitFiles(store: Store, id: string, what: "file" | "version" | "earlier" | "all"): { trashed: number; bytes: number; ids: string[] } {
  const k = getKnit(store, id);
  const going = filesOf(store, k, what, true).filter((r) => !r.trashedAt);
  const t = madeAt();
  // What it was, as the Trash names it: the whole knit, versions of it, or formats of a version still there.
  const ids = new Set(going.map((g) => g.id));
  const left = k.unit ? (store.db.prepare("select id, look from knits where project_id = ? and unit = ? and trashed_at is null").all(k.projectId, k.unit) as Row[]).filter((r) => !ids.has(r.id as string)) : [];
  const looks = new Set(going.map((g) => g.look ?? g.id));
  const as = !left.length ? "knit" : left.some((r) => looks.has((r.look as string) ?? (r.id as string))) ? "format" : "version";
  store.write(() => {
    const set = store.db.prepare("update knits set trashed_at = ?, trashed_as = ?, head = 0 where id = ?");
    for (const g of going) set.run(t, as, g.id);
    settleHead(store, k.projectId, k.unit);
  });
  return { trashed: going.length, bytes: going.reduce((n, g) => n + g.bytes, 0), ids: going.map((g) => g.id) };
}
/** Put files back from the Trash, where they were. A version that was the current one is again, unless another was made or picked since. */
export function restoreKnits(store: Store, ids: string[]): number {
  const back = ids.map((id) => getKnit(store, id)).filter((k) => k.trashedAt);
  store.write(() => {
    const set = store.db.prepare("update knits set trashed_at = null, trashed_as = null, head = case when unit is null then 1 else head end where id = ?");
    for (const k of back) set.run(k.id);
    for (const [p, u] of unitsOf(back)) settleHead(store, p, u);
  });
  return back.length;
}

/** One thing in the Trash: what one move put there. */
export interface TrashItem {
  /** Its files, the one to show first. */
  ids: string[];
  /** The whole knit, one version of it, or one or more of a version's formats. */
  what: "knit" | "version" | "format";
  label: string; patternName: string; kind: "image" | "video";
  /** Its formats, as "PNG" or "PNG 2x". */
  formats: string[];
  /** Which version it was, when the knit has more than one. */
  versionNo: number | null;
  trashedAt: string; bytes: number;
  /** The file shown for it. */
  knit: KnitRecord;
}
const formatName = (k: KnitRecord) => `${k.format.toUpperCase()}${k.scale > 1 ? ` ${k.scale}x` : ""}`;
/** What is in a project's Trash, the last trashed first, and how much room it takes. */
export function listTrash(store: Store, projectId: string): { items: TrashItem[]; bytes: number } {
  const rows = (store.db.prepare("select * from knits where project_id = ? and trashed_at is not null order by trashed_at desc, created_at desc").all(projectId) as Row[]).map(toKnit);
  const groups = new Map<string, KnitRecord[]>();
  for (const r of rows) { const key = `${r.unit ?? r.id}\u0000${r.trashedAt}`; const g = groups.get(key); if (g) g.push(r); else groups.set(key, [r]); }
  const allOf = store.db.prepare("select * from knits where project_id = ? and unit = ?");
  const items = [...groups.values()].map((files): TrashItem => {
    const first = files[0]!;
    const unit = first.unit ? (allOf.all(projectId, first.unit) as Row[]).map(toKnit) : files;
    const what = first.trashedAs ?? "knit";
    const { versions } = versionsOf(unit);
    const v = versions.length > 1 ? versions.find((x) => x.files.some((f) => f.id === first.id)) : undefined;
    // The file to show: the one the knit showed, or else the first made.
    const shown = files.find((f) => f.chosenAt) ?? [...files].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]!;
    return {
      ids: [shown.id, ...files.filter((f) => f !== shown).map((f) => f.id)], what, label: first.label, patternName: first.patternName, kind: first.kind,
      formats: [...new Set(files.map(formatName))], versionNo: v?.no ?? null, trashedAt: first.trashedAt!, bytes: files.reduce((n, f) => n + f.bytes, 0), knit: shown,
    };
  });
  return { items, bytes: items.reduce((n, i) => n + i.bytes, 0) };
}

/** Knits a post that has not gone out yet is of: kept when the Trash is emptied, so the post still has its file. */
function heldByPosts(store: Store): Set<string> {
  const rows = store.db.prepare("select knit_ids from social_posts where status in ('scheduled', 'posting')").all() as Row[];
  return new Set(rows.flatMap((r) => JSON.parse((r.knit_ids as string) ?? "[]") as string[]));
}
/**
 * Delete what is in the Trash for good: a project's, or every project's; only `ids`; or only
 * what was trashed `before` a time. A knit a scheduled post is of stays until the post has gone.
 */
export async function emptyTrash(store: Store, o: { projectId?: string; ids?: string[]; before?: string } = {}): Promise<{ deleted: number; bytes: number; kept: number }> {
  const where = ["trashed_at is not null"]; const args: string[] = [];
  if (o.projectId) { where.push("project_id = ?"); args.push(o.projectId); }
  if (o.before) { where.push("trashed_at < ?"); args.push(o.before); }
  if (o.ids) { if (!o.ids.length) return { deleted: 0, bytes: 0, kept: 0 }; where.push(`id in (${o.ids.map(() => "?").join(",")})`); args.push(...o.ids); }
  const rows = (store.db.prepare(`select * from knits where ${where.join(" and ")}`).all(...args) as Row[]).map(toKnit);
  const held = heldByPosts(store);
  const gone = rows.filter((r) => !held.has(r.id));
  await removeFiles(store, gone);
  store.write(() => {
    const del = store.db.prepare("delete from knits where id = ?");
    for (const g of gone) del.run(g.id);
    for (const [p, u] of unitsOf(gone)) settleHead(store, p, u);
  });
  return { deleted: gone.length, bytes: gone.reduce((n, g) => n + g.bytes, 0), kept: rows.length - gone.length };
}

/** How many days a knit stays in the Trash: 7, 30 or 90, or 0 for until the person empties it. */
export const TRASH_DAYS = [7, 30, 90, 0] as const;
export function trashDays(store: Store): number {
  const d = Number(store.getSetting("trash.days", 30));
  return (TRASH_DAYS as readonly number[]).includes(d) ? d : 30;
}
export function setTrashDays(store: Store, days: number): number {
  if (!(TRASH_DAYS as readonly number[]).includes(days)) throw new Error("Keep things in the Trash for 7, 30 or 90 days, or 0 for until you empty it.");
  store.setSetting("trash.days", days);
  return days;
}
/** Empty what has been in the Trash longer than Settings says. Run when the studio starts. */
export function emptyOldTrash(store: Store, now = Date.now()): Promise<{ deleted: number; bytes: number; kept: number }> {
  const days = trashDays(store);
  if (!days) return Promise.resolve({ deleted: 0, bytes: 0, kept: 0 });
  return emptyTrash(store, { before: new Date(now - days * 86_400_000).toISOString() });
}
