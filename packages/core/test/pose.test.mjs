// A rigged 3D model posed (phase 11b): presets and limbs in words, the same on any rig with
// Mixamo's bone names; a pose kept on a scene's model, refused on anything else, and said in words.

import assert from "node:assert/strict";
import test from "node:test";
import { MODEL_POSES, MODEL_POSE_IDS, POSE_LIMBS, PoseProblem, applySceneOps, cleanPose, cleanScene, outlineScene, poseDir, poseWords, sceneFromPreset, sceneObjects } from "../src/index.ts";

const unit = (v) => Math.abs(Math.hypot(...v) - 1) < 0.002;

test("every preset is whole: each limb pointed, each direction a unit, the right hand leading", () => {
  assert.ok(MODEL_POSES.length >= 16);
  assert.equal(new Set(MODEL_POSE_IDS).size, MODEL_POSE_IDS.length);
  for (const id of MODEL_POSE_IDS) {
    const p = cleanPose(id);
    assert.equal(p.preset, id);
    assert.deepEqual(Object.keys(p.limbs), [...POSE_LIMBS], `${id} points every limb`);
    for (const [l, v] of Object.entries(p.limbs)) assert.ok(unit(v), `${id}'s ${l}`);
  }
  const wave = cleanPose("wave").limbs;
  assert.ok(wave.rightArm[1] > 0 && wave.leftArm[1] < 0, "the right arm up, the left down");
  const tpose = cleanPose("T-pose").limbs;
  assert.deepEqual([tpose.leftArm, tpose.rightArm], [[1, 0, 0], [-1, 0, 0]], "its own left is +x");
});

test("mirror swaps the hands, and the words say which", () => {
  const left = cleanPose({ preset: "wave", mirror: true });
  const right = cleanPose("wave");
  assert.equal(left.mirror, true);
  assert.deepEqual(left.limbs.leftArm, [-right.limbs.rightArm[0], right.limbs.rightArm[1], right.limbs.rightArm[2]]);
  assert.ok(left.limbs.leftArm[1] > 0 && left.limbs.rightArm[1] < 0);
  assert.equal(poseWords(right), "waving with its right hand");
  assert.equal(poseWords(left), "waving with its left hand");
  assert.deepEqual(cleanPose(left), left, "cleaning a cleaned pose changes nothing");
});

test("limbs in words: up, forward, out to its own side, mixed with dashes", () => {
  assert.deepEqual(poseDir("up", "head"), [0, 1, 0]);
  assert.deepEqual(poseDir("forward", "rightArm"), [0, 0, 1]);
  assert.deepEqual(poseDir("out", "leftArm"), [1, 0, 0], "out is its own left for the left arm");
  assert.deepEqual(poseDir("out", "rightArm"), [-1, 0, 0], "and its own right for the right");
  assert.deepEqual(poseDir("in", "rightArm"), [1, 0, 0]);
  assert.deepEqual(poseDir("up-out", "rightArm"), [-0.707, 0.707, 0]);
  assert.deepEqual(poseDir("forward down", "leftUpLeg"), [0, -0.707, 0.707]);
  assert.deepEqual(poseDir([0, 2, 0], "spine"), [0, 1, 0]);
  assert.throws(() => poseDir("sideways", "head"), /"sideways" is not a direction: use up, down, forward/);
  assert.throws(() => poseDir("up-down", "head"), /cannot be nothing/);
  assert.throws(() => poseDir([1, 2], "head"), /the head points \[x, y, z\]/);
  assert.throws(() => poseDir("", "leftLeg"), /Say where its left shin points/);

  const p = cleanPose({ preset: "stand", limbs: { RightArm: "up" } });
  assert.deepEqual(p.limbs.rightArm, [0, 1, 0], "limb names in any case");
  assert.equal(poseWords(p), "standing at ease, arms down, with its right upper arm moved");
  const only = cleanPose({ limbs: { head: "forward-down" } });
  assert.deepEqual([only.preset, Object.keys(only.limbs)], [undefined, ["head"]]);
  assert.equal(poseWords(only), "posed limb by limb");
});

test("what is wrong with a pose is said, with what there is", () => {
  assert.throws(() => cleanPose("dab"), (e) => e instanceof PoseProblem && /There is no pose called dab: they are stand, t-pose, wave/.test(e.message));
  assert.throws(() => cleanPose({ limbs: { tail: "up" } }), /There is no limb called tail: they are spine, head, leftArm/);
  assert.throws(() => cleanPose({ limbs: ["up"] }), /limbs is \{ limb: direction \}/);
  assert.throws(() => cleanPose({}), /Give a preset \(stand, /);
  assert.throws(() => cleanPose(7), /A pose is a preset's name/);
});

test("a scene's model keeps its pose; set changes it or takes it off; anything else is refused", () => {
  const base = sceneFromPreset("hero-shapes");
  const s = applySceneOps(base, [{ op: "add", object: { name: "Bean", shape: { model: "yarn:yn_01BEAN" }, pose: "cheer" } }]);
  const bean = () => sceneObjects(t).find((o) => o.name === "Bean");
  let t = cleanScene(s);
  assert.equal(bean().pose.preset, "cheer");
  assert.ok(bean().pose.limbs.leftArm[1] > 0);
  assert.ok(outlineScene(t).some((l) => /- Bean: model yarn:yn_01BEAN, .*posed both arms up/.test(l)), outlineScene(t).join("\n"));
  t = cleanScene(applySceneOps(t, [{ op: "set", name: "Bean", pose: { preset: "point", mirror: true } }]));
  assert.deepEqual([bean().pose.preset, bean().pose.mirror], ["point", true]);
  assert.ok(outlineScene(t).some((l) => /posed pointing ahead with its left hand/.test(l)));
  t = cleanScene(applySceneOps(t, [{ op: "set", name: "Bean", pose: "none" }]));
  assert.equal(bean().pose, undefined);
  assert.throws(() => cleanScene(applySceneOps(base, [{ op: "set", name: "Blob", pose: "wave" }])), /Only a 3D model can be posed, and Blob is not one/);
  assert.throws(() => cleanScene(applySceneOps(s, [{ op: "set", name: "Bean", pose: "dab" }])), /Bean's pose: There is no pose called dab/);
});
