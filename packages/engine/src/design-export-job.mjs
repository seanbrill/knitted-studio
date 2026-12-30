// A download from a design sheet as a job: it can run a minute or more, so the studio is told a job
// id at once and watches the row (progress, then the file or the reason), and can stop it. One
// export draws at a time: each holds a browser, and two of a big sheet at once is how memory runs out.

import { createWriteStream } from "node:fs";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { getDesign, zipStream } from "@knitted/core/node";
import { designCode, ExportError, renderDesign } from "./design.mjs";
import { designBundle, designPictures } from "./design-bundle.mjs";
import { trackJob } from "./jobs.mjs";

const g = globalThis;
const turn = (g.__knittedExportTurn ??= { last: Promise.resolve() });
/** A finished export is kept this long, for the person to save it again. */
const KEEP_MS = 24 * 3_600_000;
const fileName = (s) => String(s).replace(/[^\w .-]+/g, "").trim().slice(0, 80) || "design";

/** The kinds of export: a picture (of the sheet, a tab, a section or a frame), a picture of each section, the code, everything. */
export const EXPORT_KINDS = ["picture", "pictures", "code", "bundle"];

/**
 * Start an export. Answers with the job at once; `result` on it is { file, name, mime, bytes } when
 * done, and `result.kind` is the ExportError's kind when it failed (error says why).
 * @param {any} store
 * @param {{ designId: string, kind: string, tab?: string, section?: string, frame?: string, scale?: 1 | 2 }} spec
 * @param {{ renderer?: any, limits?: object, ms?: number }} [test] stand-ins for tests
 */
export function startExportJob(store, spec, test = {}) {
  if (!EXPORT_KINDS.includes(spec.kind)) throw Object.assign(new Error(`kind is one of ${EXPORT_KINDS.join(", ")}.`), { kind: "validation" });
  const design = getDesign(store, spec.designId);
  const job = store.createJob("design-export", design.projectId, { ...spec, designName: design.name });
  const ctl = new AbortController();
  const untrack = trackJob(job.id, ctl);
  let progress = { done: 0, total: 1, current: "Waiting for another download to finish" };
  const say = (patch) => { progress = { ...progress, ...patch }; try { store.updateJob(job.id, { status: "running", progress }); } catch { /* the job was removed */ } };
  const mine = turn.last.catch(() => {}).then(async () => {
    if (ctl.signal.aborted) throw Object.assign(new Error("Stopped."), { name: "AbortError" });
    say({ current: "Starting" });
    const out = join(store.paths.exportsDir, "design-exports");
    await mkdir(join(out, job.id), { recursive: true });
    for (const old of await readdir(out).catch(() => [])) {
      const at = join(out, old);
      if (Date.now() - (await stat(at)).mtimeMs > KEEP_MS) await rm(at, { recursive: true, force: true });
    }
    const opts = { renderer: test.renderer, limits: test.limits, ms: test.ms, signal: ctl.signal, onProgress: (done, total, current) => say({ done, total, current }) };
    let name, mime = "application/zip", write;
    if (spec.kind === "picture") {
      const label = spec.frame ? design.sections.flatMap((x) => x.frames).find((f) => f.id === spec.frame)?.name : spec.section ? design.sections.find((x) => x.id === spec.section)?.name : design.tabs.length > 1 ? (design.tabs.find((t) => t.id === spec.tab) ?? design.tabs[0]).name : undefined;
      name = `${fileName(label ? `${design.name} - ${label}` : design.name)}.png`;
      mime = "image/png";
      say({ current: "Drawing the picture" });
      const png = await renderDesign(store, spec.designId, { frameId: spec.frame, sectionId: spec.section, tab: spec.tab, scale: spec.scale === 2 ? 2 : 1, renderer: test.renderer, limits: test.limits, signal: ctl.signal });
      write = (to) => writeFile(to, png);
    } else {
      say({ current: spec.kind === "code" ? "Putting together the code" : spec.kind === "pictures" ? "Drawing the sections" : "Putting everything together" });
      const made = spec.kind === "code" ? await designCode(store, spec.designId, { sectionId: spec.section })
        : spec.kind === "pictures" ? await designPictures(store, spec.designId, { tab: spec.tab, ...opts })
        : await designBundle(store, spec.designId, { sectionId: spec.section, ...opts });
      name = made.name;
      write = (to) => pipeline(Readable.fromWeb(zipStream(made.entries)), createWriteStream(to));
    }
    const file = join(out, job.id, name);
    await write(file);
    // No path is kept on the job: the file is where the job's id and name say, under the exports folder.
    return { name, mime, bytes: (await stat(file)).size };
  });
  // The next export waits until this one has really stopped drawing: a stopped one closes its page first.
  turn.last = mine.catch(() => {});
  mine.then((result) => store.updateJob(job.id, ctl.signal.aborted ? { status: "cancelled", error: "Cancelled." } : { status: "done", progress: { done: 1, total: 1, current: "Done" }, result }))
    .catch((e) => {
      const halted = ctl.signal.aborted;
      const kind = e instanceof ExportError || e?.kind ? e.kind : "export_failed";
      try { store.updateJob(job.id, halted ? { status: "cancelled", error: "Cancelled." } : { status: "failed", error: e?.message ?? String(e), result: { kind } }); } catch { /* removed */ }
    })
    .finally(untrack);
  return store.getJob(job.id);
}
