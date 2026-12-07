// A design sheet's tabs and labels, as a person uses them: tabs added, named, put in order and
// deleted, a section moved to another tab, each tab keeping its own place and zoom, the address
// keeping the tab, Ctrl+Page Down and Up; labels placed with L, written, attached to a frame and
// moving with it, a style changed and every label in it with it, and a status chip clicked on.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { axeProblems, launchBrowser, serverHas, startStudio } from "./harness.mjs";

let studio, browser, page, projectId, designId;
const j = async (method, path, body) => {
  const res = await fetch(studio.url + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const sheet = () => j("GET", `/api/designs/${designId}`).then((r) => r.body);
const openSheet = (tab) => page.goto(`${studio.url}/projects/${projectId}/designs/${designId}${tab ? `?tab=${encodeURIComponent(tab)}` : ""}`);
const tabs = () => page.getByRole("tablist", { name: "Tabs" });
const zoomSays = () => page.getByRole("button", { name: /^Zoom: / }).getAttribute("aria-label");

before(async () => {
  studio = await startStudio();
  browser = await launchBrowser();
  page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  projectId = (await j("POST", "/api/projects", { name: "Harbour Bakery" })).body.id;
  designId = (await j("POST", `/api/projects/${projectId}/designs`, { name: "Site" })).body.id;
});
after(async () => { await browser?.close(); await studio?.stop(); });

test("a tab is added and named at once, holds a section of its own, and the address and Ctrl+Page Up and Down go between tabs", async () => {
  await openSheet();
  await page.getByRole("heading", { name: "Foundations", exact: true }).waitFor();
  assert.match(await page.locator(".sheet-tabs-info").innerText(), /^2 tabs · 5 frames here$/);
  await page.getByRole("button", { name: "Add a tab" }).click();
  const name = page.getByRole("textbox", { name: "Rename the tab Tab 3" });
  await name.waitFor();
  await name.fill("Checkout");
  await name.press("Enter");
  await tabs().getByRole("tab", { name: "Checkout" }).waitFor();
  await serverHas(studio, `/api/designs/${designId}`, (d) => d.tabs.map((t) => t.name).join() === "Foundations,Pages,Checkout");
  assert.equal(await tabs().getByRole("tab", { name: "Checkout" }).getAttribute("aria-selected"), "true");
  await page.waitForURL(/\?tab=t3$/);
  // An empty tab says so, and adds its first section there.
  await page.getByText("Nothing on Checkout yet").waitFor();
  await page.locator(".design-empty-tab").getByRole("button", { name: "Add a section" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a section" });
  await dialog.getByLabel("Name").fill("Cart and pay");
  await dialog.getByRole("button", { name: "Add it" }).click();
  await page.getByRole("heading", { name: "Cart and pay", exact: true }).waitFor();
  assert.equal((await sheet()).sections.find((s) => s.name === "Cart and pay").tab, "t3");

  // A link opens the tab it names; the keys go to the tab before and after.
  await openSheet("t3");
  await page.getByRole("heading", { name: "Cart and pay", exact: true }).waitFor();
  await page.locator(".design-view").click({ position: { x: 600, y: 300 } });
  await page.keyboard.press("Control+PageUp");
  await page.getByRole("heading", { name: "Pages", exact: true }).waitFor();
  await page.keyboard.press("Control+PageDown");
  await page.getByRole("heading", { name: "Cart and pay", exact: true }).waitFor();
  // The arrow keys move along the tabs.
  await tabs().getByRole("tab", { name: "Checkout" }).focus();
  await page.keyboard.press("Home");
  await page.getByRole("heading", { name: "Foundations", exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Foundations");
  // The first tab's address is the sheet's own, as it was before it had tabs.
  await page.waitForURL((u) => !u.search && u.pathname.endsWith(designId));
});

test("tabs are renamed, put in order by a drag or their menu, coloured, duplicated and deleted", async () => {
  await openSheet("Checkout");
  const checkout = tabs().getByRole("tab", { name: "Checkout" });
  await checkout.dblclick();
  const name = page.getByRole("textbox", { name: "Rename the tab Checkout" });
  await name.fill("Shop");
  await name.press("Enter");
  await tabs().getByRole("tab", { name: "Shop" }).waitFor();

  // A drag puts it first.
  const from = await tabs().getByRole("tab", { name: "Shop" }).boundingBox(), to = await tabs().getByRole("tab", { name: "Foundations" }).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + from.width / 2 + ((to.x + 8) - (from.x + from.width / 2)) * (i / 8), from.y + from.height / 2);
  await page.mouse.up();
  await serverHas(studio, `/api/designs/${designId}`, (d) => d.tabs.map((t) => t.name).join() === "Shop,Foundations,Pages");
  assert.deepEqual(await tabs().getByRole("tab").allInnerTexts(), ["Shop", "Foundations", "Pages"]);

  // Its menu: a right-click, or the ⋯ beside the tabs for the one open.
  await tabs().getByRole("tab", { name: "Shop" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move right" }).click();
  await serverHas(studio, `/api/designs/${designId}`, (d) => d.tabs.map((t) => t.name).join() === "Foundations,Shop,Pages");
  await page.getByRole("button", { name: "Actions for the tab Shop" }).click();
  await page.getByRole("menuitem", { name: "Colour" }).click();
  await page.getByRole("menuitemradio", { name: "Green" }).click();
  await serverHas(studio, `/api/designs/${designId}`, (d) => d.tabs.find((t) => t.name === "Shop").color === "green");
  assert.match(await tabs().getByRole("tab", { name: "Shop" }).getAttribute("style"), /--tab:\s*#0f7a4a/);

  await page.getByRole("button", { name: "Actions for the tab Shop" }).click();
  await page.getByRole("menuitem", { name: /^Duplicate/ }).click();
  await tabs().getByRole("tab", { name: "Shop copy" }).waitFor();
  assert.equal(await tabs().getByRole("tab", { name: "Shop copy" }).getAttribute("aria-selected"), "true", "the copy opens");
  await page.getByRole("heading", { name: "Cart and pay", exact: true }).waitFor();
  await page.getByRole("button", { name: "Actions for the tab Shop copy" }).click();
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog", { name: /Delete the tab Shop copy/ }));
  await confirm.getByText("It takes 1 section with it. Undo brings them back.").waitFor();
  await confirm.getByRole("button", { name: "Delete the tab" }).click();
  await serverHas(studio, `/api/designs/${designId}`, (d) => d.tabs.map((t) => t.name).join() === "Foundations,Shop,Pages");
  assert.equal(await tabs().getByRole("tab", { name: "Pages" }).getAttribute("aria-selected"), "true", "the tab after it opens");
});

test("a section moves to another tab from its menu, or to a new one", async () => {
  await openSheet("Foundations");
  await page.getByRole("button", { name: "Actions for Components", exact: true }).click();
  await page.getByRole("menuitem", { name: "Move to tab" }).click();
  assert.equal(await page.getByRole("menuitem", { name: "Foundations (here)" }).isDisabled(), true);
  await page.getByRole("menuitem", { name: "Shop", exact: true }).click();
  await page.getByText("Moved Components to Shop").waitFor();
  await page.getByRole("heading", { name: "Components", exact: true }).waitFor({ state: "detached" });
  const d = await sheet();
  assert.equal(d.sections.find((s) => s.name === "Components").tab, d.tabs.find((t) => t.name === "Shop").id);
  // Undo, from what it said, brings it back.
  await page.getByRole("button", { name: "Undo" }).last().click();
  await page.getByRole("heading", { name: "Components", exact: true }).waitFor();

  await page.getByRole("button", { name: "Actions for Components", exact: true }).click();
  await page.getByRole("menuitem", { name: "Move to tab" }).click();
  await page.getByRole("menuitem", { name: "A new tab" }).click();
  await tabs().getByRole("tab", { name: "Tab 4" }).waitFor();
  await serverHas(studio, `/api/designs/${designId}`, (x) => x.sections.find((s) => s.name === "Components").tab === x.tabs.find((t) => t.name === "Tab 4").id);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await tabs().getByRole("tab", { name: "Tab 4" }).waitFor({ state: "detached" });
});

test("each tab keeps its own place and zoom", async () => {
  await openSheet("Pages");
  await page.getByRole("heading", { name: "Pages", exact: true }).waitFor();
  await page.locator(".design-view").click({ position: { x: 700, y: 400 } });
  for (let i = 0; i < 3; i++) await page.keyboard.press("=");
  await page.waitForTimeout(500);
  const there = await zoomSays();
  await page.locator(".design-view").evaluate((v) => { v.scrollTop += 300; });
  await page.waitForTimeout(400);
  const top = await page.locator(".design-view").evaluate((v) => v.scrollTop);
  await tabs().getByRole("tab", { name: "Foundations" }).click();
  await page.getByRole("heading", { name: "Foundations", exact: true }).waitFor();
  assert.notEqual(await zoomSays(), there, "a tab never zoomed opens fitted");
  await tabs().getByRole("tab", { name: "Pages" }).click();
  await page.getByRole("heading", { name: "Pages", exact: true }).waitFor();
  assert.equal(await zoomSays(), there);
  assert.ok(Math.abs((await page.locator(".design-view").evaluate((v) => v.scrollTop)) - top) < 4, "where it was");
  // And on the next visit.
  await page.reload();
  await page.getByRole("heading", { name: "Pages", exact: true }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(await zoomSays(), there);
});

test("labels: L places one, its words are written on the board, one on a frame moves with it, and a status chip moves on when clicked", async () => {
  await openSheet("Pages");
  await page.getByRole("heading", { name: "Pages", exact: true }).waitFor();
  await page.getByRole("button", { name: "Zoom: ", exact: false }).waitFor();
  await page.keyboard.press("Shift+Digit1");
  await page.waitForTimeout(400);
  const before = (await sheet()).labels.length;

  // L, then a click on empty board, places a Note there, ready for its words.
  await page.locator(".design-view").click({ position: { x: 40, y: 40 } });
  await page.keyboard.press("l");
  await page.locator(".design-place-bar").getByText("Click on the board to place a").waitFor();
  const view = await page.locator(".design-view").boundingBox();
  await page.mouse.click(view.x + view.width - 120, view.y + 60);
  const words = page.getByRole("textbox", { name: "The label's words" });
  await words.waitFor();
  await words.fill("Prices come from the Brief only");
  await words.press("Enter");
  const note = page.getByRole("button", { name: "Note: Prices come from the Brief only" });
  await note.waitFor();
  const placed = (await serverHas(studio, `/api/designs/${designId}`, (d) => d.labels.length === before + 1)).labels.at(-1);
  assert.deepEqual([placed.style, placed.text, placed.on], ["note", "Prices come from the Brief only", undefined]);
  await page.getByRole("complementary", { name: "Label" }).waitFor();

  // A Callout placed on a frame is attached to it, beside it, with an arrow to it.
  await page.getByRole("button", { name: "Label", exact: true }).click();
  // Picked by the keys: a click the moment the list opens can come before the list listens for it.
  await page.locator(".design-place-bar").getByRole("combobox", { name: "Label style" }).press("Enter");
  await page.getByRole("option", { name: "Callout" }).press("Enter");
  await page.locator(".design-place-bar").getByRole("combobox", { name: "Label style" }).filter({ hasText: "Callout" }).waitFor();
  await page.getByRole("listbox").waitFor({ state: "detached" });
  const home = await page.locator('[data-frame-box="f6"]').boundingBox();
  await page.mouse.click(home.x + home.width * 0.5, home.y + 40);
  await page.getByRole("textbox", { name: "The label's words" }).fill("Check the headline");
  await page.keyboard.press("Enter");
  const callout = (await serverHas(studio, `/api/designs/${designId}`, (d) => d.labels.some((l) => l.text === "Check the headline"))).labels.find((l) => l.text === "Check the headline");
  assert.deepEqual(callout.on, { frame: "f6" });
  await page.locator(".design-arrows path").first().waitFor({ state: "attached" });

  // Its section moved by the keys, the callout moves with its frame.
  const label = page.getByRole("button", { name: /^Callout: Check the headline/ });
  const at = async () => { const a = await label.boundingBox(), b = await page.locator('[data-frame-box="f6"]').boundingBox(); return { dx: a.x - b.x, dy: a.y - b.y, fy: b.y }; };
  const was = await at();
  await page.locator(".design-section-name", { hasText: /^Pages$/ }).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  await serverHas(studio, `/api/designs/${designId}`, (d) => d.sections.find((s) => s.id === "s3").y != null);
  await page.waitForFunction((fy) => Math.abs(document.querySelector('[data-frame-box="f6"]').getBoundingClientRect().y - fy) > 20, was.fy);
  await page.waitForTimeout(300);
  const now = await at();
  assert.ok(Math.abs(now.dx - was.dx) < 2 && Math.abs(now.dy - was.dy) < 2, `the same place on its frame: ${JSON.stringify([was, now])}`);

  // It stands beside its section, clear of the frame, whatever spot on the frame it was put on.
  const clear = async () => { const a = await label.boundingBox(), b = await page.locator('[data-frame-box="f6"]').boundingBox(); return a.x >= b.x + b.width || a.x + a.width <= b.x; };
  assert.ok(await clear(), "the callout is not over its frame");
  // Picked, the dot at its line's end dragged onto the frame points it at that spot.
  await label.click();
  const aim = page.getByRole("button", { name: /^Where the callout points/ });
  const d = await aim.boundingBox(), f6 = await page.locator('[data-frame-box="f6"]').boundingBox();
  await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(d.x + d.width / 2 + (f6.x + f6.width / 2 - d.x - d.width / 2) * (i / 10), d.y + d.height / 2 + (f6.y + 120 - d.y - d.height / 2) * (i / 10));
  await page.mouse.up();
  const pointed = (await serverHas(studio, `/api/designs/${designId}`, (x) => x.labels.find((l) => l.id === callout.id)?.point)).labels.find((l) => l.id === callout.id);
  assert.ok(pointed.point.x > 0 && pointed.point.y > 0, JSON.stringify(pointed.point));
  await page.locator(".design-arrows circle").first().waitFor({ state: "attached" });
  assert.ok(await clear(), "pointing, it still stands clear of the frame");
  await page.getByRole("complementary", { name: "Label" }).getByRole("button", { name: "Point at its side" }).click();
  await serverHas(studio, `/api/designs/${designId}`, (x) => !x.labels.find((l) => l.id === callout.id)?.point);

  // Notes and callouts hidden, to see the frames on their own, and shown again.
  await label.focus();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Hide notes and callouts on the board" }).click();
  await label.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Show notes and callouts on the board" }).click();
  await label.waitFor();

  // The note dropped on a frame attaches to it.
  const n = await note.boundingBox(), f7 = await page.locator('[data-frame-box="f7"]').boundingBox();
  await page.mouse.move(n.x + 10, n.y + 10);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(n.x + 10 + (f7.x + 30 - n.x - 10) * (i / 10), n.y + 10 + (f7.y + 60 - n.y - 10) * (i / 10));
  await page.locator(".design-drop-on").waitFor();
  await page.mouse.up();
  await serverHas(studio, `/api/designs/${designId}`, (d) => d.labels.find((l) => l.id === placed.id)?.on?.frame === "f7");

  // A status chip by a frame's name: a click moves it to the next status.
  await page.getByRole("button", { name: "Status: Draft. Press for In review" }).first().click();
  await serverHas(studio, `/api/designs/${designId}`, (d) => d.labels.some((l) => l.style === "status" && l.status === "In review"));
  await page.getByRole("button", { name: "Status: In review. Press for Approved" }).waitFor();
});

test("a label style changed changes every label in it; a new style of your own; and no serious accessibility problems", async () => {
  await openSheet("Pages");
  const note = page.getByRole("button", { name: "Note: Prices come from the Brief only, attached" });
  await note.click();
  const pane = page.getByRole("complementary", { name: "Label" });
  await pane.getByRole("heading", { name: "Note label" }).waitFor();
  // The Note style is open under the label: its fill changed, the note on the board is that colour.
  await pane.getByRole("radio", { name: "Blue" }).click();
  await serverHas(studio, `/api/designs/${designId}`, (d) => d.labelStyles.find((s) => s.id === "note").fill === "blue");
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".design-label[data-kind=note]")).backgroundColor === "rgb(31, 95, 209)");
  await pane.getByText("Changes all 1 Note label on this sheet.").waitFor();

  // A style of one's own, in the list with the four every sheet has.
  await pane.getByRole("button", { name: "New style" }).click();
  await pane.getByLabel("Name").first().fill("Needs copy");
  await pane.getByRole("radio", { name: "Status" }).click();
  await pane.getByRole("button", { name: "Make it" }).click();
  await serverHas(studio, `/api/designs/${designId}`, (d) => d.labelStyles.some((s) => s.name === "Needs copy" && s.kind === "status"));
  await pane.getByRole("button", { name: /^Needs copy/ }).waitFor();
  assert.deepEqual(await axeProblems(page), []);

  // The words changed in the pane.
  await pane.getByLabel("Text").fill("Prices from the Brief");
  await pane.getByLabel("Text").blur();
  await page.getByRole("button", { name: "Note: Prices from the Brief, attached" }).waitFor();
  // Delete, from the keys.
  await page.getByRole("button", { name: "Note: Prices from the Brief, attached" }).focus();
  await page.keyboard.press("Delete");
  await page.getByRole("button", { name: "Note: Prices from the Brief, attached" }).waitFor({ state: "detached" });
  await page.getByText("Deleted the Note label").waitFor();
});

for (const theme of ["day", "night"]) {
  test(`no serious accessibility problems on a sheet's tabs and labels in ${theme}`, async () => {
    await openSheet("Pages");
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.getByRole("button", { name: /^Callout: Check the headline/ }).waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(await axeProblems(page), []);
  });
}

test("review, one at a time: Review goes to each frame and section marked In review, tab by tab, with Back, Next and the arrows, and moves a chip on", async () => {
  const id = (await j("POST", `/api/projects/${projectId}/designs`, { name: "Review pass" })).body.id;
  const d = (await j("GET", `/api/designs/${id}`)).body;
  const [t1, t2] = d.tabs;
  const onTab = (t) => d.sections.filter((s) => s.tab === t.id);
  const first = onTab(t1)[0].frames[0], pages = onTab(t2)[0], home = pages.frames[0];
  assert.equal((await j("PATCH", `/api/designs/${id}`, { ops: [
    { op: "addLabel", style: "status", status: "In review", frame: first.id },
    { op: "addLabel", style: "status", status: "In review", section: pages.id },
    { op: "addLabel", style: "status", status: "In review", frame: home.id },
  ] })).status, 200);
  await page.goto(`${studio.url}/projects/${projectId}/designs/${id}?tab=${t2.id}`);
  const review = page.getByRole("button", { name: /^Review ?3 waiting$/ });
  await review.click();
  // From the first on the tab open: the Pages section's own chip, before its frames'.
  const bar = page.getByRole("toolbar", { name: "Review, one at a time" });
  await bar.getByText("2 of 3").waitFor();
  await bar.getByText(pages.name, { exact: true }).waitFor();
  await bar.getByRole("button", { name: "Next" }).click();
  await bar.getByText("3 of 3").waitFor();
  await bar.getByText(`in ${pages.name}`).waitFor();
  assert.equal(await bar.getByRole("button", { name: "Next" }).isDisabled(), true, "the last one");
  // Marked Approved: the chip moves on, Review counts one fewer, and the last one says so.
  await bar.getByRole("button", { name: "Mark Approved" }).click();
  await serverHas(studio, `/api/designs/${id}`, (x) => x.labels.find((l) => l.on?.frame === home.id)?.status === "Approved");
  await bar.locator(".design-review-chip", { hasText: "Approved" }).waitFor();
  await bar.getByRole("button", { name: /^Mark / }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: /^Review ?2 waiting$/ }).waitFor();
  // Back, to the other tab: its frame there, and the tab with it.
  await bar.getByRole("button", { name: "Back" }).click();
  await bar.getByRole("button", { name: "Back" }).click();
  await bar.getByText("1 of 3").waitFor();
  await bar.getByText(first.name, { exact: true }).waitFor();
  await page.waitForFunction((name) => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.includes(name), t1.name);
  // The arrows, and Escape to stop.
  await page.keyboard.press("ArrowRight");
  await bar.getByText("2 of 3").waitFor();
  await page.waitForFunction((name) => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.includes(name), t2.name);
  await page.keyboard.press("Escape");
  await bar.waitFor({ state: "detached" });
  assert.deepEqual(await axeProblems(page), []);
});
