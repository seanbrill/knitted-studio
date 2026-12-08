// Drawings in motion (December plan, phase 10b) in a REAL browser, at set times: draw-on draws
// each line in and then its fill, and morph changes one drawing into another, both set by the
// pattern's clock like every other clip. And an icon set reads at 16, 24 and 48.

import assert from "node:assert/strict";
import test, { after } from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { activeSwatch, morphPlan, openStore } from "@knitted/core/node";
import { pageFor } from "@knitted/render";
import { openRenderer } from "@knitted/engine";

const dir = mkdtempSync(join(tmpdir(), "knitted-drawing-"));
const store = openStore(join(dir, "k.db"));
const renderer = await openRenderer();
after(async () => { await renderer.close(); });
const project = store.createProject({ name: "Drawings", starter: "blank" });
const swatch = activeSwatch(store, project.id);
const SIZE = { name: "T", w: 400, h: 400 };

const BADGE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path id="arc" d="M10 80C30 20 70 20 90 80" fill="none" stroke="#1c1b1a" stroke-width="6"/><circle id="dot" cx="50" cy="70" r="14" fill="#df5a0f"/></svg>';
const STAR = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path id="shape" d="M50 5L61 38L95 38L67 58L78 92L50 71L22 92L33 58L5 38L39 38Z" fill="#df5a0f"/></svg>';
const RING = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle id="shape" cx="12" cy="12" r="10" fill="#2b4c7e"/></svg>';
const files = { "yn_badge": BADGE, "yn_star": STAR, "yn_ring": RING };
const yarn = (id) => (files[id] ? { url: `data:image/svg+xml;utf8,${encodeURIComponent(files[id])}`, kind: "image", mime: "image/svg+xml", width: 100, height: 100, meta: {} } : undefined);

const pic = { id: "d", kind: "image", x: 0, y: 0, w: 1, h: 1, locked: false, yarnId: "yn_badge", style: { fit: "contain" } };
const pat = (stitches, motion) => ({ id: "p", projectId: project.id, name: "M", size: SIZE, durationMs: 3000, version: 1, updatedAt: "", stitches, motion, background: "#ffffff" });

async function at(pattern, ctx, times, evalFn) {
  const file = join(dir, `p${Math.random()}.html`);
  writeFileSync(file, pageFor(pattern, { swatch, mode: "render", yarn, ...ctx }));
  const page = await renderer.newPage({ width: SIZE.w, height: SIZE.h });
  try {
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(() => window.__stage.ready());
    const out = [];
    for (const t of times) {
      await page.evaluate((x) => window.__stage.seek(x), t);
      out.push({ v: evalFn ? await page.evaluate(evalFn) : null, png: await page.screenshot() });
    }
    return out;
  } finally { await page.close(); }
}
/** How much of the picture is not white. */
const inked = async (png) => {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  let n = 0;
  for (let i = 0; i < data.length; i += info.channels) if (data[i] + data[i + 1] + data[i + 2] < 700) n++;
  return n / (info.width * info.height);
};

test("draw-on: nothing before it starts, the line drawn in first, the fill behind it, all of it after", async () => {
  const m = { tracks: { d: [{ id: "c", preset: "draw-on", startMs: 500, endMs: 1500, ease: "linear" }] } };
  const read = () => [...document.querySelectorAll("svg.kn-drawing [data-el]")].map((el) => { const cs = getComputedStyle(el); return [el.dataset.el, Number(cs.strokeDashoffset.replace("px", "")), Number(cs.fillOpacity)]; });
  const [before, early, done] = await at(pat([pic], m), { drawing: (id) => files[id] }, [0, 800, 2000], read);
  assert.deepEqual(before.v.map((r) => r[0]), ["arc", "dot"], "drawn on the page itself, by its parts' ids");
  assert.ok(before.v.every(([, off, fo]) => off > 1 && fo === 0), JSON.stringify(before.v));
  assert.ok(await inked(before.png) < 0.001, "nothing shows before it starts");
  const [arcEarly, dotEarly] = early.v;
  assert.ok(arcEarly[1] < 1 && arcEarly[1] > 0, `the line is part drawn: ${arcEarly}`);
  assert.equal(dotEarly[2], 0, "the circle's fill waits for its outline");
  assert.ok(done.v.every(([, off, fo]) => off === 0 && fo === 1), JSON.stringify(done.v));
  const full = await inked(done.png);
  assert.ok(full > 0.02, `all of it shows after: ${full}`);
  assert.ok(await inked(early.png) < full, "less shows part way");
  // The same moment twice is the same picture: the clock is set, not played.
  const again = await at(pat([pic], m), { drawing: (id) => files[id] }, [800], null);
  assert.ok(Buffer.compare(again[0].png, early.png) === 0);
});

test("draw-on without the drawing to hand shows it as a picture that fades in, never not at all", async () => {
  const m = { tracks: { d: [{ id: "c", preset: "draw-on", startMs: 0, endMs: 1000, ease: "linear" }] } };
  const [mid, end] = await at(pat([pic], m), {}, [500, 1500], () => [!!document.querySelector("svg.kn-drawing"), getComputedStyle(document.querySelector('[data-stitch-id="d"] .media')).opacity]);
  assert.deepEqual(mid.v, [false, "0.5"]);
  assert.deepEqual(end.v, [false, "1"]);
  // A morph without its plan fades into the other drawing: the right picture after, either way.
  const mm = { tracks: { d: [{ id: "c", preset: "morph", to: "yn_ring", startMs: 0, endMs: 1000, ease: "linear" }] } };
  const [half, after_] = await at(pat([{ ...pic, yarnId: "yn_star" }], mm), {}, [500, 1500], () => [...document.querySelectorAll('[data-stitch-id="d"] .media img')].map((i) => getComputedStyle(i).opacity));
  assert.deepEqual(half.v, ["0.5", "0.5"]);
  assert.deepEqual(after_.v, ["0", "1"]);
});

test("morph: the star becomes the ring, its colour with it, eased by its clip, and holds at both ends", async () => {
  const plan = morphPlan(STAR, RING);
  const m = { tracks: { d: [{ id: "c", preset: "morph", to: "yn_ring", startMs: 1000, endMs: 2000, ease: "ease-in-out" }] } };
  const read = () => { const el = document.querySelector("svg.kn-drawing [data-el]"); const cs = getComputedStyle(el); return [el.dataset.el, cs.d, cs.fill]; };
  const shots = await at(pat([{ ...pic, yarnId: "yn_star" }], m), { morph: (a, b) => (a === "yn_star" && b === "yn_ring" ? plan : undefined) }, [0, 1000, 1500, 2000, 2900], read);
  const [start, edge, mid, end, held] = shots.map((s) => s.v);
  assert.equal(start[0], "shape", "matched by id");
  const nums = (d) => (d.match(/-?\d*\.?\d+/g) ?? []).map(Number);
  const close = (a, b) => nums(a).every((v, i) => Math.abs(v - nums(b)[i]) < 0.05);
  assert.ok(close(start[1], `path("${plan.parts[0].frames[0]}")`), "a star until it starts");
  assert.equal(start[1], edge[1]);
  assert.ok(close(end[1], `path("${plan.parts[0].frames.at(-1)}")`), "the ring at its end");
  assert.equal(end[1], held[1], "and a ring after");
  assert.ok(!close(mid[1], start[1]) && !close(mid[1], end[1]), "between the two half way");
  assert.equal(start[2], "rgb(223, 90, 15)");
  assert.equal(end[2], "rgb(43, 76, 126)");
  const [a, b] = [await inked(shots[0].png), await inked(shots[3].png)];
  assert.ok(a > 0.05 && b > 0.05, `both ends drawn: ${a}, ${b}`);
});

test("an icon set reads at 16, 24 and 48: strokes on whole pixels at 24 and 48, and some ink at 16", async () => {
  const icon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#1c1b1a" stroke-width="2" stroke-linecap="round"><path d="M4 12L20 12"/></svg>';
  for (const size of [16, 24, 48]) {
    const { data, info } = await sharp(Buffer.from(icon), { density: (72 * size) / 24 }).resize(size, size).flatten({ background: "#ffffff" }).raw().toBuffer({ resolveWithObject: true });
    const row = (y) => data[(y * info.width + Math.round(size / 2)) * info.channels];
    const dark = Array.from({ length: size }, (_, y) => row(y)).filter((v) => v < 128).length;
    assert.ok(dark > 0, `ink at ${size}`);
    if (size === 24 || size === 48) {
      const soft = Array.from({ length: size }, (_, y) => row(y)).filter((v) => v > 40 && v < 215).length;
      assert.equal(soft, 0, `no soft rows at ${size}`);
      assert.equal(dark, size / 12, `a line ${size / 12} pixels thick at ${size}`);
    }
  }
});

test("drawn on, then becoming another: both play on the same shapes, one after the other", async () => {
  const plan = morphPlan(STAR, RING);
  const m = { tracks: { d: [{ id: "a", preset: "draw-on", startMs: 0, endMs: 1000, ease: "linear" }, { id: "b", preset: "morph", to: "yn_ring", startMs: 1200, endMs: 2000, ease: "linear" }] } };
  const read = () => { const el = document.querySelector("svg.kn-drawing [data-el]"); const cs = getComputedStyle(el); return [Number(cs.strokeDashoffset.replace("px", "")), Number(cs.fillOpacity), cs.fill, el.getAnimations().length]; };
  const [start, drawnIn, end] = (await at(pat([{ ...pic, yarnId: "yn_star" }], m), { morph: (a, b) => (a === "yn_star" && b === "yn_ring" ? plan : undefined) }, [0, 1100, 2500], read)).map((x) => x.v);
  assert.ok(start[0] > 1 && start[1] === 0, `nothing at the start: ${start}`);
  assert.equal(start[3], 2, "two animations on the one shape");
  assert.deepEqual(drawnIn.slice(0, 3), [0, 1, "rgb(223, 90, 15)"], "drawn in, still the star's colour");
  assert.deepEqual(end.slice(0, 3), [0, 1, "rgb(43, 76, 126)"], "and then the ring's");
});
