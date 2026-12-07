// A page made of layers, as a person sees it on a design sheet: its layers in the Layers panel instead
// of its code, its phone version that follows it and goes back to it, Turn into code and Undo, and
// Add phone version on a frame of code.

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
const frame = (name) => page.frameLocator(`iframe[title="${name}"]`);
const pane = (name) => page.getByRole("complementary", { name: `Frame: ${name}` });

before(async () => {
  studio = await startStudio();
  browser = await launchBrowser();
  page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  projectId = (await j("POST", "/api/projects", { name: "Northwind Coffee" })).body.id;
  designId = (await j("POST", `/api/projects/${projectId}/designs`, { name: "Site", start: "blank" })).body.id;
  const r = await j("PATCH", `/api/designs/${designId}`, { ops: [
    { op: "addPage", section: "s1", name: "Home", layers: [
      { stack: "row", name: "Hero", width: "page", pad: [8, 0], gap: 8, align: "center", children: [
        { stack: "column", name: "Words", width: "fill", gap: 4, children: [{ text: "Coffee roasted on Tuesday", style: "display" }, { button: "Order now" }] },
        { image: "yarn:logo", alt: "A bag of coffee", ratio: "4:3" },
      ] },
    ] },
    { op: "setFrame", section: "s1", name: "About", width: 1440, html: "<main><h1>About us</h1></main>", css: "main{padding:48px}" },
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
});
after(async () => { await browser?.close(); await studio?.stop(); });

test("a page made of layers shows its outline, not its code, and its phone version goes back to it", async () => {
  await page.goto(`${studio.url}/projects/${projectId}/designs/${designId}`);
  await page.getByRole("button", { name: "Home, Desktop 1440" }).click();
  const home = pane("Home");
  await home.getByText(/A page made of layers/).waitFor();
  await home.getByRole("button", { name: "Show its layers" }).click();
  const tree = page.getByRole("complementary", { name: "Layers" }).getByRole("tree", { name: "The layers of Home" });
  await tree.getByRole("treeitem", { name: /^Headline/ }).waitFor();
  assert.match(await tree.innerText(), /Hero[\s\S]*Words[\s\S]*Headline[\s\S]*Order now[\s\S]*Logo/);
  await page.getByRole("button", { name: "Close the Layers panel" }).click();
  assert.equal(await home.getByLabel("HTML").count(), 0, "no code to type in");
  assert.equal(await home.getByRole("button", { name: "Add phone version" }).count(), 0, "it has one already");
  await frame("Home").getByRole("heading", { name: "Coffee roasted on Tuesday" }).waitFor();
  assert.deepEqual(await axeProblems(page), []);

  await page.getByRole("button", { name: "Home, mobile, Mobile 390" }).click();
  const phone = pane("Home, mobile");
  await phone.getByText(/The phone version of Home: it shows Home's page/).waitFor();
  assert.equal(await phone.getByLabel("HTML").count(), 0);
  await phone.getByRole("button", { name: "Give it code of its own" }).waitFor();
  await phone.getByRole("button", { name: "Go to Home" }).click();
  await pane("Home").waitFor();
});

test("Turn into code gives the page code to write by hand, its phone version still follows, and Undo makes it layers again", async () => {
  const home = pane("Home");
  await home.getByRole("button", { name: "Turn into code" }).click();
  await home.getByLabel("HTML").waitFor();
  assert.match(await home.getByLabel("HTML").inputValue(), /data-k="Hero\/Words"/);
  const d = await serverHas(studio, `/api/designs/${designId}`, (x) => !frames(x).find((f) => f.name === "Home").layers);
  const homeId = frames(d).find((f) => f.name === "Home").id;
  assert.equal(frames(d).find((f) => f.name === "Home, mobile").of, homeId, "the phone version still shows it");

  await page.locator(".toast").filter({ hasText: "Home is code now" }).getByRole("button", { name: "Undo" }).click();
  await serverHas(studio, `/api/designs/${designId}`, (x) => frames(x).find((f) => f.name === "Home").layers);
  await home.getByRole("button", { name: "Show its layers" }).waitFor();
  await home.getByRole("button", { name: "Close" }).click();
});

test("Add phone version puts a frame at 390 beside a frame of code, which follows it", async () => {
  await page.getByRole("button", { name: "About, Desktop 1440" }).click();
  await pane("About").getByRole("button", { name: "Add phone version" }).click();
  const phone = pane("About, mobile");
  await phone.getByText(/The phone version of About/).waitFor();
  const d = await serverHas(studio, `/api/designs/${designId}`, (x) => frames(x).some((f) => f.name === "About, mobile"));
  const about = frames(d).find((f) => f.name === "About"), version = frames(d).find((f) => f.name === "About, mobile");
  assert.deepEqual([version.of, version.width], [about.id, 390]);
  await page.getByRole("button", { name: "About, mobile, Mobile 390" }).waitFor();
});
