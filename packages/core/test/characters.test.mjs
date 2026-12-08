import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { cleanCharacter, pickRefs, posePrompt, poseCheckPrompt, readPoseChecks, viewsFor } from "../src/index.ts";
import {
  createCharacter, cutOutPicture, cutOutYarn, deleteCharacter, emptyOldPoses, getCharacter, importYarn, keepPoses, listCharacters, openStore,
  characterIn, plainMask, planPose, poseJob, posesDir, runPose, updateCharacter, uploadTempPath,
} from "../src/node.ts";

const store = openStore(join(mkdtempSync(join(tmpdir(), "knitted-chars-")), "k.db"));
const p = store.createProject({ name: "Cafe" });
const other = store.createProject({ name: "Elsewhere" });
const BASE = "http://fake.test";
const keys = (have) => async (provider) => have[provider] ?? null;

/** A figure on a plain background: a body and a head, in the brand's orange. */
const figure = (bg = "#ffffff", w = 256, h = 256, fill = "#e85d2a") => sharp(Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${bg}"/><circle cx="${w / 2}" cy="${h * 0.35}" r="${w * 0.14}" fill="${fill}"/><rect x="${w * 0.36}" y="${h * 0.48}" width="${w * 0.28}" height="${h * 0.32}" rx="12" fill="${fill}"/></svg>`,
)).png().toBuffer();
/** A busy picture: no plain colour round its edges. */
const busy = async (w = 128, h = 128) => {
  const px = Buffer.alloc(w * h * 3);
  for (let i = 0; i < px.length; i++) px[i] = (i * 97 + ((i / 3) | 0) * 31) % 256;
  return sharp(px, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
};
const put = async (projectId, data, file, o = {}) => {
  const tmp = uploadTempPath(store, projectId);
  mkdirSync(join(tmp, ".."), { recursive: true });
  writeFileSync(tmp, data);
  return (await importYarn(store, projectId, tmp, file, o)).yarn;
};

const front = await put(p.id, await figure(), "Bean front.png");
const side = await put(p.id, await figure("#ffffff", 200, 256), "Bean side.png");
const back = await put(p.id, await figure("#ffffff", 256, 256, "#c44a1e"), "Bean back.png");
const elsewhere = await put(other.id, await figure(), "Not ours.png");
const notes = await (async () => {
  const tmp = uploadTempPath(store, p.id);
  mkdirSync(join(tmp, ".."), { recursive: true });
  writeFileSync(tmp, "Bean's notes");
  return (await importYarn(store, p.id, tmp, "Bean notes.txt", {})).yarn;
})();

test("a character is cleaned in words: a name, no slashes, and what is not given stays", () => {
  assert.throws(() => cleanCharacter({ name: "  " }), /Give the character a name/);
  assert.throws(() => cleanCharacter({ name: "Bean/Two" }), /cannot have \/ or \\/);
  assert.throws(() => cleanCharacter({ name: "x".repeat(61) }), /under 60/);
  const was = cleanCharacter({ name: " Bean\n", description: "A coffee bean.", keep: ["Always orange"], style: "flat", refs: [{ yarnId: "y1", view: "front" }] });
  assert.equal(was.name, "Bean");
  const now = cleanCharacter({ description: "A coffee bean with a scarf." }, was);
  assert.deepEqual([now.name, now.description, now.keep, now.style, now.refs.length], ["Bean", "A coffee bean with a scarf.", ["Always orange"], "flat", 1]);
});

test("a pose picks the pictures that suit it: a front first, a back first from behind, each view once before twice", () => {
  assert.deepEqual(viewsFor("running, seen from the side"), ["side", "pose"]);
  assert.ok(viewsFor("walking away from us").includes("back"));
  assert.ok(viewsFor("laughing").includes("expression"));
  const refs = [
    { yarnId: "f1", view: "front" }, { yarnId: "f2", view: "front" }, { yarnId: "s1", view: "side" },
    { yarnId: "b1", view: "back" }, { yarnId: "e1", view: "expression", note: "laughing" }, { yarnId: "t1", view: "three-quarter" },
  ];
  assert.deepEqual(pickRefs(refs, "running, seen from the side").map((r) => r.yarnId), ["f1", "s1", "t1", "e1"]);
  assert.deepEqual(pickRefs(refs, "walking away, its back to us").map((r) => r.yarnId).slice(0, 2), ["b1", "f1"]);
  assert.deepEqual(pickRefs([{ yarnId: "f1", view: "front" }, { yarnId: "f2", view: "front" }], "waving").map((r) => r.yarnId), ["f1", "f2"], "seconds once each view has been sent");
  assert.equal(pickRefs(refs, "waving", 2).length, 2);
});

test("the ask names each picture, the rules, the style and the background", () => {
  const c = { name: "Bean", description: "A coffee bean in an orange scarf.", keep: ["The scarf is always orange", "Two leaves on its head"], style: "flat" };
  const ask = posePrompt(c, { pose: "waving hello.", background: { kind: "clear" }, refs: [{ view: "front" }, { view: "expression", note: "laughing" }] });
  assert.match(ask, /picture 1 from the front, picture 2 with an expression \(laughing\)/);
  assert.match(ask, /- The scarf is always orange\n- Two leaves on its head/);
  assert.match(ask, /flat illustration/);
  assert.match(ask, /What it is doing: waving hello\.$/m);
  assert.match(ask, /see-through background/);
  assert.match(posePrompt(c, { pose: "x", background: { kind: "color", color: "#ffffff" }, refs: [] }), /one plain colour, #ffffff, edge to edge/);
  assert.match(posePrompt(c, { pose: "x", background: { kind: "scene", scene: "a cafe counter." }, refs: [] }), /Background: a cafe counter\.$/m);
  assert.match(poseCheckPrompt(c, { pose: "waving", refs: [{ view: "front" }], letters: ["A", "B"] }), /The tries, in order: A, B\. Each was asked for: waving\./);
});

test("the check is read leniently, and a broken point or rule makes a try off-model whatever it says", () => {
  const rules = ["The scarf is always orange", "Two leaves on its head"];
  const ok = { ok: true, says: "matches" };
  const text = `Here you go:\n${JSON.stringify({ tries: [
    { letter: "A", onModel: true, shape: ok, proportions: ok, colours: ok, style: ok, pose: { ok: false, says: "not waving" }, rules: [{ rule: "the scarf is always orange", ok: true, says: "orange" }, { rule: "Has a hat", ok: true, says: "made up" }], summary: "A matches." },
    { letter: "Try B", onModel: true, shape: ok, proportions: ok, colours: { ok: false, says: "the scarf is blue" }, style: ok, pose: ok, rules: [], summary: "" },
    { letter: "C", onModel: true, shape: ok, proportions: ok, colours: ok, style: ok, pose: ok, rules: [{ rule: "Two leaves on its head", ok: false, says: "three leaves" }], summary: "C has three leaves." },
  ] })}\nDone.`;
  const r = readPoseChecks(text, ["A", "B", "C", "D"], rules);
  assert.equal(r.A.onModel, true, "the pose being off does not make it off-model");
  assert.deepEqual(r.A.rules.map((x) => x.rule), ["The scarf is always orange"], "matched to its own rule; the made-up one let go");
  assert.equal(r.B.onModel, false);
  assert.equal(r.B.summary, "B is off-model.");
  assert.equal(r.C.onModel, false);
  assert.equal(r.D.onModel, null);
  assert.match(r.D.summary, /said nothing about this one/);
  const bad = readPoseChecks("I cannot help with that.", ["A"], rules);
  assert.deepEqual([bad.A.onModel, bad.A.summary], [null, "The check's answer could not be read."]);
});

test("characters are kept per project, with names unique, and only the project's own pictures", () => {
  const bean = createCharacter(store, p.id, { name: "Bean", description: "A coffee bean in an orange scarf.", keep: ["The scarf is always orange"], style: "flat", refs: [{ yarnId: front.id, view: "front" }, { yarnId: side.id, view: "side" }, { yarnId: back.id, view: "back" }] });
  assert.match(bean.id, /^ch/);
  assert.throws(() => createCharacter(store, p.id, { name: "bean" }), /already has a character called bean/);
  assert.throws(() => createCharacter(store, p.id, { name: "Pip", refs: [{ yarnId: elsewhere.id, view: "front" }] }), /another project's Yarn/);
  assert.throws(() => createCharacter(store, p.id, { name: "Pip", refs: [{ yarnId: notes.id, view: "front" }] }), /not a picture/);
  assert.throws(() => createCharacter(store, p.id, { name: "Pip", modelYarnId: front.id }), /not a 3D model/);
  const pip = createCharacter(store, p.id, { name: "Pip" }, { by: "model" });
  assert.equal(pip.by, "model");
  assert.throws(() => updateCharacter(store, pip.id, { name: "BEAN" }), /already has a character called BEAN/);
  const changed = updateCharacter(store, pip.id, { description: "A small cup." });
  assert.deepEqual([changed.name, changed.description], ["Pip", "A small cup."]);
  assert.equal(characterIn(store, p.id, "pip").id, pip.id);
  assert.throws(() => characterIn(store, p.id, "Nobody"), /no character "Nobody".*Bean \(ch/);
  deleteCharacter(store, pip.id);
  assert.deepEqual(listCharacters(store, p.id).map((c) => c.name), ["Bean"]);
  assert.throws(() => getCharacter(store, pip.id), /no such character/);
  const acts = store.activity(p.id, 10).map((a) => a.action);
  for (const a of ["character.created", "character.changed", "character.deleted"]) assert.ok(acts.includes(a), a);
});

/** Google, making each try on white: the last one comes back busy, so it cannot be cut out. */
function google(pictures) {
  const asked = [];
  let n = 0;
  const f = async (url, init = {}) => {
    const u = new URL(url);
    asked.push({ path: u.pathname, body: init.body ? JSON.parse(init.body) : null });
    if (!u.pathname.endsWith("/v1beta/interactions")) return Response.json({ error: { message: "no such thing" } }, { status: 404 });
    const data = pictures[n++ % pictures.length];
    return Response.json({ steps: [{ type: "model_output", content: [{ type: "image", mime_type: "image/png", data: data.toString("base64") }] }] });
  };
  f.asked = asked;
  return f;
}

test("New pose: tries made aside, cut out when asked for clear, checked against the pictures, then kept under the character", async () => {
  const bean = characterIn(store, p.id, "Bean");
  const pics = [await figure(), await figure(), await figure("#ffffff", 256, 256, "#2a6ee8"), await busy()];
  const f = google(pics);
  let looked = null;
  const check = async (o) => {
    looked = o;
    const ok = { ok: true, says: "right" };
    const text = JSON.stringify({ tries: o.tries.map((t) => ({ letter: t.letter, onModel: true, shape: ok, proportions: ok, colours: t.letter === "C" ? { ok: false, says: "the body is blue; it is always orange" } : ok, style: ok, pose: ok, rules: [], summary: "" })) });
    return { checks: readPoseChecks(text, o.tries.map((t) => t.letter), o.character.keep), by: "claude-sonnet-5-5", cost: 0.012 };
  };
  const deps = { fetch: f, key: keys({ google: "AIza-test" }), base: BASE, check };
  await assert.rejects(planPose(store, bean.id, { pose: "  " }, deps), /Say what Bean is doing/);
  await assert.rejects(planPose(store, bean.id, { pose: "waving", refs: [notes.id] }, deps), /not one of Bean's pictures/);
  await assert.rejects(planPose(store, bean.id, { pose: "waving", background: { kind: "color", color: "orange" } }, deps), /#rrggbb/);
  const plan = await planPose(store, bean.id, { pose: "waving hello, facing us" }, deps);
  assert.equal(plan.plan.provider, "google");
  assert.deepEqual([plan.transparent, plan.cutAfter, plan.plan.count], [false, true, 4]);
  assert.match(plan.prompt, /one plain colour, #ffffff/, "Google is asked for white, cut out here");
  assert.match(plan.say, /^4 tries of Bean waving hello, facing us, with Google/);
  const job = store.createJob("pose", p.id, { characterId: bean.id });
  const r = await runPose(store, job.id, plan, { pose: "waving hello, facing us" }, deps);
  assert.equal(f.asked.filter((a) => a.path.endsWith("/interactions")).length, 4);
  assert.deepEqual(r.tries.map((t) => t.letter), ["A", "B", "C", "D"]);
  for (const t of r.tries) assert.ok(existsSync(join(posesDir(store), job.id, t.file)), t.file);
  const a = await sharp(join(posesDir(store), job.id, r.tries[0].file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(a.data[3], 0, "A's white corner is see-through now");
  assert.match(r.notes.join(" "), /D came back without a plain background/);
  assert.equal(looked.refs.length, 3);
  assert.equal(looked.refs[0].view, "front");
  assert.ok(looked.tries.every((t) => t.mime === "image/jpeg"), "sent as JPEGs on white");
  assert.deepEqual(r.tries.map((t) => t.check.onModel), [true, true, false, true]);
  assert.deepEqual([r.checkedBy, r.checkCost], ["claude-sonnet-5-5", 0.012]);
  assert.equal(store.getJob(job.id).status, "done");

  const k = await keepPoses(store, job.id, ["a", "C"], { asRefs: true });
  assert.deepEqual(k.kept.map((y) => [y.name, y.folder]), [["Bean, waving hello A", "Characters/Bean/Poses"], ["Bean, waving hello C", "Characters/Bean/Poses"]]);
  assert.deepEqual([...k.kept[0].tags].sort(), ["made", "pose"]);
  const made = k.kept[1].meta.made;
  assert.deepEqual([made.by, made.provider, made.check.onModel, made.check.character], ["provider", "Google Gemini", false, "Bean"]);
  assert.match(made.check.summary, /off-model/);
  assert.deepEqual(made.from.map((x) => x.id).sort(), [front.id, side.id, back.id].sort());
  assert.deepEqual(k.character.refs.filter((x) => x.view === "pose").map((x) => [x.yarnId, x.note]), k.kept.map((y) => [y.id, "waving hello"]));
  const again = await keepPoses(store, job.id, ["A"]);
  assert.match(again.notes[0], /A was kept already, as Bean, waving hello A/);
  assert.equal(again.kept[0].id, k.kept[0].id);
  await assert.rejects(keepPoses(store, job.id, ["E"]), /There is no try E\. This job made A, B, C, D/);
  assert.throws(() => poseJob(store, store.createJob("generate", p.id, {}).id), /not a New pose job/);
});

test("with no model that can see, or one that fails, the tries are still made, and it says they were not checked", async () => {
  const bean = characterIn(store, p.id, "Bean");
  const deps = { fetch: google([await figure()]), key: keys({ google: "k" }), base: BASE };
  const plan = await planPose(store, bean.id, { pose: "sitting down", count: 1, background: { kind: "color", color: "#fff3e6" } }, deps);
  assert.equal(plan.cutAfter, false);
  const r = await runPose(store, store.createJob("pose", p.id, {}).id, plan, { pose: "sitting down" }, deps);
  assert.equal(r.tries.length, 1);
  assert.equal(r.tries[0].check, null);
  assert.match(r.notes[0], /not checked: that needs a model that can see/);
  const k = await keepPoses(store, store.createJob("pose", p.id, {}).id, ["A"]).catch((e) => e);
  assert.match(String(k.message), /still being made/);
  const failing = { ...deps, check: async () => { throw new Error("Claude is busy"); } };
  const r2 = await runPose(store, store.createJob("pose", p.id, {}).id, plan, { pose: "sitting down" }, failing);
  assert.match(r2.notes[0], /The tries were not checked: Claude is busy/);
});

test("a pose to follow: sent last, named in the ask as a guide only, and kept as what it was made from", async () => {
  const bean = characterIn(store, p.id, "Bean");
  const guide = await put(p.id, await figure("#ffffff", 256, 256, "#9a9a9a"), "Bean model, waving.png");
  const c = { name: "Bean", description: "A coffee bean.", keep: [], style: "flat" };
  const ask = posePrompt(c, { pose: "waving", background: { kind: "clear" }, refs: [{ view: "front" }, { view: "side" }], follow: true });
  assert.match(ask, /The last picture, picture 3, is only a guide to the pose: draw Bean in exactly that pose, from the same angle, but as it looks in its own pictures and style/);
  assert.doesNotMatch(posePrompt(c, { pose: "waving", background: { kind: "clear" }, refs: [{ view: "front" }] }), /guide to the pose/);

  const f = google([await figure("#ffffff", 240, 256, "#d0552a")]);
  const deps = { fetch: f, key: keys({ google: "k" }), base: BASE };
  await assert.rejects(planPose(store, bean.id, { pose: "waving", follow: "yn_nothing" }, deps), /There is no picture yn_nothing in Yarn to follow/);
  await assert.rejects(planPose(store, bean.id, { pose: "waving", follow: notes.id }, deps), /Bean notes is not a picture, so its pose cannot be followed/);
  const plan = await planPose(store, bean.id, { pose: "waving", count: 1, follow: guide.id }, deps);
  assert.deepEqual(plan.follow, { yarnId: guide.id, name: guide.name });
  assert.match(plan.prompt, new RegExp(`The last picture, picture ${plan.refs.length + 1}, is only a guide`));
  const job = store.createJob("pose", p.id, { characterId: bean.id });
  const r = await runPose(store, job.id, plan, { pose: "waving" }, deps);
  const sent = f.asked.find((a) => a.path.endsWith("/interactions")).body.input;
  assert.equal(sent.filter((x) => x.type === "image").length, plan.refs.length + 1, "its pictures, then the guide");
  assert.deepEqual(r.follow, { yarnId: guide.id, name: guide.name });
  const k = await keepPoses(store, job.id, ["A"]);
  assert.deepEqual(k.kept[0].meta.made.from.at(-1), { id: guide.id, name: guide.name });
});

test("cut out: a plain background goes, softly; a busy one is refused in words unless a model gives the mask", async () => {
  const { data, info } = await sharp(await figure("#f4f4f4")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const m = plainMask(data, info.width, info.height);
  assert.equal(m.plain, true);
  assert.equal(m.background, "#f4f4f4");
  assert.equal(m.mask[0], 0, "the corner goes");
  assert.equal(m.mask[Math.round(info.height * 0.35) * info.width + info.width / 2], 255, "the head stays");
  const b = await busy();
  const bm = await sharp(b).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(plainMask(bm.data, bm.info.width, bm.info.height).plain, false);
  await assert.rejects(cutOutPicture(b), /not one plain colour all round/);
  let asked = 0;
  const segment = async (rgb, w, h) => { asked++; const mask = new Uint8Array(w * h); for (let y = 32; y < 96; y++) for (let x = 32; x < 96; x++) mask[y * w + x] = 255; return mask; };
  const got = await cutOutPicture(b, {}, segment);
  assert.equal(asked, 1);
  assert.equal(got.how, "The cut-out tool found the subject.");
  await assert.rejects(cutOutPicture(await sharp({ create: { width: 64, height: 64, channels: 3, background: "#ffffff" } }).png().toBuffer()), /Nothing was left/);
  const plain = await cutOutPicture(await figure());
  const thick = await cutOutPicture(await figure(), { outline: "thick", outlineColor: "#000000" });
  const shadow = await cutOutPicture(await figure(), { shadow: true });
  assert.deepEqual([plain.width, plain.height], [256, 256]);
  assert.ok(thick.width > 256 && thick.width === thick.height, "room all round for the outline");
  assert.ok(shadow.height > shadow.width, "room below for the shadow");
  const ring = await sharp(thick.png).raw().toBuffer({ resolveWithObject: true });
  // Just above the head: outline, black and solid.
  const pad = (thick.width - 256) / 2;
  const y = Math.round(pad + 256 * 0.35 - 256 * 0.14 - 3), x = Math.round(pad + 128);
  const at = (y * ring.info.width + x) * 4;
  assert.deepEqual([ring.data[at], ring.data[at + 3] > 200], [0, true]);
});

test("cut out in Yarn: a new file beside it, made from it, the original as it was", async () => {
  const src = await put(p.id, await figure("#ffffff", 240, 240, "#3a9a5b"), "Bean waving.png", { folder: "Characters/Bean", tags: ["bean"] });
  const r = await cutOutYarn(store, src.id, { edges: true });
  assert.equal(r.yarn.name, "Bean waving, cut out");
  assert.equal(r.yarn.folder, "Characters/Bean");
  assert.deepEqual(r.yarn.tags, ["bean"]);
  assert.equal(r.yarn.mime, "image/png");
  assert.deepEqual([r.yarn.meta.made.by, r.yarn.meta.made.tool], ["knitted", "cut out"]);
  assert.deepEqual(r.yarn.meta.made.from, [{ id: src.id, name: "Bean waving" }]);
  assert.match(r.how, /plain #ffffff background was taken away/);
  await assert.rejects(cutOutYarn(store, notes.id), /Only a picture can be cut out/);
  const svg = await put(p.id, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'), "Mark.svg");
  await assert.rejects(cutOutYarn(store, svg.id), /is a drawing/);
});

test("tries not kept are cleared once they are a week old", async () => {
  const dir = join(posesDir(store), "job_old");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "A.png"), "x");
  const old = new Date(Date.now() - 8 * 86_400_000);
  utimesSync(dir, old, old);
  const n = await emptyOldPoses(store);
  assert.equal(n, 1);
  assert.equal(existsSync(dir), false);
});
