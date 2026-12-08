// Drawings (December plan, phase 10a), end to end through the studio: a model connected over
// the MCP address draws a badge from shapes in the brand's roles and changes one part of it by
// its id; the person changes the brand's colour in the studio, and the drawing follows.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { startStudio } from "./harness.mjs";

let studio, projectId, call;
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
after(async () => { await studio?.stop(); });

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
