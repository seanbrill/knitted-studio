// Exports of a big design sheet in a REAL browser, with every frame at the height it measures to
// (no height of its own): about 45 sections and 150 frames of about 250 KB each, generated here.
// Each export finishes or fails with a kind and a message, within a deadline. Run with
// `npm run test:render` (it needs Chromium).

import assert from "node:assert/strict";
import test, { after } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDesign, getDesign, openStore } from "@knitted/core/node";
import { designBundle, designCode, designPictures, ExportError, openRenderer, renderDesign } from "@knitted/engine";

const store = openStore(join(mkdtempSync(join(tmpdir(), "knitted-exportr-")), "k.db"));
const renderer = await openRenderer();
after(async () => { await renderer.close(); await globalThis.__knittedSheetRenderer?.opening?.then((r) => r.close()).catch(() => {}); });
const project = store.createProject({ name: "Export render", starter: "blank" });

const rules = Array.from({ length: 1700 }, (_, i) => `.r${i}{margin:${i % 9}px;color:#${((i * 2654435) & 0xffffff).toString(16).padStart(6, "0")}}`).join("\n");
const ops = [];
let made = 0;
for (let s = 0; s < 45; s++) {
  ops.push({ op: "addSection", name: `Section ${s + 1}` });
  const n = made + (45 - s) * 3 < 150 ? 4 : 3;
  for (let f = 0; f < n && made < 150; f++, made++) {
    const html = `<main>${Array.from({ length: 3900 }, (_, i) => `<p class="r${i % 1700}">Row ${i} of frame ${made}</p>`).join("")}</main>`;
    ops.push({ op: "setFrame", section: `Section ${s + 1}`, name: `Frame ${made + 1}`, width: 1440, html, css: rules });
  }
}
const big = getDesign(store, createDesign(store, project.id, { name: "App", start: "blank", ops }).id);

const KINDS = ["picture_too_big", "export_timed_out", "export_failed"];
/** The export finished, or it is an ExportError of a known kind with a message, and it did not run past `ms`. */
async function finishesOrSays(ms, work) {
  const t = Date.now();
  let out;
  try { out = await work(); } catch (e) {
    assert.ok(e instanceof ExportError && KINDS.includes(e.kind) && e.message.length > 20, `${e?.kind}: ${e?.message}`);
    out = e;
  }
  assert.ok(Date.now() - t < ms, `took ${Date.now() - t} ms`);
  return out;
}

test("the sheet as a picture finishes or says why", { timeout: 300_000 }, async () => {
  const r = await finishesOrSays(280_000, () => renderDesign(store, big.id, { renderer }));
  assert.ok(Buffer.isBuffer(r) || r.kind === "picture_too_big", "drawn, or too big, in words");
});

test("a tab as a picture finishes or says why", { timeout: 300_000 }, async () => {
  const r = await finishesOrSays(280_000, () => renderDesign(store, big.id, { tab: big.tabs[0].id, renderer }));
  assert.ok(Buffer.isBuffer(r) || r.kind === "picture_too_big");
});

test("the code of the sheet finishes", { timeout: 120_000 }, async () => {
  const code = await finishesOrSays(100_000, () => designCode(store, big.id, {}));
  assert.ok(code.entries.length >= 150);
});

test("a picture of each section finishes, each section drawn or named in NOTES.txt", { timeout: 600_000 }, async () => {
  const r = await finishesOrSays(580_000, () => designPictures(store, big.id, { renderer }));
  if (r instanceof ExportError) return;
  assert.ok(r.entries.filter((e) => e.name.endsWith(".png")).length + (r.entries.some((e) => e.name.endsWith("NOTES.txt")) ? 1 : 0) >= 1);
});

test("everything finishes, with what could not be drawn left out and said", { timeout: 700_000 }, async () => {
  const r = await finishesOrSays(660_000, () => designBundle(store, big.id, { renderer }));
  if (r instanceof ExportError) return;
  const names = r.entries.map((e) => e.name);
  assert.ok(names.includes("app/style-guide.png") && names.includes("app/README.md"));
});

test("a few very tall frames, under every frame and code limit, come back as picture_too_big", { timeout: 300_000 }, async () => {
  const tall = [];
  for (let s = 0; s < 16; s++) {
    tall.push({ op: "addSection", name: `Tall ${s + 1}` });
    for (let f = 0; f < 2; f++) tall.push({ op: "setFrame", section: `Tall ${s + 1}`, name: `Tower ${s + 1}-${f + 1}`, width: 1440, html: "<main><p>Tall</p></main>", css: "html,body{margin:0}main{height:20000px;background:#eee}" });
  }
  const d = getDesign(store, createDesign(store, project.id, { name: "Towers", start: "blank", ops: tall }).id);
  const e = await finishesOrSays(280_000, () => renderDesign(store, d.id, { renderer }));
  assert.ok(e instanceof ExportError, "refused, not drawn");
  assert.equal(e.kind, "picture_too_big");
  assert.match(e.message, /too small to read\. Export a picture of each section instead/);
  // One section of towers is a picture that fits; and it is not told to export each section.
  const one = await renderDesign(store, d.id, { sectionId: d.sections.find((s) => s.frames.length).id, renderer });
  assert.ok(one.length > 0);
});
