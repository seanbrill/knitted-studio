// Downloading a model, a voice or a runtime: explicit, resumable, and verified.
//
// Nothing here runs unless a person pressed a button that says what it will download and how
// big it is (decision D10). A partial file is kept under a `.part` name and resumed with a Range
// request, so a pause or a restart carries on where it stopped. The finished file is only moved
// into place after its SHA-256 matches the one pinned in the catalogue, so a truncated or
// tampered download is thrown away instead of loaded.

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat, statfs } from "node:fs/promises";
import { dirname } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export class DownloadError extends Error { constructor(m, kind = "download") { super(m); this.kind = kind; } }

const GB = 1024 ** 3;
const size = (n) => (n >= GB ? `${(n / GB).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`);

export async function sha256Of(file) {
  const h = createHash("sha256");
  for await (const c of createReadStream(file)) h.update(c);
  return h.digest("hex");
}

/**
 * @param {string} url
 * @param {string} dest final path
 * @param {{ sha256?: string, onProgress?: (done: number, total: number) => void, signal?: AbortSignal, fetchImpl?: typeof fetch }} [o]
 */
export async function downloadFile(url, dest, { sha256: want, onProgress, signal, fetchImpl = fetch } = {}) {
  await mkdir(dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  let have = await stat(part).then((s) => s.size, () => 0);
  const res = await fetchImpl(url, { signal, headers: have ? { range: `bytes=${have}-` } : {}, redirect: "follow" }).catch((e) => {
    if (signal?.aborted) throw e;
    throw new DownloadError(`Could not reach ${new URL(url).host}: ${e.message}`);
  });
  if (res.status === 416) { await rm(part, { force: true }); return downloadFile(url, dest, { sha256: want, onProgress, signal, fetchImpl }); }
  if (!res.ok && res.status !== 206) throw new DownloadError(`${new URL(url).host} answered ${res.status}. The file may have moved.`);
  // A server that ignores Range sends 200 with the whole file: start over rather than append to a partial.
  const resumed = res.status === 206;
  if (!resumed) { have = 0; await rm(part, { force: true }); }
  const total = have + Number(res.headers.get("content-length") ?? 0);
  let done = have;
  const out = createWriteStream(part, { flags: resumed ? "a" : "w" });
  const tick = new Transform({ transform(c, _e, cb) { done += c.length; onProgress?.(done, total); cb(null, c); } });
  await pipeline(Readable.fromWeb(res.body), tick, out, { signal });
  if (want) {
    const got = await sha256Of(part);
    if (got !== want) { await rm(part, { force: true }); throw new DownloadError("That download did not match its checksum, so it was thrown away. Try again, and if it keeps happening the file has changed upstream.", "checksum"); }
  }
  await rename(part, dest);
  return { path: dest, bytes: done };
}

/** How many bytes are free on the disk a path is on (the nearest folder that exists). */
export async function freeSpace(path) {
  let dir = path;
  for (;;) {
    try { const s = await statfs(dir); return Number(s.bavail) * Number(s.bsize); } catch { const up = dirname(dir); if (up === dir) return Infinity; dir = up; }
  }
}

/**
 * A file from the first of its sources that gives it whole and right, as Fred does: knitted's
 * FileFreak folder first, then Hugging Face or GitHub. Refused before a byte is fetched when the
 * disk has not room for it and 1 GB to spare. A file already in place and checked is kept.
 * @param {{ file: string, bytes: number, sha256: string, sources: string[] }} f
 */
export async function downloadFrom(f, dest, { onProgress, signal, fetchImpl = fetch, free = freeSpace } = {}) {
  const there = await stat(dest).then((s) => s.size === f.bytes, () => false);
  if (there && (await sha256Of(dest)) === f.sha256) return { path: dest, bytes: f.bytes, kept: true };
  const have = await stat(`${dest}.part`).then((s) => s.size, () => 0);
  const room = await free(dirname(dest));
  if (room < f.bytes - have + GB) throw new DownloadError(`${f.file} needs ${size(f.bytes - have)} and 1 GB to spare; this disk has ${size(room)} free. Make room, then try again.`, "space");
  let last;
  for (const url of f.sources) {
    try { return { ...(await downloadFile(url, dest, { sha256: f.sha256, onProgress, signal, fetchImpl })), from: url }; } catch (e) {
      if (signal?.aborted) throw e;
      last = e;
    }
  }
  throw last ?? new DownloadError(`${f.file} has nowhere to come from.`);
}
