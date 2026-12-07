// The bar along the top of a design sheet and of the pattern editor, in a window too narrow for
// everything on one row: the name, the trail and what a model is doing stay on the first row, and
// the controls go to a second, so nothing is laid over anything. Wide, it is one row again. A
// sheet's controls stay one line, in two clusters, one at each end: narrower, their words step
// aside for their icons, Review's and Comments' first, and still name the buttons.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { launchBrowser, startStudio } from "./harness.mjs";

let studio, browser, page, projectId, designId, patternId, mcpPath;
const j = async (method, path, body) => {
  const res = await fetch(studio.url + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
/** A model at work over the studio's MCP address, so its chip shows on the bar. */
async function modelCalls(name, args) {
  mcpPath ??= (await j("GET", "/api/agent/mcp")).body.path;
  const r = await fetch(studio.url + mcpPath, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  assert.equal(r.status, 200);
}

/** Where each thing on the bar is: the rows it takes, and any two that cover one another. */
const measure = () => page.locator("header.editor-bar").evaluate((bar) => {
  const parts = [...bar.querySelectorAll(":scope > .editor-lead > *, :scope > .editor-tools > *")].filter((e) => e.getBoundingClientRect().width > 0);
  const name = (e) => e.className || e.tagName;
  const boxes = parts.map((e) => ({ name: name(e), r: e.getBoundingClientRect() }));
  const over = [];
  for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
    const p = boxes[a].r, q = boxes[b].r;
    if (p.left < q.right - 0.5 && q.left < p.right - 0.5 && p.top < q.bottom - 0.5 && q.top < p.bottom - 0.5) over.push(`${boxes[a].name} / ${boxes[b].name}`);
  }
  const lead = bar.querySelector(".editor-lead").getBoundingClientRect(), tools = bar.querySelector(".editor-tools").getBoundingClientRect();
  const clusters = [...bar.querySelectorAll(".editor-cluster")].map((c) => c.getBoundingClientRect());
  return {
    over, twoRows: tools.top >= lead.bottom - 0.5, fits: bar.scrollWidth <= bar.clientWidth, chip: !!bar.querySelector(".editor-presence button"),
    oneLine: clusters.every((c) => Math.abs(c.top - clusters[0].top) < 1), ends: clusters.length === 2 && Math.abs(clusters[1].right - tools.right) < 1,
    words: [...bar.querySelectorAll(".bar-word")].filter((w) => w.getBoundingClientRect().width > 2).map((w) => w.textContent.trim()),
  };
});

before(async () => {
  studio = await startStudio();
  browser = await launchBrowser();
  page = await (await browser.newContext({ viewport: { width: 1920, height: 900 } })).newPage();
  projectId = (await j("POST", "/api/projects", { name: "Mothership app", starter: "social" })).body.id;
  designId = (await j("POST", `/api/projects/${projectId}/designs`, { name: "Mothership app" })).body.id;
  patternId = (await j("GET", `/api/projects/${projectId}/patterns`)).body[0].id;
});
after(async () => { await browser?.close(); await studio?.stop(); });

test("a design sheet's bar, with a model at work: one row when wide, two when narrow, and nothing over anything at any width", async () => {
  // How many rows is the window's to say: a model starting work does not move the controls, and the board with them.
  await page.goto(`${studio.url}/projects/${projectId}/designs/${designId}`);
  await page.locator("header.editor-bar").waitFor();
  const rowsAt = async (width) => { await page.setViewportSize({ width, height: 900 }); return (await measure()).twoRows; };
  const idle = [await rowsAt(1920), await rowsAt(1440)];
  assert.deepEqual(idle, [false, true]);
  await modelCalls("get_design", { designId });
  await page.locator("header.editor-bar .editor-presence button").waitFor();
  assert.deepEqual([await rowsAt(1440), await rowsAt(1920)], [true, false], "the same rows with a model at work");
  let m = await measure();
  assert.deepEqual([m.chip, m.twoRows, m.over, m.fits], [true, false, [], true], `wide: ${JSON.stringify(m)}`);
  assert.deepEqual([m.oneLine, m.ends], [true, true]);
  assert.deepEqual(m.words, ["Add a section", "Label", "Layers", "Add", "Review", "Comments", "Design with your model"]);
  // Two rows, then the words of Review and Comments step aside, then all of them, and the controls fit beside the name again.
  const words = { 1440: 7, 1280: 5, 1024: 0 };
  for (const [width, rows] of [[1440, true], [1280, true], [1024, false]]) {
    await page.setViewportSize({ width, height: 900 });
    m = await measure();
    assert.deepEqual(m.over, [], `${width}: nothing covers anything`);
    assert.ok(m.fits, `${width}: nothing past the bar's edge`);
    assert.equal(m.twoRows, rows, `${width}: ${rows ? "the controls on a second row" : "one row"}`);
    assert.deepEqual([m.oneLine, m.ends, m.words.length], [true, true, words[width]], `${width}: ${JSON.stringify(m)}`);
  }
  // Without their words, the buttons keep their names.
  await page.getByRole("button", { name: "Add a section" }).waitFor();
  await page.getByRole("button", { name: /^Comments/ }).waitFor();
  // The board takes what is left: its view starts under the bar.
  const [bar, view] = await Promise.all([page.locator("header.editor-bar").boundingBox(), page.locator(".design-view").boundingBox()]);
  assert.ok(view.y >= bar.y + bar.height - 1, "the board starts under the bar");
  await page.setViewportSize({ width: 1920, height: 900 });
  assert.equal((await measure()).twoRows, false, "wide again, one row again");
});

test("the pattern editor's bar does the same", async () => {
  await modelCalls("describe_pattern", { patternId });
  await page.goto(`${studio.url}/projects/${projectId}/patterns/${patternId}`);
  await page.getByRole("application", { name: "Pattern canvas" }).waitFor();
  await page.locator("header.editor-bar .editor-presence button").waitFor();
  for (const width of [1920, 1280, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    const m = await measure();
    assert.deepEqual(m.over, [], `${width}: nothing covers anything`);
    assert.ok(m.fits, `${width}: nothing past the bar's edge`);
  }
});
