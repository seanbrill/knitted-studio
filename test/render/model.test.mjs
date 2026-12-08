// A 3D model in Yarn drawn by the REAL knitting browser (phase 11b): from the front, the side
// and the back, on a see-through background, the figure filling the frame; and its thumbnail.

import assert from "node:assert/strict";
import test, { after } from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { cleanPose } from "@knitted/core";
import { getYarn, importYarn, openStore, uploadTempPath, yarnThumbPath } from "@knitted/core/node";
import { drawModelThumb, modelSheet, openRenderer, viewModel } from "@knitted/engine";
import { makeGlb } from "../../packages/core/test/fixtures/glb.mjs";

const dir = mkdtempSync(join(tmpdir(), "knitted-model-"));
const store = openStore(join(dir, "k.db"));
const renderer = await openRenderer();
after(async () => { await renderer.close(); });
const project = store.createProject({ name: "Models", starter: "social" });
const tmp = uploadTempPath(store, project.id);
mkdirSync(join(tmp, ".."), { recursive: true });
writeFileSync(tmp, makeGlb({ clips: ["Wave"] }));
const bean = (await importYarn(store, project.id, tmp, "Bean.glb")).yarn;

/** The box round what is drawn, as shares of the picture, and how much of it is the body's orange, and how much the nose's grey. */
async function seen(png) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0, n = 0, orange = 0, dark = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const p = i / 4, x = (p % info.width) / info.width, y = Math.floor(p / info.width) / info.height;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); n++;
    if (data[i] > data[i + 2] + 60) orange++;
    if (Math.abs(data[i] - data[i + 2]) < 30 && data[i] < 160) dark++;
  }
  return { x0, x1, y0, y1, n, orange: orange / Math.max(1, n), dark, total: data.length / 4 };
}

test("a model is drawn from the front, the side and the back, filling the frame on a see-through background", async () => {
  const { views, problems, triangles } = await viewModel(store, bean.id, { size: 384, renderer });
  assert.deepEqual(problems, []);
  assert.equal(triangles, 132);
  assert.deepEqual(views.map((v) => v.view), ["front", "side", "back"]);
  const [front, side, back] = await Promise.all(views.map((v) => seen(v.png)));
  for (const s of [front, side, back]) {
    assert.ok(s.n > 0.05 * s.total && s.n < 0.7 * s.total, `drawn, with background round it (${s.n} of ${s.total})`);
    assert.ok(s.y1 - s.y0 > 0.6, `it fills the frame's height (${s.y0}..${s.y1})`);
    assert.ok(s.orange > 0.5, "in its own colour");
  }
  assert.ok(side.x1 - side.x0 < (front.x1 - front.x0) * 0.6, "from the side it is narrow");
  assert.ok(front.dark > 20, "the nose shows from the front");
  assert.ok(back.dark < front.dark / 4, "and not from the back");
  const sheet = await sharp(await modelSheet(views, { tile: 200 })).metadata();
  assert.deepEqual([sheet.width, sheet.height], [3 * 200 + 2 * 12, 228]);
});

test("its thumbnail in Yarn is drawn from three-quarter and kept", async () => {
  await drawModelThumb(store, bean.id, { renderer });
  const y = getYarn(store, bean.id);
  const m = await sharp(yarnThumbPath(store, y)).metadata();
  assert.equal(m.hasAlpha, true);
  assert.equal(Math.max(m.width, m.height), 320);
  assert.deepEqual(y.meta.model.clips, ["Wave"]);
});

/** Is the middle of the drawing's top row drawn? The head is; a cheer's hands are either side of it. */
async function topMiddle(png) {
  const s = await seen(png);
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const y = Math.round((s.y0 + 0.02 * (s.y1 - s.y0)) * info.height);
  const mid = Math.round(((s.x0 + s.x1) / 2) * info.width);
  let n = 0;
  for (let x = mid - 3; x <= mid + 3; x++) if (data[(y * info.width + x) * 4 + 3] > 128) n++;
  return n > 3;
}

test("posed: a T-pose is wide, a cheer has its hands above its head, on any Mixamo prefix", async () => {
  const wide = async (id, pose) => {
    const { views, problems } = await viewModel(store, id, { views: ["front"], size: 384, pose, renderer });
    assert.deepEqual(problems, []);
    const s = await seen(views[0].png);
    return { ratio: (s.x1 - s.x0) / (s.y1 - s.y0), png: views[0].png };
  };
  const stand = await wide(bean.id, cleanPose("stand"));
  const tpose = await wide(bean.id, cleanPose("t-pose"));
  assert.ok(tpose.ratio > stand.ratio * 1.6, `arms out make it wide (${tpose.ratio} against ${stand.ratio})`);
  assert.equal(await topMiddle(stand.png), true, "standing, the head is on top");
  const cheer = await wide(bean.id, cleanPose("cheer"));
  assert.equal(await topMiddle(cheer.png), false, "cheering, the hands are on top, either side");

  writeFileSync(tmp, makeGlb({ prefix: "" }));
  const plain = (await importYarn(store, project.id, tmp, "Plain bones.glb")).yarn;
  assert.ok((await wide(plain.id, cleanPose("t-pose"))).ratio > stand.ratio * 1.6, "bones named without mixamorig: pose the same");
});

test("a model with no rig is drawn as it is, and says it could not be posed", async () => {
  writeFileSync(tmp, makeGlb({ rig: false, color: "#3a7be0" }));
  const stiff = (await importYarn(store, project.id, tmp, "Statue.glb")).yarn;
  const { views, problems } = await viewModel(store, stiff.id, { views: ["front"], size: 256, pose: cleanPose("wave"), renderer });
  assert.equal(views.length, 1);
  assert.match(problems.join(" "), /it has no rig, so it cannot be posed/);
});
