// Exports of a big design sheet: about 45 sections and 150 frames of about 250 KB of HTML and CSS
// each (generated here, never a real project's). Every export finishes or says why, within a set
// time. The browser is a stand-in that "draws" each frame at a height we give it, so this runs
// without Chromium; the real drawing, with frames at their measured height, is test/render/design-export.test.mjs.

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { createDesign, getDesign, openStore } from "@knitted/core/node";
import { cancelJob, designBundle, designCode, designPictures, ExportError, renderDesign, startExportJob } from "@knitted/engine";

const store = openStore(join(mkdtempSync(join(tmpdir(), "knitted-bigsheet-")), "k.db"));
const project = store.createProject({ name: "Big sheet", starter: "blank" });
const SECTIONS = 45;
const FRAMES = 150;

// 150 frames over 45 sections (three or four each), each about 250 KB, with no height of their own.
const rules = Array.from({ length: 1700 }, (_, i) => `.r${i}{margin:${i % 9}px;color:#${((i * 2654435) & 0xffffff).toString(16).padStart(6, "0")}}`).join("\n");
const ops = [];
let made = 0;
for (let s = 0; s < SECTIONS; s++) {
  ops.push({ op: "addSection", name: `Section ${s + 1}` });
  const n = made + (SECTIONS - s) * 3 < FRAMES ? 4 : 3;
  for (let f = 0; f < n && made < FRAMES; f++, made++) {
    const html = `<main>${Array.from({ length: 3900 }, (_, i) => `<p class="r${i % 1700}">Row ${i} of frame ${made}</p>`).join("")}</main>`;
    ops.push({ op: "setFrame", section: `Section ${s + 1}`, name: `Frame ${made + 1}`, width: 1440, html, css: rules });
  }
}
const big = getDesign(store, createDesign(store, project.id, { name: "App", start: "blank", ops }).id);
const framed = big.sections.filter((s) => s.frames.length);
const ids = big.sections.flatMap((s) => s.frames.map((f) => f.id));

/** A browser whose frames measure `height` tall, and whose window draws a flat colour. */
const drawing = (height) => {
  let view = { width: 1, height: 1 };
  const page = {
    goto: async () => {}, waitForFunction: async () => {}, setViewportSize: async (v) => { view = v; }, close: async () => {},
    // settle() asks without an argument; a tile asks with [x, y]; placing the board gives an object.
    evaluate: async (_fn, arg) => (arg === undefined ? { heights: Object.fromEntries(ids.map((id) => [id, height])), width: 1600, height: 900 } : Array.isArray(arg) ? { x: arg[0], y: arg[1] } : undefined),
    screenshot: async () => sharp({ create: { width: Math.max(1, Math.round(view.width)), height: Math.max(1, Math.round(view.height)), channels: 3, background: "#ccc" } }).png().toBuffer(),
  };
  return { newPage: async () => page, close: async () => {} };
};
/** A page that never loads, as a sheet that takes minutes does; it says when it is closed. */
const hangs = (closed) => ({ newPage: async () => ({ goto: () => new Promise(() => {}), close: async () => { closed.n++; } }), close: async () => {} });
const within = async (ms, work) => { const t = Date.now(); const r = await work(); assert.ok(Date.now() - t < ms, `took ${Date.now() - t} ms`); return r; };
const finishesOrSays = async (work) => {
  try { return await work(); } catch (e) {
    assert.ok(e instanceof ExportError && ["picture_too_big", "export_timed_out", "export_failed"].includes(e.kind) && e.message.length > 20, `an error that says why, not ${e?.kind}: ${e?.message}`);
    return e;
  }
};

test("the generated sheet is as big as the report says", () => {
  assert.equal(framed.length, SECTIONS);
  assert.equal(ids.length, FRAMES);
  assert.ok(big.sections.flatMap((s) => s.frames).every((f) => f.html.length + f.css.length > 200_000));
});

test("every export of the sheet finishes, or says why, within its time", async () => {
  const renderer = drawing(500);
  // Frames of 500: about 4800 by 30,000 pixels, drawn at about half: it fits.
  const sheet = await within(60_000, () => finishesOrSays(() => renderDesign(store, big.id, { renderer })));
  assert.ok(Buffer.isBuffer(sheet), "the sheet as a picture");
  assert.ok(Buffer.isBuffer(await within(60_000, () => finishesOrSays(() => renderDesign(store, big.id, { tab: big.tabs[0].id, renderer })))), "a tab as a picture");
  const code = await within(60_000, () => designCode(store, big.id, {}));
  assert.ok(code.entries.filter((e) => /\.html$/.test(e.name)).length >= FRAMES, "a page for each frame");
  const each = await within(120_000, () => designPictures(store, big.id, { renderer }));
  assert.equal(each.entries.filter((e) => e.name.endsWith(".png")).length, SECTIONS, "a picture of each section");
  assert.ok(!each.entries.some((e) => e.name.endsWith("NOTES.txt")));
  const all = await within(180_000, () => designBundle(store, big.id, { renderer }));
  const names = all.entries.map((e) => e.name);
  assert.ok(names.includes("app/sheet.png") || names.includes("app/tabs/01-pages.png") || names.some((n) => n.startsWith("app/tabs/")) || /Left out/.test(readFileSync(all.entries.find((e) => e.name === "app/README.md").path, "utf8")), "the sheet's picture, or why not");
  assert.equal(names.filter((n) => /^app\/sections\/.+\.png$/.test(n)).length, SECTIONS);
  assert.ok(names.includes("app/style-guide.png") && names.includes("app/tokens.json"));
});

test("a sheet that would have to be drawn too small to read is refused from its measured size, in words, with something that works", async () => {
  // Frames 5000 tall: the sheet is about 240,000 pixels tall, a 7% picture.
  const renderer = drawing(5000);
  await within(60_000, () => assert.rejects(renderDesign(store, big.id, { renderer }), (x) => x instanceof ExportError && x.kind === "picture_too_big"));
  const err = await renderDesign(store, big.id, { renderer }).catch((x) => x);
  assert.match(err.message, /^This sheet is \d+ by \d+ pixels\. One picture of it would have to be drawn at \d+% of its size, too small to read\. Export a picture of each section instead \(a zip\), or the code\.$/);
  // One section of it is a picture that fits, and its refusal never sends it to "each section".
  const ok = await renderDesign(store, big.id, { sectionId: framed[0].id, renderer });
  assert.ok(ok.length > 0);
  const tall = drawing(20_000);
  const section = await renderDesign(store, big.id, { sectionId: framed[0].id, renderer: tall }).then(() => null, (x) => x);
  // Four frames of 20,000 stack nowhere but across: whatever it does, it never offers a picture of each section for a section.
  if (section) { assert.equal(section.kind, "picture_too_big"); assert.doesNotMatch(section.message, /each section/); }
  // The bundle is made without that picture, and the README says so.
  const all = await designBundle(store, big.id, { renderer });
  const names = all.entries.map((e) => e.name);
  assert.ok(!names.some((n) => /\/sheet\.png$|\/tabs\//.test(n)));
  assert.match(readFileSync(all.entries.find((e) => e.name === "app/README.md").path, "utf8"), /^# Left out\n\n- .*is not here: This sheet is \d+ by \d+ pixels/);
});

test("a picture of each section leaves out what cannot be drawn, says so, and a bundle does the same with a failed picture", async () => {
  const crashesOnce = { n: 0 };
  const flaky = drawing(500);
  const real = flaky.newPage;
  flaky.newPage = async (o) => { if (crashesOnce.n++ === 2) throw new Error("Page.screenshot: Target crashed\nCall log: ..."); return real(o); };
  const each = await designPictures(store, big.id, { renderer: flaky, tab: big.tabs[0].id });
  assert.ok(each.entries.some((e) => e.name.endsWith("NOTES.txt")));
  assert.match(readFileSync(each.entries.find((e) => e.name.endsWith("NOTES.txt")).path, "utf8"), /Drawing the section failed: Page.screenshot: Target crashed/);
  const flaky2 = drawing(500);
  const real2 = flaky2.newPage;
  let k = 0;
  flaky2.newPage = async (o) => { if (k++ === 1) throw new Error("Target crashed"); return real2(o); };
  const all = await designBundle(store, big.id, { renderer: flaky2 });
  assert.match(readFileSync(all.entries.find((e) => e.name === "app/README.md").path, "utf8"), /# Left out[\s\S]*Drawing the .* failed: Target crashed/);
  assert.ok(all.entries.some((e) => e.name === "app/style-guide.png"), "the rest of the zip is made");
});

test("a drawing that never finishes is stopped, its page is closed, and the message says how long it waited", async () => {
  const closed = { n: 0 };
  await within(5000, () => assert.rejects(renderDesign(store, big.id, { sectionId: framed[0].id, renderer: hangs(closed), limits: { ms: 300 } }), (e) => e instanceof ExportError && e.kind === "export_timed_out" && /Drawing the section took longer than 1 second and was stopped\. Export a picture of each of its frames instead/.test(e.message)));
  assert.equal(closed.n, 1, "the page that was still drawing is closed");
});

test("a picture of each section and everything have an overall time, and stop when it is spent", async () => {
  const closed = { n: 0 };
  await within(10_000, () => assert.rejects(designPictures(store, big.id, { renderer: hangs(closed), ms: 1500, limits: { ms: 400 } }), (e) => e instanceof ExportError && e.kind === "export_timed_out" && e.message === "The export took longer than 2 seconds and was stopped. Download the sections you need one at a time, from each section's menu."));
  await within(10_000, () => assert.rejects(designBundle(store, big.id, { renderer: hangs(closed), ms: 1500, limits: { ms: 400 } }), (e) => e instanceof ExportError && e.kind === "export_timed_out" && e.message === "The export took longer than 2 seconds and was stopped. Export a picture of each section, or the code, on its own."));
  // A stopped export does not go on to the next picture.
  const stop = new AbortController();
  const seen = [];
  stop.abort();
  await assert.rejects(designPictures(store, big.id, { renderer: drawing(500), signal: stop.signal, onProgress: (_d, _t, what) => seen.push(what) }), { name: "AbortError" });
  assert.deepEqual(seen, [], "nothing was drawn");
});

test("a browser that fails is named in words, as export_failed", async () => {
  const crashes = { newPage: async () => { throw new Error("Page.screenshot: Target crashed\nCall log: ..."); }, close: async () => {} };
  await assert.rejects(renderDesign(store, big.id, { sectionId: framed[0].id, renderer: crashes }), (e) => e.kind === "export_failed" && e.message === "Drawing the section failed: Page.screenshot: Target crashed");
});

test("a download is a job: progress, then the file; a failure keeps its reason; a stopped one is cancelled", async () => {
  const waitFor = async (id) => { for (;;) { const j = store.getJob(id); if (["done", "failed", "cancelled"].includes(j.status)) return j; await new Promise((r) => setTimeout(r, 50)); } };
  const code = await waitFor(startExportJob(store, { designId: big.id, kind: "code" }).id);
  assert.equal(code.status, "done");
  assert.equal(code.result.name, "app.zip");
  assert.equal(code.result.file, undefined, "no path is kept on the job");
  assert.ok(code.result.bytes > 1000);
  const refused = await waitFor(startExportJob(store, { designId: big.id, kind: "picture" }, { renderer: drawing(5000) }).id);
  assert.equal(refused.status, "failed");
  assert.equal(refused.result.kind, "picture_too_big");
  assert.match(refused.error, /too small to read/);
  const pictures = await waitFor(startExportJob(store, { designId: big.id, kind: "pictures", tab: big.tabs[0].id }, { renderer: drawing(500) }).id);
  assert.equal(pictures.status, "done");
  assert.equal(pictures.progress.done, 1);
  const slow = startExportJob(store, { designId: big.id, kind: "bundle" }, { renderer: drawing(500) });
  cancelJob(store, slow.id);
  assert.equal((await waitFor(slow.id)).status, "cancelled");
});

test("Cancel stops the drawing, closes its page, and the next export waits until it has stopped", async () => {
  const waitFor = async (id) => { for (;;) { const j = store.getJob(id); if (["done", "failed", "cancelled"].includes(j.status)) return j; await new Promise((r) => setTimeout(r, 20)); } };
  const closed = { n: 0, opened: 0 };
  const stuck = hangs(closed);
  const open = stuck.newPage;
  stuck.newPage = async (o) => { closed.opened++; return open(o); };
  const first = startExportJob(store, { designId: big.id, kind: "picture", section: framed[0].id }, { renderer: stuck });
  while (!closed.opened) await new Promise((r) => setTimeout(r, 20));
  const t = Date.now();
  cancelJob(store, first.id);
  // The next export, started right after the Cancel, draws only once the first has settled.
  const order = [];
  const next = drawing(500);
  const nextOpen = next.newPage;
  next.newPage = async (o) => { order.push(store.getJob(first.id).status); return nextOpen(o); };
  const second = startExportJob(store, { designId: big.id, kind: "picture", section: framed[0].id }, { renderer: next });
  assert.equal((await waitFor(first.id)).status, "cancelled");
  assert.ok(Date.now() - t < 2000, `cancelled in ${Date.now() - t} ms`);
  assert.equal(closed.n, 1, "the page that was drawing is closed");
  assert.equal((await waitFor(second.id)).status, "done");
  assert.deepEqual([...new Set(order)], ["cancelled"], "the second drew only after the first was cancelled");
});

test("a style guide that cannot be drawn is left out of everything, and the README says so", async () => {
  const renderer = drawing(500);
  const open = renderer.newPage;
  // The style guide's window is 1200 by 900; the board's is 1600 wide.
  renderer.newPage = async (o) => { if (o.width === 1200) throw new Error("Target crashed"); return open(o); };
  const all = await designBundle(store, big.id, { renderer });
  const readme = readFileSync(all.entries.find((e) => e.name === "app/README.md").path, "utf8");
  assert.match(readme, /^# Left out\n\n- style-guide\.png is not here: Drawing the style guide failed: Target crashed/);
  assert.doesNotMatch(readme, /Export its code instead/);
  assert.doesNotMatch(readme, /\(and style-guide\.png/);
  assert.ok(all.entries.some((e) => e.name === "app/style-guide.html"), "the page itself is still there");
});
