// Drawings made of shapes knitted computes, changed by their elements, in the brand's roles,
// optimised and checked in words (December plan, phase 10a).

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applySvgOps, attr, curvePath, giveIds, parseSvgTree, select, shapePath, writeSvgTree, SvgEditProblem, ShapeProblem, SHAPE_KINDS } from "../src/index.ts";
import {
  activeSwatch, boxOf, brandFollowed, drawingChecks, editDrawing, getYarn, importYarn, openStore, optimiseSvg, readDrawing, saveDrawing, setActiveSwatch, createSwatch, shapesMarkup, updateSwatch, uploadTempPath, yarnPath,
} from "../src/node.ts";
import { writeFileSync, mkdirSync } from "node:fs";

const store = openStore(join(mkdtempSync(join(tmpdir(), "knitted-svg-")), "k.db"));
const p = store.createProject({ name: "Svg", starter: "social" });
const fonts = { display: { family: "Bricolage Grotesque" }, body: { family: "Geist" } };
const box = (d) => boxOf(parseSvgTree(`<svg><path d="${d}"/></svg>`).kids[0]);
const near = (a, b, e = 0.05) => Math.abs(a - b) <= e;

test("each shape's path is made exactly, the same every time", () => {
  assert.equal(shapePath({ shape: "star", at: [12, 12], r: 10, points: 5 }), "M12 2L14.94 7.95L21.51 8.91L16.76 13.55L17.88 20.09L12 17L6.12 20.09L7.24 13.55L2.49 8.91L9.06 7.95Z");
  assert.equal(shapePath({ shape: "rect", at: [12, 12], w: 20, h: 10, round: 2 }), "M4 7H20A2 2 0 0 1 22 9V15A2 2 0 0 1 20 17H4A2 2 0 0 1 2 15V9A2 2 0 0 1 4 7Z");
  assert.equal(shapePath({ shape: "blob", at: [50, 50], r: 30, seed: 7 }), shapePath({ shape: "blob", at: [50, 50], r: 30, seed: 7 }), "a blob from a seed is made again the same");
  assert.notEqual(shapePath({ shape: "blob", at: [50, 50], r: 30, seed: 7 }), shapePath({ shape: "blob", at: [50, 50], r: 30, seed: 8 }));
  // Every kind draws something of about its size.
  const all = {
    circle: { at: [50, 50], r: 20 }, ellipse: { at: [50, 50], rx: 20, ry: 10 }, rect: { at: [50, 50], w: 40, h: 20 }, polygon: { at: [50, 50], r: 20, sides: 6, round: 3 },
    star: { at: [50, 50], r: 20 }, ring: { at: [50, 50], r: 20, thickness: 6 }, arc: { at: [50, 50], r: 20, from: -90, to: 90, thickness: 4 }, arrow: { from: [20, 50], to: [80, 50] },
    bubble: { at: [50, 40], w: 60, h: 30, tail: [40, 80] }, badge: { at: [50, 50], r: 20 }, ribbon: { at: [50, 50], w: 60, h: 16 }, wave: { at: [50, 50], w: 80, h: 20, seed: 2 },
    blob: { at: [50, 50], r: 20 }, curve: { points: [[10, 10], [50, 40], [90, 10]] }, line: { points: [[10, 10], [90, 90]] }, path: { d: "M0 0L10 10" },
  };
  for (const k of SHAPE_KINDS) {
    const b = box(shapePath({ shape: k, ...all[k] }));
    assert.ok(b && b.w > 5 && b.h >= 0, `${k} draws`);
  }
  assert.ok(near(box(shapePath({ shape: "circle", at: [50, 50], r: 20 })).w, 40));
});

test("a curve goes through every point it is given", () => {
  const d = curvePath([[0, 0], [10, 20], [30, 5], [40, 40]]);
  for (const pt of ["10 20", "30 5", "40 40"]) assert.ok(d.includes(` ${pt}C`) || d.endsWith(` ${pt}`), `${pt} in ${d}`);
});

test("a wrong shape is refused with what to give", () => {
  assert.throws(() => shapePath({ shape: "hexagon", at: [1, 1] }), /no shape "hexagon".*circle, ellipse/);
  assert.throws(() => shapePath({ shape: "star", at: [1, 1], r: 5, inner: 2 }), /inner radius as a share of r/);
  assert.throws(() => shapePath({ shape: "bubble", at: [50, 50], w: 40, h: 40, tail: [50, 50] }), /tail ends inside the bubble/);
  assert.throws(() => shapePath({ shape: "circle", at: "middle", r: 3 }), /give at as \[x, y\]/);
});

test("booleans, offsets and outlines over shapes; a shape an op uses is not drawn", () => {
  const { markup, ids } = shapesMarkup([
    { id: "a", shape: "circle", at: [40, 50], r: 20 }, { id: "b", shape: "circle", at: [60, 50], r: 20 },
    { id: "both", op: "union", of: ["a", "b"], fill: "#123456" },
    { id: "c", shape: "rect", at: [50, 50], w: 40, h: 40 }, { id: "d", shape: "circle", at: [50, 50], r: 10 },
    { id: "frame", op: "subtract", of: ["c", "d"] },
    { id: "pad", op: "offset", of: "frame", by: 5, keep: true },
    { id: "stroke", shape: "line", points: [[0, 0], [20, 0]], stroke: "#000", width: 4 },
    { id: "solid", op: "outline", of: "stroke" },
  ], fonts);
  assert.deepEqual(ids, ["both", "frame", "pad", "solid"]);
  const t = parseSvgTree(`<svg>${markup}</svg>`);
  const b = (id) => boxOf(select(t, id)[0]);
  assert.ok(near(b("both").w, 60) && near(b("both").h, 40));
  assert.ok(near(b("pad").w, 50, 0.2), "offset 5 all round: 40 becomes 50");
  assert.ok(near(b("solid").h, 4, 0.1), "a 4-wide stroke outlined is 4 tall");
  assert.match(attr(select(t, "both")[0], "fill"), /#123456/);
  assert.equal(attr(select(t, "solid")[0], "fill"), "#000", "an outlined stroke is filled in the stroke's colour");
  assert.throws(() => shapesMarkup([{ op: "union", of: ["x", "y"] }], fonts), /no shape "x" before it/);
});

test("words in the brand's font, as filled outlines placed by their middle", () => {
  const { markup } = shapesMarkup([{ id: "word", shape: "text", text: "SALE", at: [100, 50], size: 40, weight: 800, fill: "#fff" }], fonts);
  assert.doesNotMatch(markup, /<text/);
  const b = boxOf(select(parseSvgTree(`<svg>${markup}</svg>`), "word")[0]);
  assert.ok(b.w > 60 && b.h > 20 && b.h < 45, JSON.stringify(b));
  assert.ok(near(b.x + b.w / 2, 100, 3), "centred on at");
  assert.throws(() => shapesMarkup([{ shape: "text", text: "Hi", at: [0, 0], size: 10, font: "Comic Sans" }], fonts), /not one knitted has/);
});

test("every element gets a readable id: a named group names what is in it", () => {
  const t = parseSvgTree('<svg viewBox="0 0 10 10"><g id="Arm"><path d="M0 0L1 1"/><circle r="1"/></g><g><rect width="1" height="1"/></g><circle id="eye" r="1"/></svg>');
  assert.equal(giveIds(t), 4);
  assert.match(writeSvgTree(t), /id="arm_1".*id="arm_2".*id="group_1".*id="rect_1"/s);
});

test("each edit op, all or none; a selector that matches nothing lists the ids", () => {
  const t = parseSvgTree('<svg viewBox="0 0 24 24"><circle id="eye_left" cx="8" cy="10" r="2" fill="#F00"/><circle id="eye_right" cx="16" cy="10" r="2" fill="#f00"/><path id="mouth" d="M8 16Q12 19 16 16" stroke="#000"/><rect id="spare" width="2" height="2"/></svg>');
  const { root, said } = applySvgOps(t, [
    { op: "recolor", from: "#ff0000", to: "role:accent" },
    { op: "transform", select: "mouth", rotate: 15 },
    { op: "set", select: "eye_left, eye_right", attrs: { r: 3 } },
    { op: "replace", select: "mouth", svg: '<path d="M8 17L16 17" stroke="#000"/>' },
    { op: "insert", svg: '<circle cx="12" cy="4" r="1"/>', at: "back" },
    { op: "remove", select: "spare" },
    { op: "order", select: "eye_left", to: "front" },
    { op: "rename", select: "eye_right", to: "Right Eye" },
  ], (el) => boxOf(el));
  const out = writeSvgTree(root);
  assert.equal(said.length, 8);
  assert.match(out, /fill="role:accent"/);
  assert.match(out, /<path d="M8 17L16 17" stroke="#000" id="mouth"\/>/, "replaced in place, keeping its id");
  assert.doesNotMatch(out, /spare/);
  assert.match(out, /<svg[^>]*><circle cx="12" cy="4"/, "inserted at the back");
  assert.match(out, /id="eye_left"[^>]*\/><\/svg>$/, "moved to the front");
  assert.match(out, /id="right_eye"/, "renamed, as an id is written");
  assert.match(writeSvgTree(t), /spare/, "the drawing it was given is not changed");
  assert.throws(() => applySvgOps(t, [{ op: "remove", select: "spare" }, { op: "remove", select: "nose" }], () => null), (e) => e instanceof SvgEditProblem && /Change 2 \(remove\): Nothing in the drawing is nose\. Its elements are eye_left, eye_right, mouth\. Nothing was changed\./.test(e.message));
  assert.throws(() => applySvgOps(t, [{ op: "set", select: "mouth", attrs: { onclick: "x()" } }], () => null), /no scripts or links/);
});

test("svgo keeps every id and the viewBox, and the role marks", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g id="cup"><path id="cup_1" d="M 4.000000 9.000000 L 17.12345 9.0000" stroke="#df5a0f" data-stroke-role="primary"/></g></svg>';
  const o = optimiseSvg(svg);
  assert.match(o, /viewBox="0 0 24 24"/);
  assert.match(o, /id="cup"/);
  assert.match(o, /id="cup_1"/);
  assert.match(o, /data-stroke-role="primary"/);
  assert.ok(o.length < svg.length);
  assert.doesNotMatch(o, /17\.12345/);
});

test("each check, said in words with the ids to fix", () => {
  const checks = (svg, o = {}) => drawingChecks(svg, { w: 24, h: 24, ...o }).join(" | ");
  const big = Array.from({ length: 200 }, (_, i) => `L${i % 24} ${(i * 7) % 24}`).join("");
  assert.match(checks(`<svg viewBox="0 0 24 24"><path id="scribble" d="M0 0${big}" fill="#000"/></svg>`), /scribble \(\d+ points\) has a lot of points for an icon/);
  assert.match(checks('<svg viewBox="0 0 24 24"><circle id="dot" cx="5" cy="5" r="0.2" fill="#000"/><rect width="24" height="24" fill="#000"/></svg>'), /At 24 pixels dot is smaller than a pixel/);
  assert.match(checks('<svg viewBox="0 0 24 24"><path id="bar" d="M4 12.5H20" stroke="#000" stroke-width="2"/></svg>'), /straight edges of bar fall between pixels/);
  assert.doesNotMatch(checks('<svg viewBox="0 0 24 24"><path id="bar" d="M4 12H20" stroke="#000" stroke-width="2"/></svg>'), /between pixels/);
  assert.match(checks('<svg viewBox="0 0 24 24"><path id="a" d="M4 4L20 20" stroke="#000" stroke-width="2"/><path id="b" d="M4 20L20 4" stroke="#000" stroke-width="1.5"/></svg>'), /strokes are 2, 1.5 wide/);
  const set = { name: "Icons", style: { grid: 24, stroke: 2, cap: "round", join: "round" } };
  assert.match(checks('<svg viewBox="0 0 24 24"><path id="a" d="M4 4L20 20" stroke="#000" stroke-width="1.5"/></svg>', { set }), /The set Icons has 2-wide strokes; a is 1.5.*line ends are round; a has butt/);
  assert.match(checks('<svg viewBox="0 0 24 24"><defs><linearGradient id="g"/></defs><circle id="x" r="4" cx="12" cy="12" fill="#000"/><circle id="x" r="2" cx="5" cy="5" fill="#000"/></svg>'), /Defined and never used: g.*ids are used more than once: x/);
  assert.match(checks('<svg viewBox="0 0 24 24"><rect width="24" height="24" fill="#ff00aa"/></svg>', { swatch: [{ role: "primary", hex: "#df5a0f" }] }), /#ff00aa is not among the brand's colours.*role:primary/);
  assert.match(checks('<svg viewBox="0 0 24 24"><rect width="24" height="24" fill="#fefefe"/></svg>'), /close to white/);
  assert.match(checks('<svg viewBox="0 0 24 24"><rect width="24" height="24" fill="#1d1c1b"/></svg>'), /in dark mode it nearly disappears/);
  assert.match(checks('<svg viewBox="0 0 24 24"><text>Hi</text></svg>'), /a text shape/);
  assert.equal(checks('<svg viewBox="0 0 24 24"><path id="ok" d="M4 12H20" stroke="#df5a0f" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>', { set, swatch: [{ role: "primary", hex: "#df5a0f" }] }), "");
});

test("a drawing of shapes in the brand's roles is kept, edited by id, and follows the brand", async () => {
  const sw = activeSwatch(store, p.id);
  const primary = sw.colors.find((c) => c.role === "primary").hex;
  const r = await saveDrawing(store, p.id, {
    name: "Cup", size: [24, 24], set: "Icons/Site", style: { grid: 24, stroke: 2, cap: "round", join: "round" },
    shapes: [
      { id: "cup", shape: "rect", at: [11, 14], w: 12, h: 10, round: 2, fill: "none", stroke: "role:primary", width: 2, cap: "round", join: "round" },
      { id: "steam", shape: "line", points: [[9, 3], [9, 6]], stroke: "role:accent", width: 1.5, cap: "round", join: "round" },
    ],
  });
  assert.equal(r.yarn.folder, "Icons/Site", "drawn into the set's folder");
  assert.deepEqual(r.roles.sort(), ["accent", "primary"]);
  assert.equal(r.yarn.meta.made.roles.length, 2);
  assert.ok(r.bytes.after <= r.bytes.before);
  assert.ok(r.outline.some((l) => /^path cup .*stroke #[0-9a-f]{6} \(primary\)/.test(l)), r.outline.join("\n"));
  assert.ok(r.checks.some((c) => /2-wide strokes; steam is 1.5/.test(c)), r.checks.join(" | "));
  const file = () => readFileSync(yarnPath(store, getYarn(store, r.yarn.id)), "utf8");
  assert.ok(file().includes(primary.toLowerCase()));

  const e = await editDrawing(store, r.yarn.id, [{ op: "set", select: "steam", attrs: { "stroke-width": 2 } }]);
  assert.equal(e.yarn.id, r.yarn.id, "a model's own drawing changes in place");
  assert.deepEqual(e.said, ["Set stroke-width on steam."]);
  assert.equal(e.checks.length, 0, e.checks.join(" | "));

  updateSwatch(store, sw.id, { colors: sw.colors.map((c) => (c.role === "primary" ? { ...c, hex: "#2b4c7e" } : c)) });
  await brandFollowed(p.id);
  assert.match(file(), /stroke="#2b4c7e"[^>]*data-stroke-role="primary"|data-stroke-role="primary"[^>]*stroke="#2b4c7e"|id="cup"[^>]*#2b4c7e/);
  // Another Swatch made active: its colours are written in too.
  const other = createSwatch(store, p.id, { data: { ...sw, name: "Night", colors: sw.colors.map((c) => (c.role === "primary" ? { ...c, hex: "#7a3fc4" } : c)) }, activate: false });
  setActiveSwatch(store, p.id, other.id);
  await brandFollowed(p.id);
  assert.match(file(), /#7a3fc4/);

  const read = await readDrawing(store, r.yarn.id);
  assert.equal(read.set.folder, "Icons/Site");
  assert.ok(read.outline.length >= 2);
  assert.equal(read.markup, undefined);
  assert.match((await readDrawing(store, r.yarn.id, { markup: true })).markup, /^<svg/);
});

test("the person's own file is never changed: the change is kept beside it", async () => {
  const tmp = uploadTempPath(store, p.id);
  mkdirSync(join(tmp, ".."), { recursive: true });
  writeFileSync(tmp, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="#123456"/></svg>');
  const theirs = (await importYarn(store, p.id, tmp, "logo.svg")).yarn;
  const before = readFileSync(yarnPath(store, theirs), "utf8");
  const e = await editDrawing(store, theirs.id, [{ op: "recolor", from: "#123456", to: "role:primary" }]);
  assert.notEqual(e.yarn.id, theirs.id);
  assert.equal(e.yarn.name, "logo (changed)");
  assert.deepEqual(e.yarn.meta.made.from, [{ id: theirs.id, name: theirs.name }]);
  assert.match(e.notes.join(" "), /the person's own file, so it was not changed/);
  assert.equal(readFileSync(yarnPath(store, getYarn(store, theirs.id)), "utf8"), before);
});

test("a Library drawing is drawn in colours, not one brand's roles", async () => {
  await assert.rejects(saveDrawing(store, "library", { size: [24, 24], shapes: [{ shape: "circle", at: [12, 12], r: 8, fill: "role:primary" }] }), /Library is shared by every project/);
});

test("ShapeProblem and SvgEditProblem are words a model can act on", () => {
  assert.ok(new ShapeProblem("x") instanceof Error);
  assert.throws(() => parseSvgTree("<svg><g></svg>"), /<g> is not closed before <\/svg>/);
});
