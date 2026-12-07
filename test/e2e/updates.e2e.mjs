// Updates, as the desktop app shows them: the version by the logo, with a dot when a newer one
// is out, and the card at the foot of the sidebar from the one question (whether to look by
// itself) through a new version, its download, ready to restart, and once, that it worked.
// The app is stood in for: the page gets a window.knittedDesktop like preload.cjs gives it,
// whose state the test sets, and which notes what the page asked for.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { axeProblems, launchBrowser, startStudio } from "./harness.mjs";

let studio, browser, page, current;
const NOTES = "# knitted 9.9.9\n\n_2026-12-07_\n\nModels name themselves for their work\n\n- A model names itself for its work before it starts.\n- What a model is doing names pages as you see them.\n- Follow stands on a sheet's tabs.\n- A fourth thing, only in What's new.\n";

/** Sets the stand-in app's state, as update.mjs would send it. */
const set = (s) => page.evaluate((v) => window.__update.set(v), { current, auto: true, ask: false, ...s });
const asked = () => page.evaluate(() => window.__update.calls.splice(0));
const nav = () => page.getByRole("navigation", { name: "Main" });

before(async () => {
  studio = await startStudio();
  browser = await launchBrowser();
  page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
});
after(async () => { await browser?.close(); await studio?.stop(); });

test("in a browser there is no app to update: the version shows, and nothing else", async () => {
  await page.goto(studio.url);
  const pill = nav().locator(".version-pill");
  await pill.waitFor();
  current = (await pill.innerText()).trim();
  assert.match(current, /^\d+\.\d+\.\d+/);
  assert.equal(await pill.evaluate((e) => e.tagName), "SPAN", "no newer version, so not a button");
  assert.equal(await nav().locator(".update-card").count(), 0);
});

test("the app asks once whether to look by itself, then shows a new version, downloads it and restarts into it", async () => {
  await page.addInitScript(() => {
    const subs = new Set(), calls = [];
    let state = { phase: "idle", current: "0.0.0", auto: null, ask: false };
    const answer = (verb) => async (...a) => { calls.push(a.length ? `${verb} ${a.join(" ")}` : verb); return state; };
    window.__update = { calls, set(s) { state = s; for (const cb of subs) cb(s); } };
    window.knittedDesktop = {
      platform: "darwin",
      update: {
        state: async () => state, check: answer("check"), install: answer("install"), cancel: answer("cancel"),
        restart: answer("restart"), dismiss: answer("dismiss"), auto: answer("auto"),
        onChange: (cb) => { subs.add(cb); return () => subs.delete(cb); },
      },
    };
  });
  await page.goto(studio.url);
  await nav().locator(".version-pill").waitFor();

  // Never asked: the card asks, and the answer goes to the app.
  await set({ phase: "idle", auto: null, ask: true });
  const card = nav().getByRole("region", { name: "Updates" });
  await card.getByText("Look for new versions by itself?").waitFor();
  assert.match(await card.innerText(), /sends nothing about your work/);
  assert.deepEqual(await axeProblems(page), []);
  await card.getByRole("button", { name: "Check automatically" }).click();
  assert.deepEqual(await asked(), ["auto true"]);
  await set({ phase: "idle" });
  await card.waitFor({ state: "detached" });

  // A new version: a dot on the version, and the card with its notes, three at most.
  await set({ phase: "available", version: "9.9.9", notes: NOTES, size: 140e6 });
  const offer = nav().getByRole("status", { name: "A new version" });
  await offer.waitFor();
  const text = await offer.innerText();
  assert.match(text, /New version/);
  assert.match(text, /knitted 9\.9\.9/);
  assert.match(text, new RegExp(`you have ${current.replace(/\./g, "\\.")}`));
  assert.match(text, /Models name themselves for their work/);
  assert.equal(await offer.locator("li").count(), 3);
  const pill = nav().getByRole("button", { name: `9.9.9 is out, you have ${current}. What's new` });
  assert.equal(await pill.locator(".update-dot").count(), 1);
  assert.deepEqual(await axeProblems(page), []);

  // What's new has every item, and Update and restart from there.
  await pill.click();
  const dialog = page.getByRole("dialog", { name: "What's new in knitted 9.9.9" });
  await dialog.waitFor();
  assert.equal(await dialog.locator("li").count(), 4);
  assert.match(await dialog.innerText(), /you have/);
  assert.deepEqual(await axeProblems(page), []);
  await dialog.getByRole("button", { name: "Update and restart" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await asked(), ["install"]);

  // Downloading: how far, and Cancel.
  await set({ phase: "downloading", version: "9.9.9", got: 70e6, total: 140e6, startedAt: Date.now() - 10_000 });
  const going = nav().getByRole("status", { name: "Downloading 9.9.9" });
  await going.waitFor();
  assert.match(await going.innerText(), /66\.8 of 133\.5 MB|67 of 134 MB|66\.8 of 134 MB/);
  assert.match(await going.innerText(), /about \d+ s left/);
  await going.getByRole("button", { name: "Cancel" }).click();
  assert.deepEqual(await asked(), ["cancel"]);

  // Ready: with no knit running, one press restarts.
  await set({ phase: "ready", version: "9.9.9", notes: NOTES });
  const ready = nav().getByRole("status", { name: "9.9.9 is ready" });
  await ready.waitFor();
  assert.match(await ready.innerText(), /The checksum matches/);
  await ready.getByRole("button", { name: "Restart to update" }).click();
  assert.deepEqual(await asked(), ["restart false"]);

  // After the restart, once: it worked, with What's new.
  await set({ phase: "updated", version: "9.9.9", from: "9.9.8", notes: NOTES });
  const done = nav().getByRole("status", { name: "Updated to 9.9.9" });
  await done.waitFor();
  await done.getByRole("button", { name: /What.s new/ }).click();
  const after = page.getByRole("dialog", { name: "What's new in knitted 9.9.9" });
  assert.match(await after.innerText(), /you had 9\.9\.8/);
  await after.getByRole("button", { name: "Close" }).first().click();
  await done.getByRole("button", { name: "Dismiss" }).click();
  assert.deepEqual(await asked(), ["dismiss"]);

  // A copy that cannot replace itself is sent to the Download page.
  await set({ phase: "manual", version: "9.9.9", notes: null, message: "Move knitted to your Applications folder and open it from there.", page: "https://knitted.filefreak.page/download/" });
  const manual = nav().getByRole("status", { name: "A new version" });
  await manual.getByText("Move knitted to your Applications folder").waitFor();
  assert.equal(await manual.getByRole("link", { name: /Download page/ }).getAttribute("href"), "https://knitted.filefreak.page/download/");
  await manual.getByRole("button", { name: "Hide until the next version" }).click();
  assert.deepEqual(await asked(), ["dismiss"]);

  // Failed: says why, red dot, Try again.
  await set({ phase: "failed", version: "9.9.9", mismatch: true, message: "The download is not the file the release lists.", page: "https://knitted.filefreak.page/download/" });
  const failed = nav().getByRole("status", { name: "The update did not finish" });
  await failed.getByText("The download did not match").waitFor();
  assert.equal(await nav().locator(".version-pill .update-dot[data-failed]").count(), 1);
  await failed.getByRole("button", { name: "Try again" }).click();
  assert.deepEqual(await asked(), ["install"]);

  // The sidebar collapsed: a button with a dot says it.
  await set({ phase: "ready", version: "9.9.9" });
  await nav().getByRole("button", { name: "Collapse sidebar" }).click();
  await nav().getByRole("button", { name: "Restart to update to 9.9.9" }).waitFor();
  assert.deepEqual(await axeProblems(page), []);
  await nav().getByRole("button", { name: "Expand sidebar" }).click();
});

test("Settings, About checks for updates, and turns looking by itself on and off", async () => {
  await page.goto(`${studio.url}/settings?tab=about`);
  await page.getByRole("heading", { name: "About" }).waitFor();
  await set({ phase: "current", auto: true });
  await page.getByText(`Up to date: ${current} is the newest version.`).waitFor();
  await page.getByRole("button", { name: "Check for updates" }).click();
  const look = page.getByRole("switch", { name: "Look for new versions by itself" });
  assert.equal(await look.getAttribute("aria-checked"), "true");
  await look.click();
  assert.deepEqual(await asked(), ["check", "auto false"]);
  assert.deepEqual(await axeProblems(page), []);
});
