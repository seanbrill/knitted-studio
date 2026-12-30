// A download from a design sheet shows it is working, saves the file when it is made, and says
// why in the server's own words when it is not. The server's answers are stood in for here: what
// the engine does with a big sheet is in test/design-export.test.mjs.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { launchBrowser, startStudio } from "./harness.mjs";

let studio, browser, page, projectId, designId;
const j = async (method, path, body) => {
  const res = await fetch(studio.url + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

before(async () => {
  studio = await startStudio();
  browser = await launchBrowser();
  page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  projectId = (await j("POST", "/api/projects", { name: "Big App" })).body.id;
  designId = (await j("POST", `/api/projects/${projectId}/designs`, { name: "App", start: "blank" })).body.id;
  await page.goto(`${studio.url}/projects/${projectId}/designs/${designId}`);
  await page.getByRole("button", { name: "Download" }).waitFor();
});
after(async () => { await browser?.close(); await studio?.stop(); });

const download = () => page.getByRole("button", { name: "Download" }).click();
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const job = (over) => ({ id: "jb_test", kind: "design-export", status: "running", error: null, progress: { done: 0, total: 1, current: "Starting" }, result: null, ...over });
/** The server's side of a download as a job: started, asked after, and the file. The studio's own routes answer the rest. */
async function standIn({ steps, file }) {
  const asked = [];
  let n = 0;
  await page.route("**/api/designs/*/exports", (route) => { asked.push(route.request().postDataJSON()); return route.fulfill(json(job({ status: "queued" }), 202)); });
  await page.route("**/api/jobs/jb_test", (route) => route.fulfill(json(steps[Math.min(n++, steps.length - 1)])));
  if (file) await page.route("**/api/jobs/jb_test/file", (route) => route.fulfill({ status: 200, headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${file}"` }, body: "PK" }));
  return asked;
}
const clear = async () => { await page.unroute("**/api/designs/*/exports"); await page.unroute("**/api/jobs/jb_test"); await page.unroute("**/api/jobs/jb_test/file").catch(() => {}); };

test("a finished download's file is served, and is a 404 with a message once it is gone", async () => {
  const started = await j("POST", `/api/designs/${designId}/exports`, { kind: "code" });
  assert.equal(started.status, 202);
  let done;
  for (let i = 0; i < 200 && !done; i++) {
    const got = (await j("GET", `/api/jobs/${started.body.id}`)).body;
    if (["done", "failed"].includes(got.status)) done = got;
    else await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(done.status, "done", done.error);
  assert.equal(done.result.file, undefined, "no path in the job");
  const file = await fetch(`${studio.url}/api/jobs/${done.id}/file`);
  assert.equal(file.status, 200);
  assert.match(file.headers.get("content-disposition"), /filename="app\.zip"/);
  assert.ok((await file.arrayBuffer()).byteLength > 100);
  rmSync(join(studio.home, "exports", "design-exports", done.id), { recursive: true, force: true });
  const gone = await fetch(`${studio.url}/api/jobs/${done.id}/file`);
  assert.equal(gone.status, 404);
  assert.deepEqual((await gone.json()).error, { kind: "not_found", message: "That download is not here any more. Make it again." });
});

test("a download shows its progress and can be cancelled, then is saved", async () => {
  const asked = await standIn({ file: "app.zip", steps: [
    job({ progress: { done: 1, total: 4, current: "Drawing sections/02-pages.png" } }),
    job({ progress: { done: 1, total: 4, current: "Drawing sections/02-pages.png" } }),
    job({ status: "done", progress: { done: 1, total: 1, current: "Done" }, result: { file: "/x/app.zip", name: "app.zip", mime: "application/zip", bytes: 2 } }),
  ] });
  await download();
  const [saved] = await Promise.all([page.waitForEvent("download"), (async () => {
    await page.getByRole("menuitem", { name: /^Everything/ }).click();
    const status = page.getByRole("status", { name: "Download in progress" });
    await status.waitFor();
    await status.getByText(/Putting everything together \(2 of 4\): Drawing sections\/02-pages\.png/).waitFor();
    assert.equal(await status.getByRole("button", { name: "Cancel" }).count(), 1);
    await status.waitFor({ state: "detached" });
  })()]);
  assert.equal(saved.suggestedFilename(), "app.zip");
  assert.deepEqual(asked, [{ kind: "bundle" }]);
  await clear();
});

test("Cancel stops a download that is stuck, and the next one can start at once", async () => {
  const asked = await standIn({ steps: [job()] });
  await page.route("**/api/jobs/jb_test", (route) => route.request().method() === "DELETE" ? route.fulfill(json(job({ status: "cancelled" }))) : route.fulfill(json(job())));
  await download();
  await page.getByRole("menuitem", { name: /^The code/ }).click();
  const status = page.getByRole("status", { name: "Download in progress" });
  await status.getByRole("button", { name: "Cancel" }).click();
  await status.waitFor({ state: "detached" });
  await download();
  await page.getByRole("menuitem", { name: /^The code/ }).click();
  await page.getByRole("status", { name: "Download in progress" }).waitFor();
  assert.equal(asked.length, 2, "the second download started without waiting for the first");
  await page.getByRole("button", { name: "Cancel" }).click();
  await clear();
});

test("a download that fails shows the server's message", async () => {
  await standIn({ steps: [job({ status: "failed", error: "Drawing the sheet took longer than 240 seconds and was stopped.", result: { kind: "export_timed_out" } })] });
  await download();
  await page.getByRole("menuitem", { name: /^The sheet, as a picture|^This tab/ }).click();
  await page.getByText("Drawing the sheet as a picture failed: Drawing the sheet took longer than 240 seconds and was stopped.").waitFor();
  assert.equal(await page.getByRole("status", { name: "Download in progress" }).count(), 0, "not working any more");
  await clear();
});

test("a sheet too big for one picture says so and offers a picture of each section", async () => {
  const asked = await standIn({ file: "app-sections.zip", steps: [job({ status: "failed", error: "This sheet is 4832 by 240000 pixels. One picture of it would have to be drawn at 7% of its size, too small to read. Export a picture of each section instead (a zip), or the code.", result: { kind: "picture_too_big" } })] });
  await download();
  await page.getByRole("menuitem", { name: /as a picture$/ }).click();
  await page.getByText(/too small to read\. Export a picture of each section instead/).waitFor();
  // The offer is a download of its own; the job the stand-in answers with is the same, so it fails the same way: the request is what is checked.
  await page.getByRole("button", { name: "A picture of each section" }).click();
  await new Promise((r) => setTimeout(r, 1500));
  assert.deepEqual(asked.map((a) => a.kind), ["picture", "pictures"]);
  await clear();
});
