// 3D models in Yarn (December plan, phase 11b): a .glb read for what it holds, kept with its
// triangles, clips and rig, and refused in words when it would load files from elsewhere.

import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { importYarn, listYarn, openStore, setYarnThumb, uploadTempPath, yarnThumbPath } from "../src/node.ts";
import { modelFacts, modelWords, readModelJson } from "../src/glb-pure.ts";
import { makeGlb, makeOutsideGltf } from "./fixtures/glb.mjs";

const dir = mkdtempSync(join(tmpdir(), "knitted-glb-"));
const store = openStore(join(dir, "k.db"));
const project = store.createProject({ name: "Models", starter: "social" });
async function imp(name, data, opts) {
  const tmp = uploadTempPath(store, project.id);
  mkdirSync(join(tmp, ".."), { recursive: true });
  writeFileSync(tmp, data);
  return importYarn(store, project.id, tmp, name, opts);
}

test("a rigged figure's facts: triangles, Mixamo's bones whatever their prefix, and its clips by name", () => {
  const f = modelFacts(makeGlb({ clips: ["Wave", ""] }));
  assert.equal(f.triangles, 11 * 12);
  assert.equal(f.bones, 11);
  assert.equal(f.rigged, true);
  assert.equal(f.skeleton, "mixamo");
  assert.deepEqual(f.clips, ["Wave", "Clip 2"]);
  assert.ok(f.boneNames.includes("mixamorig:LeftForeArm"));
  assert.equal(modelFacts(makeGlb({ prefix: "Armature|mixamorig_" })).skeleton, "mixamo");
  assert.equal(modelFacts(makeGlb({ prefix: "" })).skeleton, "mixamo");
  assert.equal(modelFacts(makeGlb({ bones: ["Hips", "Spine", "Head"] })).skeleton, "other", "too few of Mixamo's bones");
  const plain = modelFacts(makeGlb({ rig: false }));
  assert.deepEqual([plain.rigged, plain.bones, plain.skeleton], [false, 0, null]);
  assert.equal(modelWords(f), "132 triangles, rigged, 2 clips");
  assert.equal(modelWords({ triangles: 1_250_000, rigged: false, clips: [] }), "1.3 million triangles");
});

test("what is not a model knitted can keep is refused in words", () => {
  assert.throws(() => modelFacts(makeOutsideGltf()), /loads 2 files from elsewhere \(figure\.bin, skin\.png\)\. Export it as one \.glb/);
  const v1 = makeGlb(); v1.writeUInt32LE(1, 4);
  assert.throws(() => readModelJson(v1), /glTF 1 file\. knitted reads glTF 2\.0/);
  assert.throws(() => readModelJson(Buffer.from("not a model")), /not a 3D model knitted can read/);
  const draco = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, extensionsRequired: ["KHR_draco_mesh_compression", "EXT_foo"] }));
  assert.throws(() => modelFacts(draco), /needs EXT_foo, which knitted's 3D runtime does not read/);
  assert.equal(modelFacts(Buffer.from(JSON.stringify({ asset: { version: "2.0" } }))).triangles, 0);
});

test("a .glb in Yarn is a 3D model with its facts; a thumbnail is kept once the engine has drawn it", async () => {
  const r = await imp("Bean.glb", makeGlb({ clips: ["Wave"] }));
  assert.equal(r.yarn.kind, "model");
  assert.equal(r.yarn.mime, "model/gltf-binary");
  assert.deepEqual(r.yarn.meta.model, { triangles: 132, clips: ["Wave"], bones: 11, rigged: true, skeleton: "mixamo" });
  assert.equal(r.yarn.meta.thumb, undefined);
  assert.deepEqual(listYarn(store, project.id, { kind: "model" }).map((y) => y.name), ["Bean"]);

  const picture = await sharp({ create: { width: 400, height: 400, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: await sharp({ create: { width: 100, height: 200, channels: 4, background: "#e85d2a" } }).png().toBuffer(), left: 150, top: 100 }]).png().toBuffer();
  const y = await setYarnThumb(store, r.yarn.id, picture);
  assert.equal(y.meta.thumb, `${y.id}.webp`);
  assert.deepEqual(y.meta.model, r.yarn.meta.model, "its facts are kept");
  const m = await sharp(yarnThumbPath(store, y)).metadata();
  assert.deepEqual([m.width, m.height, m.hasAlpha], [168, 320, true], "trimmed to the model, with a margin");

  await assert.rejects(imp("Outside.gltf", makeOutsideGltf()), /from elsewhere/);
  await assert.rejects(imp("Big.glb", makeGlb(), { maxBytes: 10 }), /The limit is/);
  // Replaced only by another model.
  await assert.rejects(imp("Bean.png", await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } }).png().toBuffer(), { replaceId: r.yarn.id }), /Bean is a 3D model, and that is a picture/);
});
