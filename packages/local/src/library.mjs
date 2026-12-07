// The models downloaded to this computer, under `paths().modelsDir`.
//
// Each file is kept once, by its SHA-256 (`weights/<sha256>.gguf`), so two catalogue entries
// that share a file share it on disk too. What was downloaded is written down in
// `installed.json` with the catalogue entry as it was, so a model taken out of a later
// catalogue can still be used and removed. Removing a model removes the files no other
// downloaded model uses.

import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { downloadFrom } from "./download.mjs";

/** @typedef {import("./catalogue.mjs").CatalogueModel} CatalogueModel */

const LIST = "installed.json";

/** Where a catalogue file lives once downloaded. */
export function fileFor(modelsDir, f) {
  return join(modelsDir, "weights", `${f.sha256}${extname(f.file) || ".bin"}`);
}

/** Every file a model needs, weights first. */
export const filesOf = (m) => [m.weights, ...(m.projector ? [m.projector] : []), ...(m.extra ?? [])];

async function readList(modelsDir) {
  const raw = await readFile(join(modelsDir, LIST), "utf8").then((s) => JSON.parse(s), () => null);
  return raw && typeof raw === "object" && raw.models && typeof raw.models === "object" ? raw : { models: {} };
}
async function writeList(modelsDir, list) {
  await mkdir(modelsDir, { recursive: true });
  const tmp = join(modelsDir, `${LIST}.tmp`);
  await writeFile(tmp, JSON.stringify(list, null, 2));
  await rename(tmp, join(modelsDir, LIST));
}

/**
 * The models downloaded here, newest first: each with its catalogue entry as it was, the bytes
 * on disk and when. One whose files have gone missing since is left out.
 */
export async function installedModels(modelsDir) {
  const { models } = await readList(modelsDir);
  const out = [];
  for (const [id, rec] of Object.entries(models)) {
    const whole = await Promise.all(filesOf(rec.entry).map((f) => stat(fileFor(modelsDir, f)).then((s) => s.size === f.bytes, () => false)));
    if (whole.every(Boolean)) out.push({ id, entry: rec.entry, bytes: rec.bytes, at: rec.at });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * The paths llama-server is started with, for a downloaded model.
 * @param {string} modelsDir
 * @param {CatalogueModel} entry
 */
export function pathsFor(modelsDir, entry) {
  return { weights: fileFor(modelsDir, entry.weights), projector: entry.projector ? fileFor(modelsDir, entry.projector) : undefined, extra: (entry.extra ?? []).map((f) => ({ role: f.role, path: fileFor(modelsDir, f) })) };
}

/**
 * Download a model's files and write it down. Progress is one bar across all its files:
 * `{ file, have, bytes }` with `have` and `bytes` counted over the lot. A file already in place
 * and right is kept; a partial one resumes.
 * @param {CatalogueModel} entry
 * @param {{ modelsDir: string, onProgress?: (p: { file: string, have: number, bytes: number }) => void, signal?: AbortSignal, fetchImpl?: typeof fetch, free?: (path: string) => Promise<number>, now?: () => Date }} o
 */
export async function installModel(entry, { modelsDir, onProgress, signal, fetchImpl, free, now = () => new Date() }) {
  const files = filesOf(entry);
  const bytes = files.reduce((a, f) => a + f.bytes, 0);
  let before = 0;
  for (const f of files) {
    const base = before;
    await downloadFrom(f, fileFor(modelsDir, f), { signal, fetchImpl, free, onProgress: (done) => onProgress?.({ file: f.file, have: base + done, bytes }) });
    before += f.bytes;
    onProgress?.({ file: f.file, have: before, bytes });
  }
  const list = await readList(modelsDir);
  list.models[entry.id] = { entry, bytes, at: now().toISOString() };
  await writeList(modelsDir, list);
  return { id: entry.id, bytes };
}

/**
 * Remove a downloaded model and the files no other downloaded model uses. Gives the bytes freed.
 * @param {string} id
 * @param {{ modelsDir: string }} o
 */
export async function removeModel(id, { modelsDir }) {
  const list = await readList(modelsDir);
  const rec = list.models[id];
  if (!rec) return { removed: false, bytes: 0 };
  delete list.models[id];
  const kept = new Set(Object.values(list.models).flatMap((r) => filesOf(r.entry).map((f) => f.sha256)));
  let freed = 0;
  for (const f of filesOf(rec.entry)) {
    if (kept.has(f.sha256)) continue;
    const p = fileFor(modelsDir, f);
    freed += await stat(p).then((s) => s.size, () => 0);
    await rm(p, { force: true });
    await rm(`${p}.part`, { force: true });
  }
  await writeList(modelsDir, list);
  return { removed: true, bytes: freed };
}
