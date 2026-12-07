// Review and the Trash, as a person uses them: knits waiting for review, one card at a time,
// moved with a drag, the keys and the buttons; Z undoing, the last first; Review these over the
// knits in Knits; the Trash, which restores, deletes one for good, and empties; and how long it
// keeps things, in Settings. Posting from Review is in social.e2e.mjs, where an account is connected.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { axeProblems, launchBrowser, serverHas, startStudio } from "./harness.mjs";

let studio, browser, page, projectId, knits;
const j = async (method, path, body) => {
  const res = await fetch(studio.url + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const knit = async (id) => (await j("GET", `/api/knits/${id}`)).body;
const front = () => page.locator(".review-card:not(.review-leaving)");
/** Drag the card in front by a share of its width or height, as a mouse would. */
async function swipe(dx, dy = 0) {
  const box = await front().boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  // At a hand's pace: a drag over a third of a second, not a flick.
  for (let i = 1; i <= 8; i++) { await page.mouse.move(x + (dx * box.width * i) / 8, y + (dy * box.height * i) / 8); await page.waitForTimeout(45); }
  await page.mouse.up();
}
const frontLabel = async () => (await front().getAttribute("aria-label")) ?? "";
const frontId = async () => (await front().getAttribute("data-knit")) ?? "";

before(async () => {
  studio = await startStudio();
  browser = await launchBrowser();
  page = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage();
  projectId = (await j("POST", "/api/projects", { name: "Review e2e", starter: "social" })).body.id;
  const patternId = (await j("GET", `/api/projects/${projectId}/patterns`)).body[0].id;
  const job = (await j("POST", `/api/patterns/${patternId}/knit`, { params: { format: "png", rows: ["One", "Two", "Three", "Four", "Five"].map((headline) => ({ headline })) } })).body;
  let jj;
  for (let i = 0; i < 480; i++) { jj = (await j("GET", `/api/jobs/${job.id}`)).body; if (["done", "failed", "cancelled"].includes(jj.status)) break; await new Promise((r) => setTimeout(r, 500)); }
  assert.equal(jj.status, "done", JSON.stringify(jj.error));
  knits = (await j("GET", `/api/projects/${projectId}/knits`)).body;
  assert.equal(knits.length, 5);
  // Four wait for review, as an automation's run leaves them; the fifth is an ordinary knit.
  const moved = (await j("POST", "/api/review", { ids: knits.slice(0, 4).map((k) => k.id), to: "waiting" })).body;
  assert.equal(moved.was.length, 4);
});
after(async () => { await browser?.close(); await studio?.stop(); });

test("Review is in the project's tabs and the rail with how many wait, one card at a time, and passes axe", async () => {
  await page.goto(`${studio.url}/projects/${projectId}/knits`);
  await page.getByRole("navigation", { name: "Project sections" }).getByRole("link", { name: /^Review.*4/ }).waitFor();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Review.*4/ }).waitFor();
  // In Knits, the ones waiting say so, and a chip lists only them.
  await page.getByRole("button", { name: /^Waiting for review/ }).click();
  assert.equal(await page.locator(".knit-chip[data-tone=review]").count(), 4);
  await page.getByRole("button", { name: "All knits" }).click();

  await page.getByRole("navigation", { name: "Project sections" }).getByRole("link", { name: /^Review/ }).click();
  await page.getByText("4 waiting").waitFor();
  await front().waitFor();
  await page.getByText("Approved knits stay in Knits, marked approved. To post one with Up, pick where posts go.").waitFor();
  await page.getByRole("radio", { name: "Keep it" }).and(page.locator("[aria-checked=true]")).waitFor();
  assert.deepEqual(await axeProblems(page), []);
});

test("a drag left moves the card to the Trash and right keeps it; the keys do the same, Space skips, and Z undoes each, the last first", async () => {
  await page.goto(`${studio.url}/projects/${projectId}/review`);
  await front().waitFor();
  const a = await frontId();
  assert.ok(knits.some((k) => k.id === a), "the card is one of the knits");

  await swipe(-0.5);
  await serverHas(studio, `/api/knits/${a}`, (k) => !!k.trashedAt);
  await page.getByText("3 waiting").waitFor();
  assert.ok(existsSync(join(studio.home, "projects", projectId)), "nothing is deleted for good");

  const b = await frontId();
  await swipe(0.5);
  await serverHas(studio, `/api/knits/${b}`, (k) => k.review === "approved" && k.approvedTo === "keep");

  // A small drag goes back where it was.
  const c = await frontId();
  await swipe(-0.1);
  assert.equal((await knit(c)).review, "waiting");
  assert.equal(await frontId(), c);

  await page.keyboard.press("ArrowLeft");
  await serverHas(studio, `/api/knits/${c}`, (k) => !!k.trashedAt);
  const d = await frontId();
  await page.keyboard.press(" ");
  await page.getByRole("status").filter({ hasText: /^Skipped/ }).waitFor();
  assert.equal((await knit(d)).review, "waiting", "skipping leaves it waiting");

  // Undo, the last move first: the trashed one comes back, waiting, in front.
  await page.getByRole("button", { name: /Undo: Moved to Trash/ }).waitFor();
  await page.keyboard.press("z");
  await serverHas(studio, `/api/knits/${c}`, (k) => !k.trashedAt && k.review === "waiting");
  assert.equal(await frontId(), c);
  await page.keyboard.press("z");
  await serverHas(studio, `/api/knits/${b}`, (k) => k.review === "waiting" && !k.approvedTo);
  await page.keyboard.press("Meta+z");
  await serverHas(studio, `/api/knits/${a}`, (k) => !k.trashedAt && k.review === "waiting");
  await page.getByText("4 waiting").waitFor();

  // The buttons do what the keys do.
  await page.getByRole("button", { name: /Keep it$|Approve$/ }).last().click();
  await page.getByText("3 waiting").waitFor();
  // Up, with nothing to post to, opens the post plan instead.
  await page.keyboard.press("ArrowUp");
  await page.getByRole("dialog", { name: "When approved posts go out" }).getByText("No account is connected yet.", { exact: false }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByText("3 waiting").waitFor();
});

test("E edits the post text in place, and Enter opens the knit", async () => {
  await page.goto(`${studio.url}/projects/${projectId}/review`);
  await front().waitFor();
  const frontIdNow = await frontId();
  const k = knits.find((x) => x.id === frontIdNow);
  await page.keyboard.press("e");
  const box = page.getByRole("textbox", { name: "The post text" });
  await box.fill("Words written in Review");
  // Typing in the box is only letters: Z and the arrows don't move the card.
  await box.press("z");
  await box.press("ArrowLeft");
  await page.getByRole("button", { name: "Save the words" }).click();
  await serverHas(studio, `/api/knits/${k.id}`, (x) => x.post.caption === "Words written in Reviewz");
  assert.equal((await knit(k.id)).review, "waiting");
  await page.keyboard.press("Enter");
  await page.getByRole("dialog", { name: k.label }).waitFor();
  await page.keyboard.press("Escape");
});

test("Review these goes through the knits in Knits: left moves one to the Trash, right keeps it", async () => {
  await page.goto(`${studio.url}/projects/${projectId}/knits`);
  await page.getByRole("button", { name: "Review these" }).click();
  const over = page.getByRole("dialog", { name: "Review these" });
  await over.getByText(/of 3 to go|of 4 to go|of 5 to go/).waitFor();
  const total = Number((await over.getByText(/to go$/).textContent()).match(/of (\d+)/)[1]);
  const firstId = await frontId();
  const first = knits.find((k) => k.id === firstId);
  await page.keyboard.press("ArrowLeft");
  await serverHas(studio, `/api/knits/${first.id}`, (k) => !!k.trashedAt);
  const secondId = await frontId();
  const second = knits.find((k) => k.id === secondId);
  await page.keyboard.press("ArrowRight");
  await serverHas(studio, `/api/knits/${second.id}`, (k) => k.review === "approved" && k.approvedTo === "keep");
  await over.getByText(`${total - 2} of ${total} to go`).waitFor();
  await page.keyboard.press("Escape");
  await over.waitFor({ state: "detached" });
  // The Trash has it, with its size, and Restore puts it back.
  await page.getByRole("button", { name: /^Trash/ }).click();
  await page.getByText(/in the Trash, [\d.]+ (KB|MB)\./).waitFor();
  await page.getByRole("button", { name: `Restore ${first.label}` }).click();
  await serverHas(studio, `/api/knits/${first.id}`, (k) => !k.trashedAt);
});

test("Move to Trash in Knits has Undo; the Trash deletes one for good, and Empty Trash the rest", async () => {
  await page.goto(`${studio.url}/projects/${projectId}/knits`);
  const k = knits[4];
  await page.getByRole("button", { name: `Actions for ${k.label}` }).first().click();
  await page.getByRole("menuitem", { name: "Move to Trash" }).click();
  await page.getByText(`Moved ${k.label} to the Trash`, { exact: false }).waitFor();
  await serverHas(studio, `/api/knits/${k.id}`, (x) => !!x.trashedAt);
  await page.getByRole("button", { name: "Undo" }).click();
  await serverHas(studio, `/api/knits/${k.id}`, (x) => !x.trashedAt);

  // Two in the Trash: one deleted for good from its menu, then Empty Trash takes the other.
  for (const x of knits.slice(3, 5)) await j("DELETE", `/api/knits/${x.id}?what=all`);
  await page.reload();
  await page.getByRole("button", { name: /^Trash/ }).click();
  await page.getByRole("button", { name: `More for ${knits[4].label}` }).click();
  await page.getByRole("menuitem", { name: "Delete forever" }).click();
  await page.getByRole("dialog", { name: `Delete ${knits[4].label} for good?` }).getByRole("button", { name: "Delete forever" }).click();
  await page.getByText(/^Deleted 1 file for good/).waitFor();
  assert.equal((await j("GET", `/api/knits/${knits[4].id}`)).status, 404);
  await page.getByRole("button", { name: "Empty Trash" }).click();
  await page.getByRole("dialog", { name: "Empty the Trash?" }).getByRole("button", { name: "Empty Trash" }).click();
  await page.getByText("The Trash is empty").waitFor();
  assert.equal((await j("GET", `/api/knits/${knits[3].id}`)).status, 404);
  assert.deepEqual(await axeProblems(page), []);
});

test("Settings, Storage: how long the Trash keeps things", async () => {
  await page.goto(`${studio.url}/settings?tab=storage`);
  await page.getByRole("combobox", { name: "Empty the Trash after" }).click();
  await page.getByRole("option", { name: "7 days" }).click();
  await serverHas(studio, "/api/storage", (s) => s.trashDays === 7);
  await page.getByText("The Trash keeps knits 7 days.").waitFor();
});

test("every project's Review: grouped by project, and empty when nothing waits", async () => {
  await page.goto(`${studio.url}/review`);
  await page.getByRole("heading", { name: "Review", level: 1 }).waitFor();
  await front().waitFor();
  assert.match(await frontLabel(), /, in Review e2e$/);
  // Nothing else waits: keys pressed as fast as they come each move a card, none lost.
  const left = Number(((await page.getByText(/^\d+ waiting$/).textContent()) ?? "0").split(" ")[0]);
  assert.ok(left >= 2, `${left} waiting`);
  for (let i = 0; i < left; i++) await page.keyboard.press("ArrowRight");
  await page.getByText("Nothing left to review").waitFor();
  await serverHas(studio, "/api/review?only=counts", (r) => r.total === 0);
});
