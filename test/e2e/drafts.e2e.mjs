// Drafts (December plan, phase 12), end to end: a model connected over the MCP address makes a
// draft for a proposal and exports a frame of it, fetched by its link under the key; the person
// finds it behind Designs' Drafts switch, commits it into a sheet from the draft's bar, and
// discards another, brings it back and deletes it for good. Readable in both themes.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { existsSync } from "node:fs";
import sharp from "sharp";
import { axeProblems, launchBrowser, startStudio } from "./harness.mjs";

let studio, browser, page, mcpPath, projectId, call, bellId;
const j = async (method, path, body) => {
  const res = await fetch(studio.url + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
};
/** A model connected over the studio's MCP address, as Claude Code does, named for its work. */
async function connect(name, as) {
  mcpPath ??= (await j("GET", "/api/agent/mcp")).body.path;
  const post = async (body, session) => fetch(studio.url + mcpPath, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify(body) });
  const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name, version: "2.1.0" } } });
  const session = init.headers.get("mcp-session-id");
  const c = async (tool, args) => {
    const r = (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: tool, arguments: args } }, session)).json()).result;
    if (r.isError) throw new Error(r.content[0].text);
    // A frame drawn back comes as a picture with its caption in words, not JSON.
    const text = r.content.find((x) => x.type === "text")?.text ?? "{}";
    try { return JSON.parse(text); } catch { return { caption: text }; }
  };
  await c("set_session_name", { name: as });
  return c;
}

before(async () => {
  studio = await startStudio();
  browser = await launchBrowser();
  page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  projectId = (await j("POST", "/api/projects", { name: "Mothership", starter: "blank" })).body.id;
  // A Mothership name is its project and task: 56 characters, which fit.
  call = await connect("claude-code", "Mothership: mothership/notification-center/bell-redesign");
});
after(async () => { await browser?.close(); await studio?.stop(); });

test("a model makes a draft and exports a frame of it: the file, and a link under the key that works", async () => {
  const site = await call("create_design", { projectId, name: "App", start: "blank" });
  await call("set_design_frame", { designId: site.id, section: "Pages", name: "Home", html: "<main><h1>Mothership</h1></main>", css: "main{padding:48px;font-family:var(--font-body)}" });
  const d = await call("create_design", { projectId, name: "Draft: Bell", start: "blank", draft: { label: "Notification bell", owner: "Mothership: mothership/bell" } });
  assert.equal(d.draft.label, "Notification bell");
  bellId = d.id;
  await call("set_design_frame", { designId: d.id, section: "Bell", name: "Bell open", html: "<main><h1>Three new</h1><p>Reviews are waiting.</p></main>", css: "main{padding:48px;font-family:var(--font-body)}", width: 600, height: 400 });

  const x = await call("export_design", { designId: d.id, frameId: "Bell open", scale: 2, format: "webp" });
  assert.match(x.said, /^Saved the frame f\d+, "Bell open", at version \d+ of the sheet: 1200 by 800 pixels, WEBP\. The link works for a day/);
  assert.ok(existsSync(x.file), "the file is in the library's exports folder");
  assert.ok(x.url.startsWith(`${studio.url}${mcpPath}/exports/designs/${d.id}/`), "the link is on the studio's address, under the key");
  const got = await fetch(x.url);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get("content-type"), "image/webp");
  const meta = await sharp(Buffer.from(await got.arrayBuffer())).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ["webp", 1200, 800]);
  // Not without the key, and nothing outside the folder.
  const name = x.url.split("/").pop();
  assert.equal((await fetch(`${studio.url}/api/mcp/not-the-key/exports/designs/${d.id}/${name}`)).status, 404);
  assert.equal((await fetch(`${studio.url}${mcpPath}/exports/designs/${d.id}/..%2F..%2Fknitted.db`)).status, 404);
  // A section, in one picture, as PNG.
  const s = await call("export_design", { designId: d.id, sectionId: "Bell" });
  assert.equal((await fetch(s.url)).headers.get("content-type"), "image/png");
});

test("behind the Drafts switch, a draft is marked and committed into a sheet from its bar, in one change", async () => {
  const before = (await j("GET", `/api/projects/${projectId}/designs`)).body;
  assert.deepEqual(before.map((x) => x.name), ["App"], "a draft is not in Designs");
  await page.goto(`${studio.url}/projects/${projectId}/designs`);
  const sw = page.getByRole("switch", { name: "Drafts, 1 open" });
  await sw.waitFor();
  assert.equal(await page.getByRole("link", { name: /Draft: Bell/ }).count(), 0, "no card for the draft");
  await sw.click();
  await page.waitForURL(/designs\?drafts=1$/);
  const card = page.getByRole("link", { name: "Open the draft Draft: Bell" });
  await card.waitFor();
  await page.getByText("For Notification bell, by Mothership: mothership/bell").waitFor();
  for (const theme of ["day", "night"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    assert.deepEqual(await axeProblems(page), [], `Designs with Drafts on, ${theme}`);
  }
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "day"));

  await card.click();
  const bar = page.getByRole("region", { name: "This is a draft" });
  await bar.getByText("A draft for Notification bell.").waitFor();
  await bar.getByText("Not part of the project until it is committed.").waitFor();
  for (const theme of ["day", "night"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    assert.deepEqual(await axeProblems(page), [], `a draft's board, ${theme}`);
  }
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "day"));
  // Back from a draft goes to Designs with Drafts on.
  assert.match(await page.getByRole("link", { name: "Back to the designs in Mothership" }).getAttribute("href"), /designs\?drafts=1$/);

  await bar.getByRole("button", { name: "Commit..." }).click();
  const dialog = page.getByRole("dialog", { name: 'Commit "Draft: Bell"' });
  await dialog.getByText("Its tabs, each a tab on App").waitFor();
  await dialog.getByRole("button", { name: "Commit", exact: true }).click();
  const app = before[0];
  await page.waitForURL(new RegExp(`/designs/${app.id}$`));
  await page.getByText(/Committed into App: 1 frame\. Undo there takes it back\./).waitFor();
  const now = (await j("GET", `/api/designs/${app.id}`)).body;
  assert.ok(now.tabs.length === app.tabs.length + 1, "the draft's tab is a tab on App");
  assert.ok(now.sections.some((s) => s.name === "Bell" && s.frames.some((f) => f.name === "Bell open")));
  // The model asking again is told what happened, and nothing changes.
  const again = await call("commit_draft", { designId: bellId, into: "App" });
  assert.equal(again.already, true);
  assert.match(again.said, /^Already committed into "App" \(ds_\w+\) at \d{4}-\d\d-\d\d \d\d:\d\d; the frames are f\d+\.$/);
  assert.equal((await j("GET", `/api/designs/${app.id}`)).body.version, now.version);
});

test("discarded from Designs, a draft is listed with its days left, brought back, and deleted for good", async () => {
  const d = await call("create_design", { projectId, name: "Draft: Feed", start: "blank", draft: { label: "Activity feed", owner: "Mothership: mothership/feed" } });
  await call("set_design_frame", { designId: d.id, section: "Feed", name: "Feed", html: "<main><h1>Feed</h1></main>", css: "main{padding:24px}" });
  await page.goto(`${studio.url}/projects/${projectId}/designs?drafts=1`);
  await page.getByRole("button", { name: "Actions for Draft: Feed" }).click();
  await page.getByRole("menuitem", { name: "Discard" }).click();
  const gone = page.getByRole("region", { name: "Discarded drafts" });
  await gone.getByText("For Activity feed, by Mothership: mothership/feed. Discarded").waitFor();
  await gone.getByText(/30 days left\.$/).waitFor();
  assert.deepEqual(await axeProblems(page), [], "the discarded drafts");
  // The model is told it is in the Trash, and where it is brought back.
  await assert.rejects(call("get_design", { designId: d.id }), /was a draft, and is closed\. Already discarded at .* The person can bring it back from the project's Designs, with Drafts on\./);

  await page.getByRole("button", { name: "Bring back, Draft: Feed" }).click();
  await page.getByRole("link", { name: "Open the draft Draft: Feed" }).waitFor();
  assert.match((await call("discard_draft", { designId: "Draft: Feed" })).said, /^Discarded: "Draft: Feed" is in the Trash until \d{4}-\d\d-\d\d/);
  await page.reload();
  await page.getByRole("button", { name: "Delete forever, Draft: Feed" }).click();
  await page.getByRole("dialog", { name: 'Delete "Draft: Feed" for good?' }).getByRole("button", { name: "Delete forever" }).click();
  await page.getByText("Deleted Draft: Feed for good.").waitFor();
  assert.equal((await j("GET", `/api/designs/${d.id}`)).status, 404);
  // With no drafts left, the switch stays while it is on, so it can be turned off.
  await page.getByRole("switch", { name: "Drafts" }).click();
  await page.waitForURL(/\/designs$/);
  assert.equal(await page.getByRole("switch").count(), 0);
});
