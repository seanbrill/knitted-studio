// A design sheet drawn as a picture in a REAL browser: a sheet far bigger than any window is
// drawn in tiles, and every frame shows in the picture, to the far bottom corner. A whole sheet
// of 13,000 by 24,000 once came out as a blank picture of a few kilobytes.

import assert from "node:assert/strict";
import test, { after } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { createDesign, getDesign, openStore } from "@knitted/core/node";
import { openRenderer, renderDesign } from "@knitted/engine";

const store = openStore(join(mkdtempSync(join(tmpdir(), "knitted-designr-")), "k.db"));
const renderer = await openRenderer();
// The board's pictures are drawn in a browser of their own, shared and closed a minute after: closed here.
after(async () => { await renderer.close(); await globalThis.__knittedSheetRenderer?.opening?.then((r) => r.close()).catch(() => {}); });
const project = store.createProject({ name: "Design render", starter: "blank" });

// Twelve frames, each one solid colour of its own, in three sections of four, each 6,000 tall.
const colours = Array.from({ length: 12 }, (_, i) => {
  const c = [(i * 67) % 256, (40 + i * 97) % 256, (200 - i * 53 + 512) % 256];
  return { hex: `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`, rgb: c };
});

test("a sheet bigger than the browser draws is drawn in tiles, every frame to the far corner", async () => {
  const ops = [];
  for (let s = 0; s < 3; s++) {
    ops.push({ op: "addSection", name: `Section ${s + 1}` });
    for (let f = 0; f < 4; f++) {
      const c = colours[s * 4 + f];
      ops.push({ op: "setFrame", section: `Section ${s + 1}`, name: `Frame ${s * 4 + f + 1}`, width: 1440, height: 6000, html: "<main></main>", css: `html,body,main{margin:0;height:100%;background:${c.hex}}` });
    }
  }
  const d = createDesign(store, project.id, { name: "Huge", start: "blank", ops });
  const png = await renderDesign(store, d.id, { renderer });
  const { data, info } = await sharp(png, { limitInputPixels: false }).raw().toBuffer({ resolveWithObject: true });
  // Taller than 16,000 at full size, so drawn smaller: the long side is 16,000.
  assert.ok(Math.max(info.width, info.height) <= 16_000 && Math.max(info.width, info.height) > 15_000, `${info.width}x${info.height}`);
  assert.ok(info.width > 4096 && info.height > 4096, "more than one tile across and down");
  // The board at full size: four frames, the gaps between them, the board's padding and the section's.
  const scale = info.width / (4 * 1440 + 3 * 64 + 2 * 80 + 2 * 56);
  const each = 1440 * 6000 * scale * scale;
  const counts = new Array(12).fill(0);
  for (let i = 0; i < data.length; i += info.channels) {
    for (let k = 0; k < 12; k++) {
      const c = colours[k].rgb;
      if (Math.abs(data[i] - c[0]) <= 2 && Math.abs(data[i + 1] - c[1]) <= 2 && Math.abs(data[i + 2] - c[2]) <= 2) { counts[k]++; break; }
    }
  }
  counts.forEach((n, k) => assert.ok(n > each * 0.9, `Frame ${k + 1} shows ${Math.round((100 * n) / each)}% of itself`));
});

test("a frame shows a picture from the Brief's reference as well as from Yarn: the page as it is, beside a new design of it", async () => {
  const { importYarn } = await import("@knitted/core/node");
  const dir = mkdtempSync(join(tmpdir(), "knitted-designref-"));
  const pic = async (name, rgb) => { const f = join(dir, `${name}.png`); await sharp({ create: { width: 200, height: 100, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toFile(f); return f; };
  const ref = (await importYarn(store, project.id, await pic("today", [20, 160, 60]), "today.png", { shelf: "reference" })).yarn;
  const own = (await importYarn(store, project.id, await pic("photo", [30, 60, 200]), "photo.png")).yarn;
  assert.equal(ref.shelf, "reference");
  const d = createDesign(store, project.id, { name: "Pictures", start: "blank", ops: [{ op: "setFrame", section: "Pages", name: "Both", width: 400, height: 200,
    html: `<img src="yarn:${ref.id}" alt="today"><img src="yarn:${own.id}" alt="a photo">`, css: "html,body{margin:0;display:flex}img{display:block;width:200px;height:200px}" }] });
  const frameId = d.sections[0].frames[0].id;
  const png = await renderDesign(store, d.id, { frameId, renderer });
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => { const i = (Math.round(y * info.height) * info.width + Math.round(x * info.width)) * info.channels; return [data[i], data[i + 1], data[i + 2]]; };
  const [left, right] = [at(0.25, 0.5), at(0.75, 0.5)];
  assert.ok(left[1] > 130 && left[0] < 60 && left[2] < 90, `the reference picture, green, not the grey stand-in: ${left}`);
  assert.ok(right[2] > 170 && right[0] < 70, `the Yarn picture, blue: ${right}`);
});

test("a pattern and a Yarn picture on a sheet are drawn as they are, by the renderer the editor uses, and a pin on the pattern names its stitch", async () => {
  const { changeDesign, importYarn, addComment } = await import("@knitted/core/node");
  const { lookAtComment } = await import("@knitted/engine");
  const post = store.createPattern(project.id, { name: "Launch post", size: { name: "Instagram post", w: 1080, h: 1350 }, stitches: [
    { id: "bg", kind: "shape", x: 0, y: 0, w: 1, h: 1, locked: false, style: { background: "#204060" } },
    { id: "head", kind: "text", slot: "headline", x: 0.1, y: 0.1, w: 0.8, h: 0.2, locked: false, content: "Spring sale" },
  ] });
  const dir = mkdtempSync(join(tmpdir(), "knitted-pieces-"));
  await sharp({ create: { width: 600, height: 400, channels: 3, background: "#c03020" } }).png().toFile(join(dir, "red.png"));
  const red = (await importYarn(store, project.id, join(dir, "red.png"), "red.png")).yarn;
  const d = createDesign(store, project.id, { name: "Campaign", start: "blank" });
  const made = changeDesign(store, d.id, [{ op: "addPiece", section: "Pages", kind: "pattern", id: post.id, width: 540 }, { op: "addPiece", section: "Pages", kind: "yarn", id: red.id }]).made.frames;

  // Each on its own: the pattern at the width it is drawn, in its own shape; the picture as it is.
  const share = async (png, [r, g, b]) => {
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    let n = 0; for (let i = 0; i < data.length; i += info.channels) if (Math.abs(data[i] - r) <= 6 && Math.abs(data[i + 1] - g) <= 6 && Math.abs(data[i + 2] - b) <= 6) n++;
    return { share: n / (info.width * info.height), w: info.width, h: info.height };
  };
  const pat = await share(await renderDesign(store, d.id, { frameId: made[0], renderer }), [0x20, 0x40, 0x60]);
  assert.deepEqual([pat.w, pat.h], [540, 675]);
  assert.ok(pat.share > 0.6, `the pattern's own colour fills it: ${Math.round(pat.share * 100)}%`);
  const pic = await share(await renderDesign(store, d.id, { frameId: made[1], renderer }), [0xc0, 0x30, 0x20]);
  assert.deepEqual([pic.w, pic.h], [600, 400]);
  assert.ok(pic.share > 0.95, `the picture: ${Math.round(pic.share * 100)}%`);
  // On the whole sheet, both, beside each other.
  const sheet = await sharp(await renderDesign(store, d.id, { renderer })).metadata();
  assert.ok(sheet.width > 540 + 600 && sheet.height > 675, `${sheet.width}x${sheet.height}`);

  // A pin on the pattern is about the pattern: the stitches under it, top first.
  const c = addComment(store, { designId: d.id, frameId: made[0], x: 0.5, y: 0.2, text: "Bigger" });
  const seen = await lookAtComment(store, c.id, { renderer });
  assert.equal(seen.patternId, post.id);
  assert.deepEqual(seen.piece, { kind: "pattern", id: post.id, name: "Launch post" });
  assert.deepEqual(seen.under.map((u) => u.stitchId), ["head", "bg"]);

  // Shown as a Story, it is laid out at that size: a Story's shape, still the pattern's own colour.
  changeDesign(store, d.id, [{ op: "setFrame", section: "Pages", frameId: made[0], size: "Story" }]);
  const story = await share(await renderDesign(store, d.id, { frameId: made[0], renderer }), [0x20, 0x40, 0x60]);
  assert.deepEqual([story.w, story.h], [540, 960]);
  assert.ok(story.share > 0.6, `laid out at a Story's size: ${Math.round(story.share * 100)}%`);
  // A pin low on the Story is on the background: the headline is a fifth of a taller frame now.
  const low = addComment(store, { designId: d.id, frameId: made[0], x: 0.5, y: 0.6, text: "Something here" });
  assert.deepEqual((await lookAtComment(store, low.id, { renderer })).under.map((u) => u.stitchId), ["bg"]);
  assert.equal(store.getPattern(post.id).size.h, 1350, "the pattern keeps its own size");
});

/** How many pixels of a picture are each of these colours, give or take `near`. */
async function colourCounts(png, rgbs, near = 10) {
  const { data, info } = await sharp(png, { limitInputPixels: false }).raw().toBuffer({ resolveWithObject: true });
  const counts = new Array(rgbs.length).fill(0);
  for (let i = 0; i < data.length; i += info.channels) {
    for (let k = 0; k < rgbs.length; k++) {
      const c = rgbs[k];
      if (Math.abs(data[i] - c[0]) <= near && Math.abs(data[i + 1] - c[1]) <= near && Math.abs(data[i + 2] - c[2]) <= near) { counts[k]++; break; }
    }
  }
  return { counts, info };
}
/** Colours far enough apart to tell from each other, and from the board. */
const spread = (n) => Array.from({ length: n }, (_, i) => [30 + 60 * (i % 4), 30 + 60 * (Math.floor(i / 4) % 4), 30 + 70 * (Math.floor(i / 16) % 4)]);
const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

test("frames of one sheet drawn at the same moment each come back as the frame asked for", async () => {
  // Once, two drawings in the same millisecond shared a page file, and one came back as the other's frame.
  const rgbs = spread(8);
  const d = createDesign(store, project.id, { name: "At once", start: "blank", ops: rgbs.map((c, i) => ({ op: "setFrame", section: "Pages", name: `Solid ${i + 1}`, width: 400, height: 300, html: "<main></main>", css: `html,body,main{margin:0;height:100%;background:${hex(c)}}` })) });
  const ids = d.sections[0].frames.map((f) => f.id);
  const pngs = await Promise.all(ids.map((frameId) => renderDesign(store, d.id, { frameId, renderer })));
  for (const [k, png] of pngs.entries()) {
    const { counts, info } = await colourCounts(png, rgbs, 2);
    assert.ok(counts[k] > 0.98 * info.width * info.height, `${ids[k]} came back as ${counts.map((n, j) => (n ? `${ids[j]}: ${n}` : "")).filter(Boolean).join(", ")}`);
  }
});

test("a model's view of a big sheet is drawn from the frames' kept pictures, in one shot, every frame in it", async () => {
  const { readdirSync } = await import("node:fs");
  // Forty desktop screens, each its own colour, in four sections of ten.
  const rgbs = spread(40);
  const ops = [];
  for (let s = 0; s < 4; s++) {
    ops.push({ op: "addSection", name: `Part ${s + 1}` });
    for (let f = 0; f < 10; f++) ops.push({ op: "setFrame", section: `Part ${s + 1}`, name: `Screen ${s * 10 + f + 1}`, width: 1440, height: 900, html: "<main></main>", css: `html,body,main{margin:0;height:100%;background:${hex(rgbs[s * 10 + f])}}` });
  }
  const d = createDesign(store, project.id, { name: "Big", start: "blank", ops });
  const png = await renderDesign(store, d.id, { renderer, model: true });
  const { counts, info } = await colourCounts(png, rgbs);
  assert.ok(Math.max(info.width, info.height) <= 4096, `one shot, no tiles to stitch: ${info.width}x${info.height}`);
  // The board: ten screens and the gaps between them, and the section's padding and the margin round it.
  const scale = info.width / (10 * 1440 + 9 * 80 + 2 * 80 + 2 * 96);
  const each = 1440 * 900 * scale * scale;
  counts.forEach((n, k) => assert.ok(n > each * 0.85, `Screen ${k + 1} shows ${Math.round((100 * n) / each)}% of itself`));
  // From the pictures the board keeps: one for each frame.
  const kept = readdirSync(join(store.paths.cacheDir, "sheets", d.id)).filter((f) => f.endsWith(".webp"));
  assert.equal(kept.length, 40);
  // A small sheet is still drawn live, for the detail.
  const small = createDesign(store, project.id, { name: "Small", start: "blank", ops: [{ op: "setFrame", section: "Pages", name: "One", width: 1440, height: 900, html: "<main></main>", css: "main{height:100%}" }] });
  await renderDesign(store, small.id, { renderer, model: true });
  assert.equal(readdirSync(join(store.paths.cacheDir, "sheets")).includes(small.id), false);
});

test("a frame drawn for a model is measured too: how tall it is, what reaches past its edge, and boxes that paint but have no size", async () => {
  const html = '<main class="page"><div class="grid"><div class="chip"></div><div class="chip"></div></div><p class="wide">Too wide</p><p>Words</p></main>';
  const css = ".page{padding:20px}.chip{background:var(--color-primary)}.wide{width:900px}";
  const d = createDesign(store, project.id, { name: "Measured", start: "blank", ops: [{ op: "setFrame", section: "s1", name: "Broken", width: 600, html, css }, { op: "setFrame", section: "s1", name: "Short", width: 600, height: 200, html: '<div style="height:500px;background:#123">Tall</div>', css: "" }] });
  const [broken, short] = d.sections[0].frames.map((f) => f.id);
  let m = {};
  await renderDesign(store, d.id, { frameId: broken, renderer, checks: (x) => { m = x; } });
  assert.equal(m[broken].width, 600);
  assert.ok(m[broken].height > 40 && m[broken].height < 400, `as tall as what is in it: ${m[broken].height}`);
  assert.deepEqual(m[broken].flat, [["div.chip", 2]], "a coloured box with nothing in it and no height is not seen");
  assert.deepEqual(m[broken].wide.map(([k]) => k), ["p.wide"]);
  assert.ok(m[broken].wide[0][1] >= 900);
  assert.equal(m[broken].empty, false);
  await renderDesign(store, d.id, { frameId: short, renderer, checks: (x) => { m = x; } });
  assert.equal(m[short].fixed, 200);
  assert.ok(m[short].height >= 500, "what is in it reaches past its fixed height");
});

test("a page made of layers, every kind of layer in it, drawn at 1440, 834 and 390: as tall each time, nothing past its edge, and a row stacked on a phone", async () => {
  const layers = [
    { stack: "row", name: "Header", tag: "header", width: "page", pad: [4, 0], justify: "between", align: "center", children: [{ image: "yarn:logo", alt: "Brand", width: 140 }, { stack: "row", name: "Nav", tag: "nav", gap: 5, children: [{ button: "Shop", variant: "link" }, { button: "About", variant: "link" }] }, { button: "Get started", icon: "arrow-right" }] },
    { stack: "row", name: "Hero", width: "page", pad: [9, 0], gap: 8, align: "center", fill: "primary/8", children: [
      { stack: "column", name: "Words", width: "fill", gap: 5, children: [{ text: "New this season", style: "eyebrow", color: "primary" }, { text: "Coffee roasted on Tuesday, in your cup by Friday", style: "display" }, { text: "Small batches, shipped the day they are roasted, from a team of six in **Portland**.", style: "lead" }, { stack: "row", name: "Actions", gap: 3, children: [{ button: "Order now" }, { button: "How it works", variant: "secondary" }] }] },
      { image: "yarn:logo", alt: "A bag of coffee", ratio: "4:3", radius: "lg" },
    ] },
    { grid: 3, name: "Features", width: "page", gap: 6, children: ["Fresh", "Fair", "Fast"].map((w) => ({ stack: "column", name: w, gap: 3, pad: 6, radius: "md", border: "neutral", children: [{ icon: "leaf", color: "primary", size: "lg" }, { text: w, style: "h3" }, { text: `Why ${w.toLowerCase()} matters to a cup of coffee, in a sentence or two.`, style: "body" }] })) },
    { stack: "column", name: "Signup", width: "page", pad: [8, 0], gap: 4, children: [{ text: "Stay in the loop", style: "h2" }, { divider: true }, { field: "email", label: "Email", placeholder: "you@example.com" }, { field: "checkbox", label: "Send me the roast schedule" }, { field: "select", label: "Roast", options: ["Light", "Medium", "Dark"] }, { spacer: 4 }, { button: "Sign up" }] },
    { stack: "column", name: "Quote", width: "page", pad: [8, 0], fill: "text", children: [{ text: "The best coffee I have had by post.", style: "quote" }, { text: "A customer", style: "small" }] },
  ];
  const d = createDesign(store, project.id, { name: "Layers", start: "blank", ops: [{ op: "addPage", section: "s1", name: "Home", layers }, { op: "addVersion", frameId: "Home", width: 834 }] });
  const [home, tablet, phone] = d.sections[0].frames;
  assert.deepEqual([home.width, tablet.width, phone.width], [1440, 834, 390]);
  for (const f of [home, tablet, phone]) {
    const heights = [];
    for (let i = 0; i < 2; i++) {
      let m = {};
      await renderDesign(store, d.id, { frameId: f.id, renderer, checks: (x) => { m = x; } });
      heights.push(m[f.id].height);
      assert.deepEqual(m[f.id].wide, [], `${f.name}: nothing past its right edge`);
      assert.deepEqual(m[f.id].flat, [], `${f.name}: nothing painted with no size`);
      assert.equal(m[f.id].empty, false);
    }
    assert.equal(heights[0], heights[1], `${f.name} is as tall each time it is drawn`);
    assert.ok(heights[0] > 1200, `${f.name}: the whole page, ${heights[0]} tall`);
  }
  // The hero's words and picture sit side by side on a computer and one above the other on a phone,
  // and the three features are one under another. (Its height says little: the picture shrinks too.)
  const code = getDesign(store, d.id).sections[0].frames;
  for (const [f, side] of [[home, true], [phone, false]]) {
    const { html, css } = code.find((x) => x.id === f.id);
    const page = await renderer.newPage({ width: f.width, height: 900 });
    await page.setContent(`<style>${css}</style>${html}`);
    const at = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("[data-k]")].filter((e) => /^(Hero|Features)\/[^/]+$/.test(e.dataset.k)).map((e) => { const r = e.getBoundingClientRect(); return [e.dataset.k, [Math.round(r.x), Math.round(r.y)]]; })));
    await page.close();
    const [words, picture] = Object.keys(at).filter((k) => k.startsWith("Hero/")).map((k) => at[k]);
    const cards = Object.keys(at).filter((k) => k.startsWith("Features/")).map((k) => at[k]);
    assert.equal(cards.length, 3);
    if (side) {
      assert.ok(picture[0] > words[0], `${f.name}: the picture beside the words`);
      assert.ok(cards[1][0] > cards[0][0] && cards[2][0] > cards[1][0], `${f.name}: the features in a row`);
    } else {
      assert.ok(picture[0] === words[0] && picture[1] > words[1], `${f.name}: the picture under the words, ${JSON.stringify(at)}`);
      assert.ok(cards.every((c) => c[0] === cards[0][0]) && cards[2][1] > cards[1][1] && cards[1][1] > cards[0][1], `${f.name}: the features one under another`);
    }
  }
});
