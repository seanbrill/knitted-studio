// Drawings (December plan, phase 10a), end to end through the studio: a model connected over
// the MCP address draws a badge from shapes in the brand's roles and changes one part of it by
// its id; the person changes the brand's colour in the studio, and the drawing follows.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import sharp from "sharp";
import { launchBrowser, startStudio } from "./harness.mjs";

let studio, projectId, call, browser;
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
  projectId = (await j("POST", "/api/projects", { name: "Cafe", starter: "social" })).body.id;
  call = await connect("Cafe badge");
});
after(async () => { await browser?.close(); await studio?.stop(); });

test("a badge drawn in the brand's roles, changed by id, follows a change of the brand made in the studio", async () => {
  const drawn = await call("draw_svg", { projectId, name: "Opening badge", size: [128, 128], shapes: [
    { id: "seal", shape: "badge", at: [64, 64], r: 58, bumps: 18, fill: "role:primary" },
    { id: "ring", shape: "ring", at: [64, 64], r: 44, thickness: 3, fill: "role:background" },
    { id: "word", shape: "text", text: "OPEN", at: [64, 64], size: 26, weight: 800, fill: "role:background" },
  ] });
  assert.ok(drawn.image, "the answer is a picture");
  assert.match(drawn.caption, /Following the brand's (primary, background|background, primary)\./);
  const id = drawn.caption.match(/\((yn_[^)]+)\)/)[1];
  const changed = await call("edit_svg", { yarnId: id, ops: [{ op: "transform", select: "word", rotate: -6 }] });
  assert.match(changed.caption, /changed in place\. word: turned -6 degrees\./);
  const read = await call("get_svg", { yarnId: id });
  assert.ok(read.outline.some((l) => /^path seal fill #[0-9a-f]{6} \(primary\)/.test(l)), read.outline.join("\n"));

  // The person changes the brand's main colour in the studio.
  const project = (await j("GET", `/api/projects/${projectId}`)).body;
  const sw = project.swatchId ? (await j("GET", `/api/swatches/${project.swatchId}`)).body : (await j("GET", `/api/projects/${projectId}/swatches`)).body[0];
  const sid = sw.id;
  const colors = sw.colors.map((c) => (c.role === "primary" ? { ...c, hex: "#2b4c7e" } : c));
  assert.equal((await j("PATCH", `/api/swatches/${sid}`, { colors })).status, 200);
  let file = "";
  for (let i = 0; i < 40 && !file.includes("#2b4c7e"); i++) {
    await new Promise((r) => setTimeout(r, 250));
    file = await (await fetch(`${studio.url}/api/yarn/${id}/file`)).text();
  }
  assert.match(file, /#2b4c7e/, "the drawing follows the brand");
  assert.match(file, /data-fill-role="primary"/);
});

test("a picture traced over MCP is kept with its source, and the editor plays a drawing drawn on and becoming another", async () => {
  // A flat mark, uploaded as a PNG, traced by the model.
  const png = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><circle cx="150" cy="150" r="120" fill="#df5a0f"/><rect x="100" y="120" width="100" height="60" rx="8" fill="#1c1b1a"/></svg>')).png().toBuffer();
  const up = await (await fetch(`${studio.url}/api/projects/${projectId}/yarn?filename=mark.png`, { method: "POST", body: png })).json();
  const traced = await call("trace_to_svg", { yarnId: up.yarn.id, colors: 2 });
  assert.match(traced.caption, /Traced from mark in 2 colours, at medium detail\./);
  const tid = traced.caption.match(/\((yn_[^)]+)\)/)[1];
  const kept = (await j("GET", `/api/yarn/${tid}`)).body.yarn;
  assert.deepEqual(kept.meta.made.from.map((f) => f.id), [up.yarn.id], "kept with the picture it came from");

  // Two drawings, the second with the first's ids, and a pattern where the first is drawn on and becomes the second.
  const cup = (await call("draw_svg", { projectId, name: "Cup", size: [24, 24], shapes: [{ id: "body", shape: "rect", at: [11, 14], w: 12, h: 10, round: 2, fill: "role:primary" }, { id: "rim", shape: "line", points: [[5, 9], [17, 9]], fill: "none", stroke: "role:text", width: 2 }] })).caption.match(/\((yn_[^)]+)\)/)[1];
  await call("draw_svg", { projectId, name: "Cup, steaming", size: [24, 24], shapes: [{ id: "body", shape: "rect", at: [11, 15], w: 12, h: 9, round: 3, fill: "role:accent" }, { id: "puff", shape: "circle", at: [12, 4], r: 2.5, fill: "role:neutral" }] });
  const patternId = (await j("GET", `/api/projects/${projectId}/patterns`)).body[0].id;
  await call("add_stitch", { patternId, kind: "image", slot: "art", x: 0.3, y: 0.3, w: 0.4, h: 0.4, yarnId: cup });
  const set = await call("set_motion", { patternId, stitch: "art", clips: [{ preset: "draw-on", startMs: 0, endMs: 1400 }, { preset: "morph", startMs: 1600, endMs: 2400, to: "Cup, steaming" }], durationMs: 3200 });
  assert.match(set.morph[0], /^Cup becomes Cup, steaming: /);

  // The editor puts the drawing on the page itself and plays it as a knit does.
  browser = await launchBrowser();
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1100 } })).newPage();
  await page.goto(`${studio.url}/projects/${projectId}/patterns/${patternId}`);
  await page.getByRole("application", { name: "Pattern canvas" }).waitFor();
  const inFrame = (fn) => page.waitForFunction(fn, null, { timeout: 20_000 });
  await inFrame(() => {
    const doc = document.querySelector("iframe[title='Pattern canvas']")?.contentDocument;
    const parts = doc ? [...doc.querySelectorAll('[data-slot="art"] svg.kn-drawing [data-el]')] : [];
    // The morph's plan has come: its shapes, with their keyframes, and drawn on at the start.
    return parts.length >= 2 && parts.every((el) => /kn-m-/.test(el.getAttribute("style") ?? "")) && parts.some((el) => el.dataset.el === "body");
  }).catch(() => assert.fail("the drawing was not put on the page with its morph"));
  // The clock the timeline sets: nothing drawn at the start, all of it once the draw-on is done.
  const drawnAt = (ms) => page.evaluate((t) => {
    const f = document.querySelector("iframe[title='Pattern canvas']");
    f.contentWindow.__stage.seek(t);
    return [...f.contentDocument.querySelectorAll('[data-slot="art"] svg.kn-drawing [data-el]')].map((el) => Number(getComputedStyle(el).strokeDashoffset.replace("px", "")));
  }, ms);
  const at0 = await drawnAt(0), at1500 = await drawnAt(1500);
  assert.ok(at0.every((v) => v > 1), `nothing drawn yet at the start: ${at0}`);
  assert.ok(at1500.every((v) => v === 0), `all drawn by 1.5 s: ${at1500}`);
});

