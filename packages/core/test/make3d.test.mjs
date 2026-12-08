// Make a 3D model (December plan, phase 11b) against stand-ins for Tripo and Meshy: the price
// first, the pictures sent, the tasks waited for, the rig asked for with Mixamo's bones, the file
// fetched without the key and kept in Yarn under Characters/<name>/3D as the character's model,
// each step's cost kept as it is charged, and the drawn views checked against the pictures.

import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { createCharacter, getCharacter, importYarn, make3dJob, openStore, plan3d, run3d, start3d, test3dKey, uploadTempPath } from "../src/node.ts";
import { makeGlb } from "./fixtures/glb.mjs";

const dir = mkdtempSync(join(tmpdir(), "knitted-make3d-"));
const store = openStore(join(dir, "k.db"));
const project = store.createProject({ name: "Corner Cafe", starter: "social" });
const picture = async (name, fill) => {
  const tmp = uploadTempPath(store, project.id);
  mkdirSync(join(tmp, ".."), { recursive: true });
  writeFileSync(tmp, await sharp({ create: { width: 600, height: 600, channels: 3, background: fill } }).png().toBuffer());
  return (await importYarn(store, project.id, tmp, `${name}.png`)).yarn;
};
const front = await picture("Bean front", "#e85d2a"), side = await picture("Bean side", "#e85d2b"), back = await picture("Bean back", "#e85d2c"), happy = await picture("Bean happy", "#e85d2d");
const bean = createCharacter(store, project.id, { name: "Bean", description: "A coffee bean.", keep: ["Always orange"], refs: [{ yarnId: happy.id, view: "expression" }, { yarnId: back.id, view: "back" }, { yarnId: side.id, view: "side" }, { yarnId: front.id, view: "front" }] });
const lonely = createCharacter(store, project.id, { name: "Crumb", refs: [{ yarnId: side.id, view: "side" }] });

const listUsage = (st, { kind }) => st.db.prepare("select * from usage where kind = ?").all(kind);
const KEYS = { tripo: "tsk-test-not-real", meshy: "msy-test-not-real" };
const keys = (which) => async (p) => (which.includes(p) ? KEYS[p] : null);

/** A stand-in for both providers: what was asked, in order, and the answers a test sets. */
function provider(answers) {
  const asked = [];
  const polls = {};
  const fetch = async (url, init = {}) => {
    const u = new URL(url), method = init.method ?? "GET";
    const auth = init.headers?.authorization;
    let body = init.body;
    if (typeof body === "string") body = JSON.parse(body);
    else if (body instanceof FormData) body = { file: body.get("file") ? `${body.get("file").type}, ${body.get("file").size} bytes` : null };
    asked.push({ method, host: u.host, path: u.pathname, auth, body });
    const json = (status, b) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (u.pathname.endsWith(".glb")) return new Response(answers.files[u.pathname], { status: 200, headers: { "content-length": String(answers.files[u.pathname].length) } });
    const key = `${method} ${u.pathname}`;
    const a = answers[key];
    if (!a) return json(404, { message: `no ${key}` });
    if (Array.isArray(a)) { const i = polls[key] = (polls[key] ?? -1) + 1; const x = a[Math.min(i, a.length - 1)]; return json(x.status ?? 200, x.body); }
    return json(a.status ?? 200, a.body);
  };
  return { fetch, asked };
}

const views = async (yarnId, list) => Promise.all(list.map(async (view) => ({ view, png: await sharp({ create: { width: 200, height: 200, channels: 4, background: { r: 232, g: 93, b: 42, alpha: 1 } } }).png().toBuffer() })));
const check = async ({ tries, refs, pose }) => {
  check.seen = { letters: tries.map((t) => t.letter), refs: refs.map((r) => r.view), pose };
  const checks = Object.fromEntries(tries.map((t) => [t.letter, { onModel: t.letter !== "C", summary: t.letter === "C" ? "Its back is brown; the pictures show orange." : "Matches.", points: [], rules: [] }]));
  return { checks, by: "claude-sonnet-5-5", cost: 0.031 };
};

test("the price first, from the right pictures, with the provider that has a key; refused in words without one", async () => {
  await assert.rejects(plan3d(store, bean.id, {}, { key: keys([]) }), /needs a Tripo or Meshy key\. Add one in Settings, Photos and video/);
  await assert.rejects(plan3d(store, bean.id, { provider: "meshy" }, { key: keys(["tripo"]) }), /Meshy needs your key first/);
  const t = await plan3d(store, bean.id, {}, { key: keys(["tripo", "meshy"]) });
  assert.equal(t.provider, "tripo");
  assert.equal(t.say, "a rigged 3D model of Bean from its front picture, with Tripo, for about $0.55");
  assert.deepEqual(t.refs.map((r) => r.view), ["front"]);
  const m = await plan3d(store, bean.id, { provider: "meshy", rig: false }, { key: keys(["meshy"]) });
  assert.equal(m.say, "a 3D model of Bean from 3 of its pictures (front, side, back), with Meshy, for about $0.60");
  await assert.rejects(plan3d(store, lonely.id, {}, { key: keys(["tripo"]) }), /Crumb needs a picture of its front first/);
});

test("Tripo: the front sent, the model made and rigged with Mixamo's bones, kept in Yarn as Bean's model, and checked", async () => {
  const files = { "/t1.glb": makeGlb({ rig: false }), "/r1.glb": makeGlb({ clips: [] }) };
  const fake = provider({
    files,
    "POST /v3/files": { body: { code: 0, data: { file_token: "ft-1" } } },
    "POST /v3/generation/image-to-model": { body: { code: 0, data: { task_id: "t1" } } },
    "GET /v3/tasks/t1": [{ body: { code: 0, data: { status: "running", progress: 40 } } }, { body: { code: 0, data: { status: "success", progress: 100, output: { model_url: "https://tripo-data.example/t1.glb" } } } }],
    "POST /v3/animations/rig-check": { body: { code: 0, data: { task_id: "rc1" } } },
    "GET /v3/tasks/rc1": { body: { code: 0, data: { status: "success", output: { riggable: true, rig_type: "biped" } } } },
    "POST /v3/animations/rig": { body: { code: 0, data: { task_id: "r1" } } },
    "GET /v3/tasks/r1": { body: { code: 0, data: { status: "success", output: { model_url: "https://tripo-data.example/r1.glb?sig=abc" } } } },
  });
  const thumbs = [];
  const deps = { key: keys(["tripo"]), fetch: fake.fetch, pollMs: 0, views, check, thumb: async (id) => thumbs.push(id) };
  const { job, say } = await start3d(store, bean.id, { actor: "model" }, deps);
  assert.match(say, /with Tripo/);
  let j;
  for (let i = 0; i < 200 && !["done", "failed"].includes((j = store.getJob(job.id)).status); i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(j.status, "done", j.error);
  const r = make3dJob(store, job.id);

  const api = fake.asked.filter((a) => a.host === "openapi.tripo3d.ai");
  assert.ok(api.every((a) => a.auth === `Bearer ${KEYS.tripo}`), "the key goes to Tripo");
  assert.ok(fake.asked.filter((a) => a.host === "tripo-data.example").every((a) => !a.auth), "and not to where the files are");
  assert.equal(api[0].body.file, "image/png, " + api[0].body.file.split(", ")[1]);
  assert.deepEqual(api.find((a) => a.path === "/v3/generation/image-to-model").body.input, { type: "png", file_token: "ft-1" });
  const rig = api.find((a) => a.path === "/v3/animations/rig").body;
  assert.deepEqual([rig.input, rig.spec, rig.rig_type, rig.out_format], ["t1", "mixamo", "biped", "glb"]);

  assert.deepEqual([r.rigged, r.skeleton, r.triangles, r.cost], [true, "mixamo", 132, 0.55]);
  const y = store.db.prepare("select * from yarn where id = ?").get(r.yarn.id);
  assert.deepEqual([y.name, y.kind, y.folder], ["Bean, 3D", "model", "Characters/Bean/3D"]);
  const meta = JSON.parse(y.meta);
  assert.deepEqual(meta.model.skeleton, "mixamo");
  assert.equal(meta.made.provider, "Tripo");
  assert.deepEqual(meta.made.from.map((f) => f.name), ["Bean front"]);
  assert.deepEqual(meta.made.check, { onModel: false, summary: "It is off-model from the back: Its back is brown; the pictures show orange.", character: "Bean" });
  assert.deepEqual(thumbs, [r.yarn.id]);
  assert.equal(getCharacter(store, bean.id).modelYarnId, r.yarn.id, "it is Bean's model now");
  assert.deepEqual(check.seen.letters, ["A", "B", "C"]);
  assert.deepEqual(check.seen.refs, ["front", "side", "back"], "checked against its views, not its expressions");
  assert.match(check.seen.pose, /A from the front, B from the side, C from the back/);
  assert.equal(r.check.by, "claude-sonnet-5-5");
  const spent = listUsage(store, { kind: "make-3d" }).map((u) => u.cost).sort();
  assert.deepEqual(spent, [0.25, 0.3], "the model and its rig, each when charged");
});

test("Meshy: several pictures as data, a model it says cannot be rigged is kept without one, and what the check costs is said", async () => {
  const fake = provider({
    files: { "/m1.glb": makeGlb({ rig: false }) },
    "POST /openapi/v2/multi-image-to-3d": { status: 202, body: { result: "m1" } },
    "GET /openapi/v2/tasks/m1": { body: { id: "m1", status: "SUCCEEDED", progress: 100, model_urls: { glb: "https://assets.meshy.example/m1.glb" } } },
    "POST /openapi/v2/rigging/check": { body: { riggable: false, reasons: ["its arms touch its body"] } },
  });
  const before = listUsage(store, { kind: "make-3d" }).length;
  const p = await plan3d(store, bean.id, { provider: "meshy" }, { key: keys(["meshy"]) });
  const job = store.createJob("make3d", project.id, {});
  const r = await run3d(store, job.id, p, { name: "Bean, chunky", setAsModel: false }, { key: keys(["meshy"]), fetch: fake.fetch, pollMs: 0 });
  const sent = fake.asked.find((a) => a.path === "/openapi/v2/multi-image-to-3d").body;
  assert.equal(sent.image_urls.length, 3);
  assert.ok(sent.image_urls.every((u) => u.startsWith("data:image/png;base64,")));
  assert.equal(sent.pose_mode, "a-pose");
  assert.deepEqual([r.rigged, r.skeleton, r.cost], [false, null, 0.62]);
  assert.match(r.notes.join(" "), /Meshy says this model cannot be rigged \(its arms touch its body\), so it is kept without a rig/);
  assert.match(r.notes.join(" "), /not checked against its pictures: that needs a model that can see/);
  assert.equal(r.yarn.name, "Bean, chunky");
  assert.notEqual(getCharacter(store, bean.id).modelYarnId, r.yarn.id, "not made its model when asked not to");
  assert.equal(listUsage(store, { kind: "make-3d" }).length, before + 2);
});

test("a key not taken, a task that fails, and a key test say so in words", async () => {
  const p = await plan3d(store, bean.id, { provider: "meshy", rig: false }, { key: keys(["meshy"]) });
  const no = provider({ files: {}, "POST /openapi/v2/multi-image-to-3d": { status: 401, body: { message: "Invalid API key" } } });
  const j1 = store.createJob("make3d", project.id, {});
  await assert.rejects(run3d(store, j1.id, p, {}, { key: keys(["meshy"]), fetch: no.fetch, pollMs: 0 }), /Meshy did not take the key\. Check it in Settings, Photos and video\./);
  assert.equal(store.getJob(j1.id).status, "failed");
  const bad = provider({ files: {}, "POST /openapi/v2/multi-image-to-3d": { body: { result: "m2" } }, "GET /openapi/v2/tasks/m2": { body: { status: "FAILED", task_error: { message: "The pictures show more than one figure" } } } });
  const j2 = store.createJob("make3d", project.id, {});
  await assert.rejects(run3d(store, j2.id, p, {}, { key: keys(["meshy"]), fetch: bad.fetch, pollMs: 0 }), /Meshy could not make the model: The pictures show more than one figure\./);
  assert.match(store.getJob(j2.id).error, /more than one figure/);
  const out = provider({ files: {}, "POST /v3/files": { status: 403, body: { code: 2010, message: "Insufficient balance" } } });
  const tp = await plan3d(store, bean.id, { provider: "tripo" }, { key: keys(["tripo"]) });
  await assert.rejects(run3d(store, store.createJob("make3d", project.id, {}).id, tp, {}, { key: keys(["tripo"]), fetch: out.fetch, pollMs: 0 }), /Tripo says the key is out of credit\. Top it up on Tripo's site/);

  const k401 = { fetch: async () => new Response("{}", { status: 401 }), key: keys(["tripo"]) };
  assert.deepEqual(await test3dKey(store, "tripo", k401), { ok: false, why: "Tripo did not take the key. Check it, and that its plan allows the API." });
  assert.deepEqual(await test3dKey(store, "tripo", { fetch: async () => new Response("{}", { status: 404 }), key: keys(["tripo"]) }), { ok: true });
  assert.deepEqual(await test3dKey(store, "meshy", { key: keys([]) }), { ok: false, why: "There is no Meshy key yet." });
});
