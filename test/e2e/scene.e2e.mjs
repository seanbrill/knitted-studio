// 3D scenes (December plan, phase 9a), end to end: a model connected over the MCP address makes
// a scene from a preset and is told its checks; the person finds it in Parts, drawn once as a
// picture, with their model to change it; in the editor it is drawn live by knitted's runtime,
// and scrubbing the timeline moves it. Readable in both themes.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { axeProblems, launchBrowser, startStudio } from "./harness.mjs";

let studio, browser, page, projectId, call, sceneId;
const j = async (method, path, body) => {
  const res = await fetch(studio.url + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
};
/** A model connected over the studio's MCP address, as Claude Code does. */
async function connect(as) {
  const path = (await j("GET", "/api/agent/mcp")).body.path;
  const post = async (body, session) => fetch(studio.url + path, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify(body) });
  const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code", version: "2.1.0" } } });
  const session = init.headers.get("mcp-session-id");
  const c = async (tool, args) => {
    const r = (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: tool, arguments: args } }, session)).json()).result;
    if (r.isError) throw new Error(r.content[0].text);
    const text = r.content.find((x) => x.type === "text")?.text ?? "{}";
    try { return JSON.parse(text); } catch { return { caption: text, image: r.content.some((x) => x.type === "image") }; }
  };
  await c("set_session_name", { name: as });
  return c;
}

before(async () => {
  studio = await startStudio();
  browser = await launchBrowser();
  page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  projectId = (await j("POST", "/api/projects", { name: "Scarves", starter: "social" })).body.id;
  call = await connect("Spring launch, 3D");
});
after(async () => { await browser?.close(); await studio?.stop(); });

test("a model makes a 3D scene from a preset, sees it, and is told what to fix in words", async () => {
  const presets = await call("list_scene_presets", {});
  assert.equal(presets.length, 9);
  const made = await call("create_scene", { projectId, preset: "exploding-title", name: "Spring title", slots: { title: "Warm scarves" }, aspect: 0.8 });
  assert.ok(made.image, "the answer is a picture");
  assert.match(made.caption, /^Made Spring title, a 3D scene from Exploding title \(pa_/);
  assert.match(made.caption, /Title: text "Warm scarves", in primary, gloss/);
  assert.match(made.caption, /Checks: none\./);
  assert.match(made.caption, /The pictures are at 0\.0s, 0\.7s, 1\.4s, left to right/);
  sceneId = made.caption.match(/\((pa_[^)]+)\)/)[1];
  // Made too small: the checks say so, in words.
  const small = await call("edit_scene", { partId: "Spring title", ops: [{ op: "set", name: "Title", size: 0.03 }], draw: "none" });
  assert.ok(small.checks.some((c) => /^Title is \d% of the frame: too small to read/.test(c)), small.checks.join(" | "));
  await call("edit_scene", { partId: sceneId, ops: [{ op: "set", name: "Title", size: 0.16 }], draw: "none" });
  const listed = (await call("list_parts", { projectId })).find((p) => p.id === sceneId);
  assert.equal(listed.scene, true);
});

test("Parts shows the scene as a picture, with the person's model to change it", async () => {
  await page.goto(`${studio.url}/projects/${projectId}/parts`);
  const card = page.locator(".part-card").filter({ hasText: "Spring title" });
  await card.getByText(/3D scene · v3/).waitFor();
  await card.getByRole("button", { name: "Ask your model" }).waitFor();
  assert.equal(await card.getByRole("button", { name: /^Edit/ }).count(), 0, "no Edit for a scene: the pattern editor cannot change it");
  // Drawn once, then kept as a picture: its WebGL context is let go.
  const thumb = card.frameLocator("iframe");
  await thumb.locator(".kn-scene img").waitFor({ timeout: 30_000 });
  assert.equal(await thumb.locator(".kn-scene canvas").count(), 0);
  for (const theme of ["day", "night"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    assert.deepEqual(await axeProblems(page), [], `Parts with a scene, ${theme}`);
  }
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "day"));
});

test("in a pattern it is drawn live, and scrubbing the timeline moves it", async () => {
  const pattern = (await j("POST", `/api/projects/${projectId}/patterns`, { name: "Scene post", size: { name: "Portrait", w: 1080, h: 1350 } })).body;
  const part = (await j("GET", `/api/parts/${sceneId}`)).body.part;
  const stitch = { id: "scene", kind: "part", slot: "spring_title", x: 0, y: 0, w: 1, h: 1, locked: false, partId: part.id, partVersion: part.version, overrides: {}, partSlots: part.slots };
  assert.equal((await j("POST", `/api/patterns/${pattern.id}/commands`, { command: { type: "addStitch", stitch } })).status, 200);
  assert.equal((await j("POST", `/api/patterns/${pattern.id}/commands`, { command: { type: "setMeta", durationMs: 2000 } })).status, 200);
  await page.goto(`${studio.url}/projects/${projectId}/patterns/${pattern.id}`);
  await page.getByRole("button", { name: "Timeline" }).click();
  const canvas = page.frameLocator('iframe[title="Pattern canvas"]').locator(".kn-scene canvas");
  await canvas.waitFor({ timeout: 30_000 });
  const pixels = () => canvas.evaluate((c) => c.toDataURL("image/png"));
  const bar = page.getByRole("slider", { name: "Scrub the timeline" });
  await bar.focus();
  for (let i = 0; i < 3; i++) await bar.press("Shift+ArrowLeft");
  await page.waitForFunction(() => document.querySelector('[aria-label="Playhead time"]')?.textContent?.startsWith("0:00.0"));
  await page.waitForTimeout(300);
  const start = await pixels();
  await bar.press("Shift+ArrowRight");
  await bar.press("Shift+ArrowRight");
  await page.waitForFunction(() => document.querySelector('[aria-label="Playhead time"]')?.textContent?.startsWith("0:02.0"));
  await page.waitForTimeout(300);
  const end = await pixels();
  assert.notEqual(start, end, "at 0 the title has not come in; at 2s it has assembled");
  // A change to the scene elsewhere shows here too: the editor draws the part as it is now.
  assert.equal(await page.frameLocator('iframe[title="Pattern canvas"]').locator(".kn-scene").count(), 1);
});
