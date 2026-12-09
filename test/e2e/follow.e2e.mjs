// Two models at once, and following one of them. A model names itself for its work before it
// does anything. Two Claude Code sessions connected at the same time are two models in the
// studio, each with its own name (numbered when they chose the same) and colour; Follow asks
// which, and then goes only where that one works, to the last place it looked when it stops, and
// an arrow at the edge of a design sheet shows where a model is working out of sight.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { axeProblems, launchBrowser, startStudio } from "./harness.mjs";

let studio, browser, page, mcpPath, a, b;
const j = async (method, path, body) => {
  const res = await fetch(studio.url + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
/** A model connected over the studio's MCP address, sending its session back as Claude Code does, and named for its work (`as`). */
async function connect(name, as) {
  mcpPath ??= (await j("GET", "/api/agent/mcp")).body.path;
  const post = async (body, session) => fetch(studio.url + mcpPath, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify(body) });
  const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name, version: "2.1.0" } } });
  const session = init.headers.get("mcp-session-id");
  assert.ok(session, "initialize names the session");
  const call = async (tool, args) => {
    const r = (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: tool, arguments: args } }, session)).json()).result;
    if (r.isError) throw new Error(r.content[0].text);
    return JSON.parse(r.content.find((c) => c.type === "text").text || "{}");
  };
  if (as) await call("set_session_name", { name: as });
  return call;
}
const rail = () => page.getByRole("list", { name: "2 at work" });

before(async () => {
  studio = await startStudio();
  browser = await launchBrowser();
  page = await (await browser.newContext({ viewport: { width: 1500, height: 950 } })).newPage();
  a = (await j("POST", "/api/projects", { name: "Follow one", starter: "blank" })).body.id;
  b = (await j("POST", "/api/projects", { name: "Follow two", starter: "blank" })).body.id;
});
after(async () => { await browser?.close(); await studio?.stop(); });

test("two Claude Codes at once are two models, named for their work, and following the second never takes the person to the first's project", async () => {
  // Unnamed, a model is told to name itself before it does anything.
  const unnamed = await connect("claude-code");
  await assert.rejects(unnamed("list_projects", {}), /^Error: Name yourself first: call set_session_name/);
  // The same name twice is numbered.
  const one = await connect("claude-code", "Coffee site");
  const two = await connect("claude-code", "Coffee site");
  const siteA = await one("create_design", { projectId: a, name: "Site one", start: "brand" });
  const siteB = await two("create_design", { projectId: b, name: "Site two", start: "brand" });
  await page.goto(`${studio.url}/projects/${a}`);
  await rail().getByRole("button", { name: /^Follow Coffee site: / }).waitFor();
  await rail().getByRole("button", { name: /^Follow Coffee site 2: / }).click();
  await page.waitForURL(`**/projects/${b}/designs/${siteB.id}`);
  await page.getByRole("status", { name: "Following Coffee site 2" }).waitFor();
  // The first works on in its own project; the person stays with the second.
  for (const name of ["Home", "About", "Shop"]) await one("set_design_frame", { designId: siteA.id, section: "Pages", name, html: `<h1>${name}</h1>`, css: "h1{font:700 40px var(--font-display)}", draw: "none" });
  await page.waitForTimeout(2500);
  assert.ok(page.url().endsWith(`/projects/${b}/designs/${siteB.id}`), `still with Coffee site 2, at ${page.url()}`);
  // The second looks at a frame, and stops: Follow keeps that frame outlined, as where it last was.
  const sheet = await two("get_design", { designId: siteB.id });
  const home = sheet.sections.flatMap((s) => s.frames).find((f) => f.name === "Home");
  await two("get_design", { designId: siteB.id, frameId: home.id });
  const last = page.locator(`[data-testid="model-on"][data-model]`).filter({ hasText: "Coffee site 2" });
  await last.waitFor();
  await page.waitForTimeout(7000); // past the moment a mark of a finished call goes
  assert.equal(await last.count(), 1, "where it last was stays outlined while it is followed");
  assert.match(await last.innerText(), /Last here: Reading the design .Site two./);
  await page.getByRole("status", { name: "Following Coffee site 2" }).getByText(/last here/).waitFor();
  // Follow, and what the model is doing, stand on the sheet's tabs, never over them.
  const foot = await page.evaluate(() => {
    const tabs = document.querySelector(".sheet-tabs")?.getBoundingClientRect();
    const over = [...document.querySelectorAll(".follow-bar, .floating")].filter((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && !!tabs && r.bottom > tabs.top + 0.5; });
    return { tabs: !!tabs, floating: document.querySelectorAll(".follow-bar, .floating").length, over: over.map((e) => e.getAttribute("aria-label") ?? e.className) };
  });
  assert.ok(foot.tabs && foot.floating >= 1, `the sheet's tabs and Follow are both there: ${JSON.stringify(foot)}`);
  assert.deepEqual(foot.over, [], "nothing floats over the sheet's tabs");
  assert.deepEqual(await axeProblems(page), []);
  await page.getByRole("status", { name: "Following Coffee site 2" }).getByRole("button", { name: "Stop" }).click();
  await page.getByRole("status", { name: "Following Coffee site 2" }).waitFor({ state: "detached" });
});

test("following a model that has stopped goes to what it last looked at, outlined, in its folder", async () => {
  const look = await connect("claude-code", "Logo search");
  await look("import_yarn", { projectId: b, text: "The mark, as a K", name: "Mark notes", folder: "Brand" });
  await look("list_yarn", { projectId: b, q: "Mark notes" });
  await page.goto(`${studio.url}/projects/${a}`);
  await page.waitForTimeout(7000); // past the moment a mark of a finished call goes
  // With others at work it is a row of the list; alone, its card's Follow.
  await page.getByRole("button", { name: /^Follow Logo search: / }).or(page.getByRole("button", { name: "Follow", exact: true })).first().click();
  // To the Yarn of the project it looked in, the folder what it found is in opened.
  await page.waitForURL(new RegExp(`/projects/${b}/yarn.*folder=Brand`));
  const found = page.getByRole("listitem").filter({ hasText: "Mark notes" }).getByTestId("model-on");
  await found.waitFor();
  assert.match(await found.innerText(), /Logo search\s*Last here: Looking through Follow two.s Yarn/);
  assert.deepEqual(await axeProblems(page), []);
  await page.getByRole("status", { name: "Following Logo search" }).getByRole("button", { name: "Stop" }).click();
});

test("a model working out of sight on a sheet is an arrow at the edge away, and the arrow goes there", async () => {
  const two = await connect("cursor", "Price list");
  const site = await two("create_design", { projectId: b, name: "Far sheet", start: "brand" });
  await page.goto(`${studio.url}/projects/${b}/designs/${site.id}`);
  const view = page.locator(".design-view");
  await view.waitFor();
  // Zoomed in close, at the bottom right of the board: the Foundations' first frame is far away.
  for (let i = 0; i < 12; i++) await page.keyboard.press("Control+=");
  const box = await view.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(100000, 100000);
  const colours = (await two("get_design", { designId: site.id })).sections[0].frames[0];
  await two("set_design_frame", { designId: site.id, frameId: colours.id, note: "Checked", draw: "none" });
  const away = page.getByTestId("model-away").filter({ hasText: "Show where Price list is working" });
  await away.waitFor();
  await away.click();
  await page.waitForFunction(() => {
    const v = document.querySelector(".design-view").getBoundingClientRect();
    const m = document.querySelector('[data-testid="model-on"]')?.getBoundingClientRect();
    return m && m.left < v.right && v.left < m.right && m.top < v.bottom && v.top < m.bottom;
  });
  await away.waitFor({ state: "detached" });
});
