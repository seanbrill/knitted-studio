// A page made of layers, changed by hand: picked on the board and dug into (click, double-click,
// Esc back up), its words typed where they are, its gap from the pane, a change on a phone only,
// a layer dragged in the Layers panel, and a comment that knows the layer it is pinned to.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { axeProblems, launchBrowser, serverHas, startStudio } from "./harness.mjs";

let studio, browser, page, projectId, designId;
const j = async (method, path, body) => {
  const res = await fetch(studio.url + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const frames = (d) => d.sections.flatMap((s) => s.frames);
const home = (d) => frames(d).find((f) => f.name === "Home");
/** A layer of Home, as the server has it, by its path. */
const layer = (d, path) => path.split("/").reduce((l, name) => l?.children?.find((c) => c.name === name), home(d).layers);
const frame = (name) => page.frameLocator(`iframe[title="${name}"]`);
const pane = () => page.locator("aside.design-pane");
/** Where on the screen the middle of a layer is, in a frame drawn live. */
const spot = (frameName, path) => page.locator(".design-frame-box").filter({ has: page.locator(`iframe[title="${frameName}"]`) }).evaluate((b, p) => {
  const el = b.querySelector("iframe").contentDocument.querySelector(`[data-k="${p}"]`);
  const r = b.getBoundingClientRect(), k = r.width / b.offsetWidth, e = el.getBoundingClientRect();
  return { x: r.left + (e.left + e.width / 2) * k, y: r.top + (e.top + e.height / 2) * k };
}, path);
const picked = (name) => page.getByRole("complementary", { name: new RegExp(`^Layer: ${name},`) }).waitFor();

before(async () => {
  studio = await startStudio();
  browser = await launchBrowser();
  page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
  projectId = (await j("POST", "/api/projects", { name: "Northwind Coffee" })).body.id;
  designId = (await j("POST", `/api/projects/${projectId}/designs`, { name: "Site", start: "blank" })).body.id;
  const r = await j("PATCH", `/api/designs/${designId}`, { ops: [
    { op: "addPage", section: "s1", name: "Home", layers: [
      { stack: "row", name: "Hero", width: "page", pad: [8, 0], gap: 8, align: "center", children: [
        { stack: "column", name: "Words", width: "fill", gap: 4, children: [
          { text: "Coffee roasted on Tuesday", style: "display", name: "Headline" },
          { text: "Small batches, shipped the day they are roasted.", style: "lead", name: "Lead" },
          { button: "Order now" },
        ] },
        { image: "yarn:logo", alt: "A bag of coffee", ratio: "4:3", name: "Picture" },
      ] },
    ] },
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
});
after(async () => { await browser?.close(); await studio?.stop(); });

test("a click picks a layer at the top level, a double-click goes a level deeper, and Esc goes back up", async () => {
  await page.goto(`${studio.url}/projects/${projectId}/designs/${designId}`);
  await page.getByRole("button", { name: "Home, Desktop 1440" }).click();
  await frame("Home").getByRole("heading", { name: "Coffee roasted on Tuesday" }).waitFor();
  const p = await spot("Home", "Hero/Words/Headline");
  await page.mouse.click(p.x, p.y);
  await picked("Hero");
  await page.mouse.dblclick(p.x, p.y);
  await picked("Words");
  await page.mouse.dblclick(p.x, p.y);
  await picked("Headline");
  // The picked layer is outlined, with its name.
  await page.locator(".layer-mark[data-kind=pick]").getByText("Headline").waitFor();
  // Cmd or Ctrl-click goes straight to the deepest.
  const b = await spot("Home", "Hero/Words/Order now");
  await page.keyboard.press("Escape"); await picked("Words");
  await page.keyboard.press("Escape"); await picked("Hero");
  await page.keyboard.press("Escape");
  await page.getByRole("complementary", { name: "Frame: Home" }).waitFor();
  await page.keyboard.down("ControlOrMeta"); await page.mouse.click(b.x, b.y); await page.keyboard.up("ControlOrMeta");
  await picked("Order now");
  assert.deepEqual(await axeProblems(page), []);
});

test("double-clicking a picked text types in place: Enter keeps it, as one change", async () => {
  const p = await spot("Home", "Hero/Words/Headline");
  await page.keyboard.down("ControlOrMeta"); await page.mouse.click(p.x, p.y); await page.keyboard.up("ControlOrMeta");
  await picked("Headline");
  await page.mouse.dblclick(p.x, p.y);
  const field = page.getByRole("textbox", { name: "Words of Headline" });
  await field.fill("Coffee roasted on Monday");
  await field.press("Enter");
  await field.waitFor({ state: "detached" });
  const d = await serverHas(studio, `/api/designs/${designId}`, (x) => layer(x, "Hero/Words/Headline")?.text === "Coffee roasted on Monday");
  assert.ok(d);
  await frame("Home").getByRole("heading", { name: "Coffee roasted on Monday" }).waitFor();
  // Its phone version shows the page, so the same words.
  assert.match(frames(d).find((f) => f.name === "Home, mobile").html, /Coffee roasted on Monday/);
});

test("the pane changes the picked layer in the brand's terms: the gap is a step of the scale", async () => {
  await pane().getByRole("navigation", { name: "Where it is" }).getByRole("button", { name: "Hero" }).click();
  await picked("Hero");
  const gap = pane().getByRole("slider", { name: "Gap" }).first();
  await gap.focus();
  await gap.press("ArrowRight");
  await serverHas(studio, `/api/designs/${designId}`, (x) => layer(x, "Hero")?.gap === 9);
  assert.deepEqual(await axeProblems(page), []);
});

test("a change in the phone group changes the phone version only", async () => {
  const p = await spot("Home", "Hero/Words/Headline");
  await page.keyboard.down("ControlOrMeta"); await page.mouse.click(p.x, p.y); await page.keyboard.up("ControlOrMeta");
  await picked("Headline");
  const group = pane().getByRole("region", { name: "Only on a phone" });
  await group.getByRole("radiogroup", { name: "Align" }).getByRole("radio", { name: "Center" }).click();
  const d = await serverHas(studio, `/api/designs/${designId}`, (x) => layer(x, "Hero/Words/Headline")?.at?.mobile?.align === "center");
  assert.equal(layer(d, "Hero/Words/Headline").align, undefined, "the page keeps its own");
  await group.getByText("Changes Home, mobile only.").waitFor();
  const align = (name) => frame(name).getByRole("heading", { name: "Coffee roasted on Monday" }).evaluate((h) => getComputedStyle(h).textAlign);
  assert.notEqual(await align("Home"), "center");
  // The phone version, picked (and so drawn live), is centred.
  await page.getByRole("button", { name: "Home, mobile, Mobile 390" }).click();
  for (let i = 0; i < 40 && (await align("Home, mobile").catch(() => "")) !== "center"; i++) await page.waitForTimeout(100);
  assert.equal(await align("Home, mobile"), "center");
  // Put back to the page's, from the page.
  await page.getByRole("button", { name: "Home, Desktop 1440" }).click();
  const q = await spot("Home", "Hero/Words/Headline");
  await page.keyboard.down("ControlOrMeta"); await page.mouse.click(q.x, q.y); await page.keyboard.up("ControlOrMeta");
  await picked("Headline");
  await group.getByRole("button", { name: "Align as on the page" }).click();
  await serverHas(studio, `/api/designs/${designId}`, (x) => !layer(x, "Hero/Words/Headline")?.at);
});

test("the Layers panel shows the tree, docked on the left and pinned to the right, and a drag moves a layer", async () => {
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Layers" });
  const tree = panel.getByRole("tree", { name: "The layers of Home" });
  await tree.getByRole("treeitem", { name: /^Headline/ }).waitFor();
  const [pb, vb] = await Promise.all([panel.boundingBox(), page.locator(".design-view").boundingBox()]);
  assert.ok(pb.x + pb.width <= vb.x + 1, "on the left of the board");
  // The tree is walked with the keys: up from Headline is Words.
  await tree.getByRole("treeitem", { name: /^Headline/ }).focus();
  await page.keyboard.press("ArrowUp");
  await picked("Words");
  // Picture, dragged above Words.
  await tree.getByRole("treeitem", { name: /^Picture/ }).dragTo(tree.getByRole("treeitem", { name: /^Words/ }), { targetPosition: { x: 60, y: 3 } });
  await serverHas(studio, `/api/designs/${designId}`, (x) => layer(x, "Hero").children.map((c) => c.name).join() === "Picture,Words");
  assert.deepEqual(await axeProblems(page), []);
  // Pinned on the right, and still there after a reload.
  await panel.getByRole("button", { name: "Pin on the right" }).click();
  await page.reload();
  await page.getByRole("complementary", { name: "Layers" }).waitFor();
  const [pr, vr] = await Promise.all([page.getByRole("complementary", { name: "Layers" }).boundingBox(), page.locator(".design-view").boundingBox()]);
  assert.ok(pr.x >= vr.x + vr.width - 1, "on the right of the board");
  await page.getByRole("complementary", { name: "Layers" }).getByRole("button", { name: "Pin on the left" }).click();
});

test("a comment pinned on a page of layers knows the layer under it, and its pin picks it", async () => {
  await page.getByRole("button", { name: "Home, Desktop 1440" }).click();
  await frame("Home").getByRole("heading", { name: "Coffee roasted on Monday" }).waitFor();
  const bar = page.getByRole("toolbar", { name: "Home, picked" });
  await bar.getByRole("button", { name: "Pin a comment" }).click();
  const p = await spot("Home", "Hero/Words/Lead");
  await page.mouse.click(p.x, p.y);
  await pane().getByRole("textbox", { name: "Comment 1" }).fill("Shorter, please");
  await pane().getByRole("button", { name: "Add the comment" }).click();
  const [c] = await serverHas(studio, `/api/comments?design=${designId}`, (l) => l.length === 1);
  assert.equal(c.layer, "Hero/Words/Lead");
  await page.getByRole("button", { name: "Close the comments" }).click();
  await page.getByRole("button", { name: /^Comment 1: Shorter, please/ }).click();
  // Its pin picks the layer: outlined on the board, with its name.
  await page.locator(".layer-mark[data-kind=pick]").getByText("Lead").waitFor();
});
