// 3D models (phase 11b), as the person sees them: a .glb uploaded into Yarn gets its picture and
// its facts, and the 3D filter finds it; Tripo and Meshy keys are added and tested in Settings;
// then a model, over MCP, makes Bean's rigged 3D model, drawn and checked, and the person sees how
// it was made and what it cost. Tripo and Claude here are stand-ins on this computer that check
// what they are sent; nothing reaches a real provider, and the keys are the test's own.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createServer } from "node:http";
import sharp from "sharp";
import { launchBrowser, startStudio } from "./harness.mjs";
import { makeGlb } from "../../packages/core/test/fixtures/glb.mjs";

let studio, browser, page, fake, projectId, mcpPath;
const TRIPO_KEY = "tsk-e2e-models-not-real", CLAUDE_KEY = "sk-e2e-models-not-real";
const asked = { tripo: [], claude: 0, files: [] };

const j = async (method, path, body) => {
  const res = await fetch(studio.url + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
async function call(name, args) {
  mcpPath ??= (await j("GET", "/api/agent/mcp")).body.path;
  const res = await fetch(studio.url + mcpPath, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  return (await res.json()).result;
}
const textOf = (r) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
const jsonOf = (r) => JSON.parse(textOf(r));

/** Tripo: a model, then its rig, each a task that is done the second time it is asked about. Claude: the back is off. */
function stand_in() {
  const polled = {};
  return createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const u = new URL(req.url, "http://x");
    const send = (status, b) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(b)); };
    if (u.pathname.startsWith("/openapi.tripo3d.ai/")) {
      if (req.headers.authorization !== `Bearer ${TRIPO_KEY}`) return send(401, { code: 1002, message: "Invalid API key" });
      const path = u.pathname.slice("/openapi.tripo3d.ai".length);
      asked.tripo.push(`${req.method} ${path}`);
      if (path === "/v3/files") return send(200, { code: 0, data: { file_token: "ft-e2e" } });
      if (path === "/v3/generation/image-to-model") return send(200, { code: 0, data: { task_id: "model-1" } });
      if (path === "/v3/animations/rig-check") return send(200, { code: 0, data: { task_id: "check-1" } });
      if (path === "/v3/animations/rig") { const b = JSON.parse(raw); assert.equal(b.spec, "mixamo"); return send(200, { code: 0, data: { task_id: "rig-1" } }); }
      const task = /^\/v3\/tasks\/(.+)$/.exec(path)?.[1];
      if (task === "knitted-key-test") return send(404, { code: 2001, message: "Task not found" });
      if (task) {
        polled[task] = (polled[task] ?? 0) + 1;
        if (polled[task] < 2) return send(200, { code: 0, data: { status: "running", progress: 50 } });
        if (task === "check-1") return send(200, { code: 0, data: { status: "success", output: { riggable: true, rig_type: "biped" } } });
        return send(200, { code: 0, data: { status: "success", output: { model_url: `https://tripo-data.e2e.example/${task}.glb?sig=1` } } });
      }
    }
    if (u.pathname.startsWith("/tripo-data.e2e.example/")) {
      asked.files.push({ path: u.pathname, auth: req.headers.authorization });
      const g = makeGlb({ rig: u.pathname.includes("rig"), color: "#e85d2a" });
      res.writeHead(200, { "content-type": "model/gltf-binary", "content-length": String(g.length) });
      return res.end(g);
    }
    if (u.pathname === "/v1/messages") {
      if (req.headers["x-api-key"] !== CLAUDE_KEY) return send(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
      asked.claude++;
      const body = JSON.parse(raw);
      const letters = body.messages[0].content.filter((b) => b.type === "text" && /^Try [A-D]$/.test(b.text)).map((b) => b.text.slice(4));
      const ok = { ok: true, says: "as in the pictures" };
      const tries = letters.map((l) => ({ letter: l, onModel: true, shape: ok, proportions: ok, colours: ok, style: ok, pose: ok, rules: [], summary: `${l} matches its pictures.` }));
      return send(200, { model: "claude-sonnet-5-5", stop_reason: "end_turn", usage: { input_tokens: 6000, output_tokens: 700 }, content: [{ type: "text", text: JSON.stringify({ tries }) }] });
    }
    send(404, { error: { message: u.pathname } });
  });
}

before(async () => {
  fake = stand_in();
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${fake.address().port}`;
  studio = await startStudio({ env: { KNITTED_GENERATE_API: at, KNITTED_ANTHROPIC_URL: at, ANTHROPIC_API_KEY: CLAUDE_KEY } });
  browser = await launchBrowser();
  page = await (await browser.newContext({ viewport: { width: 1400, height: 1000 } })).newPage();
  projectId = (await j("POST", "/api/projects", { name: "Corner Cafe" })).body.id;
});
after(async () => { await browser?.close(); await studio?.stop(); fake?.close(); });

test("a .glb uploaded into Yarn is a 3D model with its picture and facts, found by the 3D filter", async () => {
  const res = await fetch(`${studio.url}/api/projects/${projectId}/yarn?filename=${encodeURIComponent("Figure.glb")}`, { method: "POST", body: makeGlb({ clips: ["Wave"] }) });
  assert.equal(res.status, 201);
  const y = (await res.json()).yarn;
  assert.equal(y.kind, "model");
  assert.equal(y.meta.thumb, `${y.id}.webp`, "its picture was drawn as it came in");
  const thumb = await fetch(`${studio.url}/api/yarn/${y.id}/thumb`);
  assert.equal(thumb.status, 200);
  const m = await sharp(Buffer.from(await thumb.arrayBuffer())).metadata();
  assert.equal(Math.max(m.width, m.height), 320);

  await page.goto(`${studio.url}/projects/${projectId}/yarn`);
  await page.getByRole("radio", { name: "3D" }).click();
  await page.getByRole("button", { name: /^Figure/ }).first().click();
  const d = page.getByRole("dialog", { name: "Figure" });
  await d.getByText("3D model", { exact: true }).waitFor();
  await d.getByText("132 triangles, rigged, 1 clip, with Mixamo's bones, so it can be posed").waitFor();
  await d.getByText("Wave", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
});

test("Settings, Photos and video: a Tripo key is saved and tested, and Meshy waits for one", async () => {
  await page.goto(`${studio.url}/settings?tab=generate`);
  await page.getByRole("heading", { name: "Make photos, video and 3D models" }).waitFor();
  const t = page.getByRole("region", { name: /^Tripo, 3D models of your characters/ });
  await t.getByText("Makes 3D models of your characters.").waitFor();
  assert.equal(await t.getByRole("link", { name: /Get a Tripo key/ }).getAttribute("href"), "https://developers.tripo3d.ai/en/keys");
  await t.getByLabel("Tripo key").fill(TRIPO_KEY);
  await t.getByRole("button", { name: "Save" }).click();
  await t.getByText(/A key is saved/).waitFor();
  await t.getByRole("button", { name: "Test" }).click();
  await t.getByText("Tripo took the key.").waitFor();
  const meshy = page.getByRole("region", { name: /^Meshy, 3D models of your characters/ });
  await meshy.getByText("Its API needs a Meshy Pro plan or higher.").waitFor();
  await meshy.getByText(/^No key yet/).waitFor();
});

test("a model makes Bean's rigged 3D model, checked by Claude; the person sees how it was made and what it cost", async () => {
  const front = jsonOf(await call("import_yarn_file", { projectId, path: await (async () => { const { writeFileSync, mkdtempSync } = await import("node:fs"); const { join } = await import("node:path"); const { tmpdir } = await import("node:os"); const f = join(mkdtempSync(join(tmpdir(), "knitted-3d-e2e-")), "Bean front.png"); writeFileSync(f, await sharp({ create: { width: 512, height: 512, channels: 3, background: "#e85d2a" } }).png().toBuffer()); return f; })(), name: "Bean front" })).id;
  assert.equal(jsonOf(await call("set_character", { projectId, name: "Bean", pictures: [{ yarnId: front, view: "front" }] })).made, true);
  const price = jsonOf(await call("make_3d_model", { projectId, character: "Bean", estimate: true }));
  assert.equal(price.would, "a rigged 3D model of Bean from its front picture, with Tripo, for about $0.55");
  assert.deepEqual(asked.tripo.filter((x) => !x.includes("knitted-key-test")), [], "pricing it asks nothing");

  const made = await call("make_3d_model", { projectId, character: "Bean" });
  assert.ok(!made.isError, textOf(made));
  assert.ok(made.content.some((c) => c.type === "image"), "the model sees it from the front, the side and the back");
  const words = textOf(made);
  assert.match(words, /^Made Bean, 3D \(yn_[^)]+\) with Tripo for \$0\.55, in Characters\/Bean\/3D\. The check: on-model\. It matches Bean's pictures from the front, the side and the back\. Checked by claude-sonnet-5-5 for \$0\.0\d+\.\nIt is Bean's 3D model now\./);
  assert.deepEqual(asked.tripo.filter((x) => x.startsWith("POST")), ["POST /v3/files", "POST /v3/generation/image-to-model", "POST /v3/animations/rig-check", "POST /v3/animations/rig"]);
  assert.deepEqual(asked.files.map((f) => [f.path, f.auth]), [["/tripo-data.e2e.example/rig-1.glb", undefined]], "the rigged file, fetched without the key");
  assert.equal(asked.claude, 1);
  const bean = jsonOf(await call("get_character", { projectId, character: "Bean" }));
  assert.match(bean.modelYarnId, /^yn_/);

  await page.goto(`${studio.url}/projects/${projectId}/yarn?folder=${encodeURIComponent("Characters/Bean/3D")}`);
  await page.getByRole("button", { name: /^Bean, 3D/ }).first().click();
  const how = page.getByRole("dialog", { name: "Bean, 3D" }).getByRole("region", { name: "How it was made" });
  await how.getByText(/^Made by Tripo,/).waitFor();
  await how.getByText("On-model for Bean: It matches Bean's pictures from the front, the side and the back.").waitFor();
  await how.getByText("From Bean front").waitFor();
  await page.keyboard.press("Escape");
  await page.goto(`${studio.url}/settings?tab=spending`);
  await page.getByText(/3D models: \$0\.55/).waitFor({ timeout: 15_000 });
});
