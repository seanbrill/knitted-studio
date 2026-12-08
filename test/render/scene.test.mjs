// 3D scenes through the REAL knitting browser (phase 9a): every preset draws, the same pixels
// twice, with nothing for the checks to say; and a scene knits to a video whose frames are set,
// not waited for.

import assert from "node:assert/strict";
import test, { after } from "node:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { activeSwatch, createPart, importYarn, knitPath, openStore, updateSwatch } from "@knitted/core/node";
import { SCENE_PRESETS, sceneChecks, sceneDuration, sceneFromPreset } from "@knitted/core";
import { openRenderer, renderPreview, runKnit, viewScene } from "@knitted/engine";

const dir = mkdtempSync(join(tmpdir(), "knitted-scene-"));
const store = openStore(join(dir, "k.db"));
const renderer = await openRenderer();
after(async () => { await renderer.close(); });
const project = store.createProject({ name: "Scenes", starter: "social" });
const upload = (from) => { const to = join(dir, `up-${Math.random().toString(36).slice(2)}.png`); copyFileSync(from, to); return to; };
const picture = (await importYarn(store, project.id, upload(new URL("../../apps/site/public/og.png", import.meta.url).pathname), "og.png")).yarn;
const logo = (await importYarn(store, project.id, upload(new URL("../../apps/studio/build/icon.png", import.meta.url).pathname), "icon.png")).yarn;
updateSwatch(store, activeSwatch(store, project.id).id, { logos: [{ yarnId: logo.id, use: "full" }] });
const sha = (b) => createHash("sha256").update(b).digest("hex");

function sceneOf(id) {
  const p = SCENE_PRESETS.find((x) => x.id === id);
  return sceneFromPreset(id, Object.fromEntries(p.slots.map((s) => [s, s === "title" ? "Warm scarves" : `yarn:${picture.id}`])));
}
function patternWith(part, durationMs) {
  const p = store.createPattern(project.id, { name: part.name, size: { name: "Test", w: 432, h: 540 }, stitches: [
    { id: "scene", kind: "part", slot: "scene", x: 0, y: 0, w: 1, h: 1, locked: false, partId: part.id, partVersion: part.version, overrides: {}, partSlots: part.slots },
  ] });
  store.apply(p.id, { type: "setMeta", durationMs }, "human");
  return store.getPattern(p.id);
}

test("every preset draws in the brand, the same pixels twice, and nothing for the checks to say", async () => {
  for (const p of SCENE_PRESETS) {
    const part = createPart(store, project.id, { name: p.name, kind: "scene", scene: sceneOf(p.id), aspect: 0.8 });
    const v = await viewScene(store, part.id, { width: 432, samples: 9, renderer });
    assert.deepEqual(sceneChecks(part.scene, v.samples, { triangles: v.triangles, problems: v.problems }).filter((c) => !/^Nothing moves: it is a still/.test(c)), [], `${p.id} as drawn`);
    assert.ok(v.triangles > 0 && v.triangles < 1_000_000, `${p.id}: ${v.triangles} triangles`);
    const pat = patternWith(part, Math.max(sceneDuration(part.scene), 1));
    const mid = Math.round(sceneDuration(part.scene) / 2);
    const a = await renderPreview(store, pat.id, { timeMs: mid, renderer }), b = await renderPreview(store, pat.id, { timeMs: mid, renderer });
    assert.equal(sha(a), sha(b), `${p.id}: drawn twice, the same`);
    // Something was drawn: not the background alone.
    const { data } = await sharp(a).resize(54, 68).raw().toBuffer({ resolveWithObject: true });
    const first = data.subarray(0, 3);
    let differ = 0; for (let i = 0; i < data.length; i += 3) if (Math.abs(data[i] - first[0]) + Math.abs(data[i + 1] - first[1]) + Math.abs(data[i + 2] - first[2]) > 30) differ++;
    assert.ok(differ > 54 * 68 * 0.02, `${p.id}: ${differ} pixels differ from the background`);
  }
});

test("a scene knits to a video: 2 seconds is 60 frames, each the same on a second run, and it moves", async () => {
  const part = createPart(store, project.id, { name: "Title video", kind: "scene", scene: sceneOf("exploding-title"), aspect: 0.8 });
  const pat = patternWith(part, 2000);
  const knit = async () => {
    const job = store.createJob("knit", project.id, {});
    return (await runKnit(store, { jobId: job.id, projectId: project.id, patternId: pat.id, params: { reuse: false }, renderer })).knits[0];
  };
  const started = Date.now();
  const a = await knit();
  const took = Date.now() - started;
  const b = await knit();
  const fa = knitPath(store, a);
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames", "-of", "json", fa]).toString()).streams[0];
  assert.equal(Number(probe.nb_read_frames), 60);
  const md5 = (f) => execFileSync("ffmpeg", ["-v", "error", "-i", f, "-f", "framemd5", "-"]).toString().split("\n").filter((l) => /^0,/.test(l)).map((l) => l.split(",").pop().trim());
  const frames = md5(fa);
  assert.deepEqual(frames, md5(knitPath(store, b)), "every frame the same: the scene's clock is set by the pattern's");
  assert.notEqual(frames[0], frames[30], "the title assembles");
  // Settled once its clip ends (on stills: a video's frames are compressed each its own way).
  assert.equal(sha(await renderPreview(store, pat.id, { timeMs: 1500, renderer })), sha(await renderPreview(store, pat.id, { timeMs: 1950, renderer })), "and has settled once its clip ends");
  assert.ok(took < 60_000, `knitted in ${took} ms`);
});
