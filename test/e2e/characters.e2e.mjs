// Characters (phase 11a), through the studio as a model uses it over MCP: a character set up
// from its pictures, a new pose priced and made as four tries, checked by Claude, two kept into
// Characters/Bean/Poses, and a picture cut out; then the kept files' details, as the person sees
// them in Yarn. Google and Claude here are stand-ins on this computer that check what they are
// sent; nothing reaches a real provider, and the keys are the test's own.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { launchBrowser, startStudio } from "./harness.mjs";

let studio, browser, page, fake, projectId, mcpPath;
const GOOGLE_KEY = "AIza-e2e-characters-1", CLAUDE_KEY = "sk-e2e-characters-not-real";
const dir = mkdtempSync(join(tmpdir(), "knitted-chars-e2e-"));
const asked = { google: 0, claude: [] };
const figure = (fill, dy = 0) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#ffffff"/><circle cx="128" cy="${90 + dy}" r="36" fill="${fill}"/><rect x="92" y="124" width="72" height="80" rx="12" fill="${fill}"/></svg>`)).png().toBuffer();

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

/** Google makes each try on white, a little different each time; Claude finds the blue ones off-model. */
function stand_in() {
  return createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const u = new URL(req.url, "http://x");
    const send = (status, b) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(b)); };
    if (u.pathname === "/generativelanguage.googleapis.com/v1beta/interactions") {
      if (req.headers["x-goog-api-key"] !== GOOGLE_KEY) return send(400, { error: { code: 400, message: "API key not valid." } });
      const n = asked.google++;
      const img = await figure(n % 2 ? "#e85d2a" : "#2a6ee8", n * 3);
      return send(200, { steps: [{ type: "model_output", content: [{ type: "image", mime_type: "image/png", data: img.toString("base64") }] }] });
    }
    if (u.pathname === "/v1/messages") {
      if (req.headers["x-api-key"] !== CLAUDE_KEY) return send(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
      const body = JSON.parse(raw);
      asked.claude.push(body);
      const letters = body.messages[0].content.filter((b) => b.type === "text" && /^Try [A-D]$/.test(b.text)).map((b) => b.text.slice(4));
      const ok = { ok: true, says: "as in the pictures" };
      const tries = letters.map((l, i) => ({ letter: l, onModel: i % 2 === 1, shape: ok, proportions: ok, colours: i % 2 ? ok : { ok: false, says: "the body is blue; it is always orange" }, style: ok, pose: ok, rules: [{ rule: "The body is always orange", ok: i % 2 === 1, says: i % 2 ? "orange" : "blue" }], summary: i % 2 ? `${l} matches its pictures.` : `${l} made the body blue.` }));
      return send(200, { model: "claude-sonnet-5-5", stop_reason: "end_turn", usage: { input_tokens: 7000, output_tokens: 900 }, content: [{ type: "text", text: JSON.stringify({ tries }) }] });
    }
    send(404, { error: { message: u.pathname } });
  });
}

before(async () => {
  fake = stand_in();
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${fake.address().port}`;
  studio = await startStudio({ env: { KNITTED_GENERATE_API: at, KNITTED_ANTHROPIC_URL: at, KNITTED_SECRET_GEN_GOOGLE: GOOGLE_KEY, ANTHROPIC_API_KEY: CLAUDE_KEY } });
  browser = await launchBrowser();
  page = await (await browser.newContext({ viewport: { width: 1400, height: 1000 } })).newPage();
  projectId = (await j("POST", "/api/projects", { name: "Corner Cafe" })).body.id;
});
after(async () => { await browser?.close(); await studio?.stop(); fake?.close(); });

test("a model sets up Bean, makes a new pose checked by Claude, keeps two, and cuts out its front; the person sees how each was made", async () => {
  const ids = {};
  for (const [name, fill] of [["Bean front", "#e85d2a"], ["Bean side", "#e85e2b"]]) {
    const file = join(dir, `${name}.png`);
    writeFileSync(file, await figure(fill));
    ids[name] = jsonOf(await call("import_yarn_file", { projectId, path: file, name })).id;
  }
  const set = await call("set_character", { projectId, name: "Bean", description: "A coffee bean, round head, orange all over.", keep: ["The body is always orange"], pictures: [{ yarnId: ids["Bean front"], view: "front" }, { yarnId: ids["Bean side"], view: "side" }] });
  assert.equal(jsonOf(set).made, true, textOf(set));

  const price = jsonOf(await call("make_pose", { projectId, character: "Bean", pose: "waving hello, facing us", estimate: true }));
  assert.match(price.would, /^4 tries of Bean waving hello, facing us, with Google Gemini, for about \$0\.\d\d$/);
  assert.match(price.checked, /by the person's Claude/);
  assert.equal(asked.google, 0);

  const made = await call("make_pose", { projectId, character: "Bean", pose: "waving hello, facing us" });
  assert.ok(!made.isError, textOf(made));
  assert.ok(made.content.some((c) => c.type === "image" && c.mimeType === "image/png"), "the model sees the tries");
  const words = textOf(made);
  assert.match(words, /\nA: OFF-MODEL\. A made the body blue\.\nB: on-model\. B matches its pictures\.\nC: OFF-MODEL\. C made the body blue\.\nD: on-model\./);
  assert.match(words, /checked by claude-sonnet-5-5 for \$0\.0\d\d/);
  assert.equal(asked.google, 4);
  assert.equal(asked.claude.length, 1);
  const sent = asked.claude[0].messages[0].content;
  assert.equal(sent.filter((b) => b.type === "image").length, 6, "two pictures, then four tries");
  const jobId = words.match(/Job (\S+)\./)[1];

  const kept = jsonOf(await call("keep_pose", { jobId, letters: ["B", "D"] }));
  assert.deepEqual(kept.kept.map((y) => [y.name, y.folder]), [["Bean, waving hello B", "Characters/Bean/Poses"], ["Bean, waving hello D", "Characters/Bean/Poses"]]);
  const cut = await call("cut_out", { yarnId: ids["Bean front"], outline: "thick" });
  assert.match(textOf(cut), /^Kept as Bean front, cut out \(yn_[^)]+\)\. Its plain #ffffff background was taken away\./);

  // The person, in Yarn: the kept pose says it was checked, and the cut-out what it came from.
  await page.goto(`${studio.url}/projects/${projectId}/yarn?folder=${encodeURIComponent("Characters/Bean/Poses")}`);
  await page.getByRole("button", { name: /^Bean, waving hello B/ }).first().click();
  const how = page.getByRole("dialog", { name: "Bean, waving hello B" }).getByRole("region", { name: "How it was made" });
  await how.getByText(/^Made by Google Gemini,/).waitFor();
  await how.getByText("On-model for Bean: B matches its pictures.").waitFor();
  await how.getByText("From Bean front, Bean side").waitFor();
  await page.keyboard.press("Escape");
  await page.goto(`${studio.url}/projects/${projectId}/yarn`);
  await page.getByRole("button", { name: /^Bean front, cut out/ }).first().click();
  const cutHow = page.getByRole("dialog", { name: "Bean front, cut out" }).getByRole("region", { name: "How it was made" });
  await cutHow.getByText(/^Cut out on this computer,/).waitFor();
  await cutHow.getByText("From Bean front").waitFor();

  // Spending: the check is kept as its own kind.
  await page.goto(`${studio.url}/settings?tab=spending`);
  await page.getByText(/Photos and video: \$[\d.]+ · Character checks: \$[\d.]+|Character checks: \$[\d.]+ · Photos and video: \$[\d.]+/).waitFor({ timeout: 15_000 });
});
