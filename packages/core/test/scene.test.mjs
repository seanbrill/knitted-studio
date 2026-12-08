// A 3D scene as a description (phase 9a): every preset is a scene knitted can draw; what is
// wrong is said with what exists; ops change it all or none; knitted lays things out; slots
// are read and filled like a part's.

import assert from "node:assert/strict";
import test from "node:test";
import {
  SCENE_PRESETS, SceneProblem, applySceneOps, arrangePositions, cleanScene, fillScene, outlineScene, sceneDuration, sceneFromPreset, sceneObjects, sceneSlots, sceneYarn,
} from "../src/index.ts";

test("every preset is a scene knitted can draw, in the brand's colours, with the slots it says", () => {
  assert.ok(SCENE_PRESETS.length >= 9);
  for (const p of SCENE_PRESETS) {
    const s = cleanScene(p.scene);
    assert.deepEqual(sceneSlots(s).map((x) => x.name), p.slots, p.id);
    for (const o of sceneObjects(s)) if (o.material?.color) assert.match(o.material.color, /^(primary|secondary|accent|neutral|background|text)$/, `${p.id}: ${o.name} is in a colour of the brand`);
    assert.ok(outlineScene(s).length > 1, p.id);
  }
  const t = sceneFromPreset("exploding-title", { title: "Warm scarves" });
  assert.equal(sceneObjects(t)[0].shape.text, "Warm scarves");
  assert.equal(sceneDuration(t), 1400);
  assert.throws(() => sceneFromPreset("exploding-title", { subtitle: "x" }), /has the slots title: not subtitle/);
  assert.throws(() => sceneFromPreset("spinning-cube"), /no preset called spinning-cube: they are turntable, floating-logo/);
});

test("what is wrong is said, with what the scene has", () => {
  const base = { camera: { preset: "front" }, look: { light: "studio", background: "background" }, objects: [{ name: "Logo", shape: { logo: true } }], animate: [] };
  for (const [change, why] of [
    [{ objects: [{ name: "Logo", shape: "pyramid" }] }, /Logo's shape is one of box, sphere/],
    [{ objects: [{ name: "A", shape: "box" }, { name: "a", shape: "box" }] }, /Two objects are called a/],
    [{ objects: [{ name: "A", shape: "box", material: { color: "orange" } }] }, /a colour of the brand .* or a colour like #df5a0f: "orange"/],
    [{ objects: [{ name: "A", shape: "box", size: 3 }] }, /A's size \(a share of the frame's height\) is a number from 0.02 to 1/],
    [{ animate: [{ target: "Title", preset: "spin", startMs: 0, endMs: 100 }] }, /names Title, which is not in the scene. It has Logo/],
    [{ animate: [{ target: "Logo", preset: "spin", startMs: 500, endMs: 100 }] }, /ends at 100 ms, before it starts at 500 ms/],
    [{ animate: [{ target: "Logo", preset: "play", startMs: 0, endMs: 100, params: { clip: "wave" } }] }, /Logo is not a model/],
    [{ animate: [{ target: "Logo", preset: "dolly-in", startMs: 0, endMs: 100 }] }, /dolly-in moves the camera: its target is "camera"/],
    [{ look: { light: "studio", background: "yarn:../x" } }, /a Yarn file, given as yarn:<id>/],
    [{ objects: [{ name: "Card", shape: { picture: "https://example.com/a.png" } }] }, /Card's picture is a Yarn file/],
  ]) assert.throws(() => cleanScene({ ...base, ...change }), (e) => e instanceof SceneProblem && why.test(e.message), String(why));
  const s = cleanScene({ ...base, look: { light: "neon", background: "yarn:yn_01ABCDEF" }, objects: [{ name: "Phone", shape: { device: "phone", screen: "yarn:yn_02SCREEN" } }, { name: "Bot", shape: { model: "yarn:yn_03MODEL" } }] });
  assert.deepEqual(sceneYarn(s).sort(), ["yn_01ABCDEF", "yn_02SCREEN", "yn_03MODEL"]);
});

test("ops: all or none, by name, and each says which op and what exists", () => {
  const s = sceneFromPreset("hero-shapes");
  const after = applySceneOps(s, [
    { op: "add", object: { name: "Title", shape: { text: "Hello", font: "display" }, size: 0.12, material: { color: "text" } } },
    { op: "set", name: "blob", color: "accent", finish: "glow" },
    { op: "set", name: "Ring", rename: "Halo" },
    { op: "remove", name: "Pill" },
    { op: "arrange", names: ["Blob", "Halo", "Ball"], as: "row" },
    { op: "animate", target: "Title", preset: "pop-in", startMs: 0, endMs: 600, ease: "back-out" },
    { op: "camera", preset: "low" },
    { op: "look", light: "sunset" },
  ]);
  const by = Object.fromEntries(sceneObjects(after).map((o) => [o.name, o]));
  assert.deepEqual(Object.keys(by), ["Blob", "Halo", "Ball", "Title"]);
  assert.deepEqual(by.Blob.material, { color: "accent", finish: "glow" });
  assert.deepEqual(after.arrange, [{ as: "row", names: ["Blob", "Halo", "Ball"] }], "one arrangement each object, the newest");
  assert.ok(after.animate.some((c) => c.target === "Halo"), "a rename keeps its clips");
  assert.ok(!after.animate.some((c) => c.target === "Pill"), "a removed object's clips go with it");
  assert.equal(after.camera.preset, "low");
  assert.equal(after.look.light, "sunset");

  assert.throws(() => applySceneOps(s, [{ op: "look", light: "neon" }, { op: "set", name: "Cube", color: "primary" }]), /Op 2 \(set\): there is no object called Cube. The scene has Blob, Ring, Ball, Pill/);
  assert.equal(s.look.light, "soft", "the scene given is left as it was");
  assert.throws(() => applySceneOps(s, [{ op: "set", name: "Blob", glow: 1 }]), /set changes name \(as rename\), shape/);
  assert.throws(() => applySceneOps(s, [{ op: "spin", name: "Blob" }]), /"spin" is not an op: they are add, set, remove/);
  const cleared = applySceneOps(s, [{ op: "clear", target: "Blob" }]);
  assert.ok(!cleared.animate.some((c) => c.target === "Blob"));
});

test("laid out by knitted: a row, a circle, a grid and a stack, evenly", () => {
  assert.deepEqual(arrangePositions("row", 3, 2), [[-2, 0, 0], [0, 0, 0], [2, 0, 0]]);
  const circle = arrangePositions("circle", 4, 1.4);
  const r = Math.hypot(circle[0][0], circle[0][2]);
  for (const p of circle) assert.ok(Math.abs(Math.hypot(p[0], p[2]) - r) < 1e-6, "all the same distance out");
  assert.deepEqual(arrangePositions("grid", 4, 1), [[-0.5, 0.5, 0], [0.5, 0.5, 0], [-0.5, -0.5, 0], [0.5, -0.5, 0]]);
  assert.deepEqual(arrangePositions("stack", 2, 1).map((p) => p[1]), [-0.4, 0.4], "centred, as a row is");
});

test("stretch and slot names: a flat stand, and slots named as a part's are", () => {
  const base = { camera: { preset: "front" }, look: { light: "studio", background: "background" }, animate: [] };
  const s = cleanScene({ ...base, objects: [{ name: "Stand", shape: "cylinder", size: 0.06, stretch: [8, 1, 8] }, { name: "Ball", shape: "sphere", stretch: [1, 1, 1] }, { name: "Card", shape: { picture: "", slot: "Picture 1" } }] });
  const by = Object.fromEntries(sceneObjects(s).map((o) => [o.name, o]));
  assert.deepEqual(by.Stand.stretch, [8, 1, 8]);
  assert.equal(by.Ball.stretch, undefined, "no stretch is kept as none");
  assert.deepEqual(sceneSlots(s).map((x) => x.name), ["picture_1"]);
  assert.match(outlineScene(s).join("\n"), /Stand: cylinder, 6% of the frame, stretched 8 x 1 x 8/);
  assert.throws(() => cleanScene({ ...base, objects: [{ name: "Stand", shape: "box", stretch: [0, 1, 1] }] }), /Stand's stretch\[0\] is a number from 0.05 to 20/);
  assert.throws(() => cleanScene({ ...base, objects: [{ name: "Card", shape: { picture: "", slot: "1st picture" } }] }), /Card's slot is a name like title or picture_1/);
  const moved = applySceneOps(s, [{ op: "set", name: "Ball", at: [0.2, 0, 0], stretch: [2, 1, 1] }]);
  const ball = sceneObjects(moved).find((o) => o.name === "Ball");
  assert.deepEqual([ball.place.at, ball.stretch], [[0.2, 0, 0], [2, 1, 1]]);
});

test("slots: read like a part's, filled per pattern, the scene itself left as it was", () => {
  const s = sceneFromPreset("orbiting-cards");
  assert.deepEqual(sceneSlots(s, ["picture_1"]).map((x) => [x.name, x.kind, x.locked]), [["picture_1", "image", true], ["picture_2", "image", false], ["picture_3", "image", false], ["picture_4", "image", false]]);
  const filled = fillScene(s, { "picture_2": "yarn:yn_02PIC", "picture_9": "yarn:x" });
  assert.equal(sceneObjects(filled).find((o) => o.name === "Card 2").shape.picture, "yarn:yn_02PIC");
  assert.equal(sceneObjects(s).find((o) => o.name === "Card 2").shape.picture, "");
});

test("checks in words: out of the frame, too small, facing away, inside each other, still too long", async () => {
  const { sceneChecks } = await import("../src/index.ts");
  const scene = cleanScene({ camera: { preset: "front" }, look: { light: "studio", background: "background" },
    objects: [{ name: "Title", shape: { text: "Hi" } }, { name: "Logo", shape: { logo: true } }, { name: "Blob", shape: "blob" }, { name: "Ball", shape: "sphere" }],
    animate: [{ target: "Title", preset: "follow-path", startMs: 0, endMs: 2000 }] });
  const at = (ms, title, rest = {}) => ({ ms, objects: [
    { name: "Title", visible: true, facing: 1, box: [0, 0, 0, 1, 0.2, 0.05], ...title },
    { name: "Logo", visible: true, x0: 0.45, x1: 0.48, y0: 0.5, y1: 0.53, facing: rest.logoFacing ?? 1, box: [5, 5, 5, 6, 6, 6] },
    { name: "Blob", visible: true, x0: 0.2, x1: 0.4, y0: 0.6, y1: 0.8, facing: 1, box: [0, -1, 0, 1, 0, 1] },
    { name: "Ball", visible: true, x0: 0.25, x1: 0.35, y0: 0.65, y1: 0.75, facing: 1, box: [0.2, -0.8, 0.2, 0.8, -0.2, 0.8] },
  ] });
  const said = sceneChecks(scene, [
    at(0, { x0: 0.3, x1: 0.7, y0: 0.4, y1: 0.5 }),
    at(1000, { x0: 0.9, x1: 1.3, y0: 0.4, y1: 0.5 }),
    at(2000, { x0: 0.3, x1: 0.7, y0: 0.4, y1: 0.5 }, { logoFacing: -0.8 }),
  ], { lengthMs: 6000, triangles: 1_900_000, problems: ["Logo: the brand has no logo in its Swatch"] });
  assert.deepEqual(said, [
    "Logo: the brand has no logo in its Swatch",
    "Title is partly outside the frame from 1.0s to 2.0s.",
    "Logo is 3% of the frame: too small to read. Give it a size of 0.08 or more.",
    "Logo faces away from the camera at the end: turn it, or end its spin on a whole turn.",
    "Blob and Ball are inside each other at the end: arrange them, or move one with set {name, at}.",
    "Nothing moves after 2.0s, and it runs 6.0s: add float or bob to the end, or end it sooner.",
    "1.9 million triangles: slow to knit. Use a lighter model.",
  ]);
  const still = cleanScene({ camera: { preset: "front" }, look: { light: "studio", background: "background" }, objects: [{ name: "Ball", shape: "sphere" }], animate: [] });
  assert.deepEqual(sceneChecks(still, [{ ms: 0, objects: [{ name: "Ball", visible: true, x0: 0.4, x1: 0.6, y0: 0.4, y1: 0.6, facing: 1, box: [0, 0, 0, 1, 1, 1] }] }]), ["Nothing moves: it is a still. Add spin, float or bob for it to move in a video."]);
  assert.equal(fillScene(sceneFromPreset("turntable"), { product: "yn_01PRODUCT" }).objects[1].shape.picture, "yarn:yn_01PRODUCT", "a part's picture slot holds a bare Yarn id");
});
