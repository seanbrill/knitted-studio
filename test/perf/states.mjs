// Puts the fixture library in one of the three states a board can be opened in.
//
//   KNITTED_HOME=<fixture> node test/perf/states.mjs cold
//   KNITTED_HOME=<fixture> node test/perf/states.mjs warm-server  [--url=<studio>]
//   KNITTED_HOME=<fixture> node test/perf/states.mjs warm-browser [--url=<studio>]
//   KNITTED_HOME=<fixture> node test/perf/states.mjs open         [--url=<studio>]
//   KNITTED_HOME=<fixture> node test/perf/states.mjs status
//
// cold          No pictures on disk and no kept heights: the library as the build left it. Run with no studio up.
// warm-server   Every frame drawn once and every Yarn picture made, so the server's disk holds them, and every
//               frame's height is kept. The browser is not involved.
// warm-browser  warm-server, then a browser profile of the library's own opens the sheet once, so its HTTP
//               cache holds what the server sent. `open` opens the sheet in that same profile and says how it went.
//
// warm-server, warm-browser and open use the studio `serve.mjs` is running (or --url), and start one of their
// own, on the same port, when there is none. The HTTP cache is kept by address: keep the port the same.

import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { api, args, fail, requireFixtureHome, runningStudio, serve, sleep } from "./lib.mjs";

const { flags, rest } = args();
const { home, fixture } = requireFixtureHome();
const PROFILE = join(home, "perf-browser-profile");
const SHEETS = join(home, "cache", "sheets");
const yarnDir = join(home, "projects", fixture.projectId, "yarn", ".thumbs");

/** Files in the folder a picture of the fixture is kept in, by how they are made. */
function onDisk() {
  const count = (dir, keep) => (existsSync(dir) ? readdirSync(dir).filter(keep) : []);
  const sheets = count(join(SHEETS, fixture.designId), (f) => f.endsWith(".webp"));
  const derived = count(yarnDir, (f) => /\.(large|tile|top)\.webp$/.test(f));
  const db = new DatabaseSync(join(home, "knitted.db"), { readOnly: true });
  let heights;
  try { heights = db.prepare("select count(*) n from design_sizes where design_id = ?").get(fixture.designId).n; } finally { db.close(); }
  return { framePictures: sheets.length, yarnPictures: derived.length, keptHeights: heights, browserProfile: existsSync(PROFILE) };
}

function cold() {
  rmSync(SHEETS, { recursive: true, force: true });
  rmSync(PROFILE, { recursive: true, force: true });
  rmSync(join(home, "projects", fixture.projectId, ".pages"), { recursive: true, force: true });
  if (existsSync(yarnDir)) for (const f of readdirSync(yarnDir)) if (/\.(large|tile|top)\.webp$/.test(f)) rmSync(join(yarnDir, f), { force: true });
  const db = new DatabaseSync(join(home, "knitted.db"));
  try { db.exec("pragma busy_timeout = 10000"); db.prepare("delete from design_sizes where design_id = ?").run(fixture.designId); } finally { db.close(); }
}

async function withStudio(fn) {
  const given = flags.url || (await runningStudio(home))?.url;
  if (given) return fn(given);
  const studio = await serve(home, { prod: !!flags.prod });
  try { return await fn(studio.url); } finally { studio.stop(); }
}

/** Everything a board would ask the server for, asked: the heights, each frame's picture, each Yarn picture. */
async function warmServer(url) {
  const j = api(url);
  const t = Date.now();
  await j("POST", `/api/designs/${fixture.designId}/measure`);
  const meta = await j("GET", `/api/designs/${fixture.designId}/board`);
  const frames = meta.sections.flatMap((s) => s.frames);
  // A few at a time: each is drawn in the shared browser, and a hundred at once would only queue.
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < frames.length; i = next++) {
      // A frame drawn while the shared browser is busy can fail once; it is asked for again, and the last answer is said.
      for (let attempt = 1; ; attempt++) {
        const res = await fetch(`${url}/api/designs/${fixture.designId}/frames/${frames[i].id}/thumb`);
        const text = res.ok ? (await res.arrayBuffer(), "") : await res.text();
        if (res.ok) break;
        if (attempt === 3) throw new Error(`The picture of ${frames[i].id} answered ${res.status}: ${text.slice(0, 300)}`);
        await sleep(1000);
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  for (const id of fixture.photoIds) for (const size of ["large", "tile", "top"]) await (await fetch(`${url}/api/yarn/${id}/thumb?size=${size}`)).arrayBuffer();
  const after = await j("GET", `/api/designs/${fixture.designId}/board`);
  const heights = after.sections.flatMap((s) => s.frames).filter((f) => f.layered && !f.of).map((f) => f.measured).filter(Boolean).sort((a, b) => a - b);
  console.log(`warm server: ${frames.length} frames drawn in ${((Date.now() - t) / 1000).toFixed(1)}s`);
  if (heights.length) console.log(`layered pages measured: ${heights.length}, ${heights[0]} to ${heights[heights.length - 1]} px tall (the fixture aims for 3000 to 7000)`);
}

/** Opens the sheet in a browser profile of the library's own, and reports how it loaded. */
async function openSheet(url, { scroll = true } = {}) {
  const { chromium } = await import("playwright");
  const context = await chromium.launchPersistentContext(PROFILE, { viewport: { width: 1600, height: 1000 } });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    let requests = 0, cached = 0, bytes = 0;
    cdp.on("Network.requestWillBeSent", () => requests++);
    cdp.on("Network.requestServedFromCache", () => cached++);
    cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength; });
    const started = Date.now();
    await page.goto(`${url}/projects/${fixture.projectId}/designs/${fixture.designId}`, { waitUntil: "load", timeout: 180_000 });
    await page.waitForFunction(() => document.documentElement.dataset.hydrated === "true", null, { timeout: 60_000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 120_000 }).catch(() => {});
    if (scroll) {
      // A board draws what is in view: moving across it is what asks for the rest.
      for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 1400); await sleep(400); }
      await page.waitForLoadState("networkidle", { timeout: 120_000 }).catch(() => {});
    }
    return { ms: Date.now() - started, requests, servedFromCache: cached, kilobytesOverTheNetwork: Math.round(bytes / 1024) };
  } finally { await context.close(); }
}

const command = rest[0];
try {
  if (command === "cold") {
    if (await runningStudio(home)) throw new Error("A studio is running on this library: stop it first (serve.mjs stop), so it does not keep what it holds in memory.");
    cold();
    console.log("cold", JSON.stringify(onDisk()));
  } else if (command === "warm-server") {
    await withStudio(warmServer);
    console.log("warm-server", JSON.stringify(onDisk()));
  } else if (command === "warm-browser") {
    await withStudio(async (url) => {
      await warmServer(url);
      rmSync(PROFILE, { recursive: true, force: true });
      console.log("first open (primes the HTTP cache):", JSON.stringify(await openSheet(url)));
    });
    console.log("warm-browser", JSON.stringify(onDisk()), "- open again in the same profile with: states.mjs open");
  } else if (command === "open") {
    await withStudio(async (url) => console.log("open:", JSON.stringify(await openSheet(url))));
  } else if (command === "status") {
    console.log(JSON.stringify(onDisk()), `fixture ${home} (${statSync(home).isDirectory() ? "ok" : "?"})`);
  } else fail("Usage: KNITTED_HOME=<fixture> node test/perf/states.mjs cold|warm-server|warm-browser|open|status");
} catch (e) { fail(e); }
