// End-to-end harness: the real studio, a real browser, a throwaway library.
//
// Starts `next dev` on a free port with KNITTED_HOME pointed at a temp dir, so a
// test can create projects and upload files without touching anyone's real
// library, and tears it all down after. Run with `npm run test:e2e`; kept out
// of `npm test` because it needs Chromium installed.

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "../lib/scan.mjs";

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

export async function startStudio({ prod = process.env.KNITTED_E2E_PROD === "1", env: extra = {} } = {}) {
  const home = await mkdtemp(join(tmpdir(), "knitted-e2e-"));
  const port = await freePort();
  // Secrets go to a folder of the test's own, never to the Keychain of whoever runs it.
  const env = { ...process.env, KNITTED_HOME: home, KNITTED_SECRETS_DIR: join(home, "test-secrets"), PORT: String(port), HOSTNAME: "127.0.0.1", NEXT_TELEMETRY_DISABLED: "1", ...extra };
  delete env.ELECTRON_RUN_AS_NODE;
  // `detached` makes the server the leader of its own process group, so stop()
  // can kill the group. `next dev` spawns a `next-server` child, and killing only
  // the parent orphans it: every run leaked a server, and after a dozen runs the
  // machine was at load 23 and every test took a minute.
  const child = prod
    ? spawn(process.execPath, [join(ROOT, "dist/app/apps/studio/server.js")], { env, stdio: ["ignore", "pipe", "pipe"], detached: true })
    : spawn(process.execPath, [join(ROOT, "node_modules/next/dist/bin/next"), "dev", "-p", String(port), "-H", "127.0.0.1"], {
        cwd: join(ROOT, "apps/studio"), env, stdio: ["ignore", "pipe", "pipe"], detached: true,
      });
  const killGroup = () => { try { process.kill(-child.pid, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch {} } };
  process.once("exit", killGroup);
  let log = "";
  child.stdout.on("data", (d) => (log = (log + d).slice(-4000)));
  child.stderr.on("data", (d) => (log = (log + d).slice(-4000)));
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 90_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`studio exited early\n${log}`);
    try { if ((await fetch(`${url}/api/health`)).ok) break; } catch {}
    if (Date.now() > deadline) { killGroup(); throw new Error(`studio did not start\n${log}`); }
    await new Promise((r) => setTimeout(r, 300));
  }
  return {
    url, home, log: () => log,
    async stop() {
      killGroup();
      child.stdout.destroy();
      child.stderr.destroy();
      await rm(home, { recursive: true, force: true });
    },
  };
}

/**
 * Wait until what the server answers at `path` passes `check`, polling from the test.
 * Not page.waitForFunction: given an async check, it returns after the first answer,
 * true or not, so a wait written that way can never fail (test/e2e-waits.test.mjs).
 */
export async function serverHas(studio, path, check, { timeout = 30_000 } = {}) {
  const end = Date.now() + timeout;
  let last;
  for (;;) {
    try {
      last = await (await fetch(studio.url + path)).json();
      let ok = false;
      try { ok = check(last); } catch { /* not there yet */ }
      if (ok) return last;
    } catch (e) { last = String(e); }
    if (Date.now() > end) throw new Error(`The server never answered ${path} as the test expects, in ${timeout / 1000}s. Its last answer: ${JSON.stringify(last)?.slice(0, 400)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * Wait until the page has hydrated: the app sets data-hydrated on <html> once React has attached
 * its handlers. Before that a button is on screen and a click on it does nothing.
 */
export async function hydrated(page) {
  await page.waitForFunction(() => document.documentElement.dataset.hydrated === "true");
}

/**
 * goto and reload wait for hydration when the answer is an app page, so the first action on
 * every page is safe. A test that opens something that is not the app (a file, JSON) is left alone.
 */
function waitsForHydration(page) {
  for (const name of ["goto", "reload"]) {
    const original = page[name].bind(page);
    page[name] = async (...args) => {
      const response = await original(...args);
      if (response?.ok() && (response.headers()["content-type"] ?? "").includes("text/html") && !page.url().startsWith("about:")) {
        const isApp = await page.evaluate(() => document.documentElement.hasAttribute("data-theme"));
        if (isApp) await hydrated(page);
      }
      return response;
    };
  }
  return page;
}

export async function launchBrowser() {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const context = await newContext(...args);
    const newPage = context.newPage.bind(context);
    context.newPage = async () => waitsForHydration(await newPage());
    return context;
  };
  const newPage = browser.newPage.bind(browser);
  browser.newPage = async (...args) => waitsForHydration(await newPage(...args));
  return browser;
}

/** Serious and critical axe violations on the current page, as readable strings. */
export async function axeProblems(page) {
  const { default: AxeBuilder } = await import("@axe-core/playwright");
  // Things arrive with a short fade: mid-fade, text is not its colour yet. Wait for the ones that end,
  // then for a quarter of a second with none starting: what loads late fades in after the first wait
  // (Ask's welcome waits for the settings), and axe read it mid-fade, as too faint to read.
  // Only those still going: one that keeps its end (fill: both) stays listed once it has finished.
  const fading = () => page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.playState !== "finished" && a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))).then((a) => a.length));
  for (let i = 0; i < 12; i++) {
    if (await fading()) continue;
    await page.waitForTimeout(250);
    if (!(await fading())) break;
  }
  // A page changed in place gets its <title> a moment after the rest: Next puts the new one in.
  await page.waitForFunction(() => document.title.length > 0, null, { timeout: 5000 }).catch(() => {});
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  return r.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id} (${v.impact}): ${v.help} [${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}]`);
}

/**
 * Drag one thing onto another as a hand does. Playwright's dragTo jumps there in one move, and
 * under load Chromium sometimes never starts the drag; a short move first starts it. Things that
 * slide in are let settle first, or the target is not where its box says. Over the target, the
 * pointer moves a few times: a second hover at the same point is no move at all, so the target
 * could miss the dragover that lets it take the drop, which is how "Moved it into Spring" never came.
 */
export async function drag(page, from, to) {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))));
  await from.hover();
  await page.mouse.down();
  const b = await from.boundingBox();
  await page.mouse.move(b.x + b.width / 2 + 10, b.y + b.height / 2 + 10, { steps: 5 });
  await to.hover();
  const t = await to.boundingBox();
  const x = t.x + t.width / 2, y = t.y + t.height / 2;
  for (const [dx, dy] of [[-4, -2], [3, 1], [0, 0]]) await page.mouse.move(x + dx, y + dy, { steps: 2 });
  await page.mouse.up();
}

/**
 * The names in a zip file and the bytes of one of them, read in Node: the sandbox has no `unzip`.
 * Reads the central directory, so it works on a zip written with data descriptors too.
 */
export function zipEntries(file) {
  const buf = readFileSync(file);
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error(`${file} is not a zip file`);
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error(`${file}: a broken central directory`);
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28), extraLen = buf.readUInt16LE(at + 30), noteLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const packed = buf.subarray(start, start + size);
    entries.set(name, () => (method === 0 ? packed : inflateRawSync(packed)));
    at += 46 + nameLen + extraLen + noteLen;
  }
  return entries;
}
export const zipNames = (file) => [...zipEntries(file).keys()];
export const zipRead = (file, name) => {
  const read = zipEntries(file).get(name);
  if (!read) throw new Error(`${file} has no ${name}`);
  return read();
};
