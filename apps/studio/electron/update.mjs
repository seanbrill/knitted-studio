// Updates. The app reads the release folder on FileFreak, where scripts/publish-release.mjs
// puts each version's installers, so a release is offered the moment its files are up,
// without waiting for the website to be built again. The folder is public, so it is read
// with no key, through the public answers FileFreak's own pages and its SDK's get() read.
// When there is a newer version it downloads that version's file for this computer,
// checks it against the SHA-256 in that version's SHA256SUMS.txt, puts it in place and
// restarts. If the folder cannot be read, it asks the website's /releases.json, the list
// the Download page shows, which is built from the same folder.
//
// Not electron-updater: on a Mac it needs a paid Apple certificate (Squirrel.Mac refuses
// an ad-hoc signed app), and the release list already says everything it would need.
// Electron is passed in, so test/update.test.mjs can load this file in plain Node.
//
// Checking is the person's choice. The privacy page promises that nothing leaves the
// computer unless they send it, so the app asks once whether to look by itself (a card at
// the foot of the sidebar), the menu and Settings, About can change the answer, and Check
// for Updates always works.
//
// It reports a state the window shows (Updates.tsx, through preload.cjs): the version by
// the logo gets a dot when a newer one is out, and the card at the foot of the sidebar
// says what it has, downloads it, and restarts into it once no knit is running.
//
//   macOS    the .zip, unzipped in userData, its signature and bundle id checked, then
//            swapped for the knitted.app that is running.
//   Windows  the installer, run silently: it closes this copy, installs and starts the new.
//   Linux    the AppImage, written over the one that is running (process.env.APPIMAGE).
// A copy that cannot replace itself (a Mac copy run from the disk image, a folder it
// cannot write to, a Linux copy that is not an AppImage) sends the person to the Download
// page instead.

import { createHash } from "node:crypto";
import { execFile, execFileSync, spawn } from "node:child_process";
import { accessSync, chmodSync, constants, createWriteStream, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export const SITE = "https://knitted.filefreak.page";
export const DOWNLOAD_PAGE = `${SITE}/download/`;
/** Looking by itself, it looks every 30 minutes, so a new version shows within the half hour. */
export const EVERY = 30 * 60 * 1000;
/** And when the computer wakes or the window comes to the front, if it last looked this long ago. */
export const AGAIN = 10 * 60 * 1000;
const NOTES_MAX = 64 * 1024;
/** Where FileFreak answers for public files, and the release folder, one v<version> folder in it per release. */
export const FILES = "https://filefreak.link";
export const RELEASES = "5bb0d646-3b13-46ea-9e6f-d9963887d32c";

const parse = (v) => {
  const s = String(v).replace(/^v/, "");
  const i = s.indexOf("-");
  return { nums: (i < 0 ? s : s.slice(0, i)).split(".").map(Number), pre: i < 0 ? null : s.slice(i + 1) };
};

/** Is version b newer than version a? 0.2.0 is newer than 0.2.0-beta.1, which is newer than 0.1.9. */
export function newer(a, b) {
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (y.nums[i] || 0) - (x.nums[i] || 0);
    if (d) return d > 0;
  }
  if (x.pre === y.pre) return false;
  if (y.pre === null) return true;
  if (x.pre === null) return false;
  return y.pre.localeCompare(x.pre, "en", { numeric: true }) > 0;
}

/** A release's file for this copy's system and chip, or null. Windows on Arm runs the x64 installer. */
export function fileFor(release, platform, arch) {
  const files = release?.files ?? [];
  const find = (system, ext, chip) => files.find((f) => f.system === system && String(f.name).toLowerCase().endsWith(ext) && (f.arch === chip || f.arch === null));
  if (platform === "darwin") return find("macOS", ".zip", arch) ?? null;
  if (platform === "win32") return find("Windows", ".exe", arch) ?? (arch === "arm64" ? find("Windows", ".exe", "x64") : undefined) ?? null;
  if (platform === "linux") return find("Linux", ".appimage", arch) ?? null;
  return null;
}

/**
 * The releases newer than `current` that it may be offered, newest first. Test versions
 * (0.2.0-beta.1) are only offered to a copy that is itself a test version.
 */
export function offered(releases, current) {
  const testing = String(current).includes("-");
  return (Array.isArray(releases) ? releases : [])
    .filter((r) => r && (testing || !String(r.version).includes("-")) && newer(current, r.version))
    .sort((a, b) => (newer(a.version, b.version) ? 1 : newer(b.version, a.version) ? -1 : 0));
}

/** The newest release newer than `current` with a file for this computer, or null. */
export function pickUpdate(releases, current, platform, arch) {
  for (const r of offered(releases, current)) {
    const file = fileFor(r, platform, arch);
    if (file) return { version: String(r.version), file, notes: typeof r.notes === "string" ? r.notes.slice(0, NOTES_MAX) : null };
  }
  return null;
}

/** Only a file whose SHA-256 the release list records can be checked, so only that is installed. */
export const checkable = (file) => /^[0-9a-f]{64}$/i.test(String(file?.sha256));

// The release folder, as FileFreak's public answers give it. A file's system and chip come
// from its name, as the site's list says them (apps/site/scripts/releases-lib.mjs:
// test/update.test.mjs holds the two to the same answers).
const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SYSTEMS = [[/\.dmg$|\.zip$/i, "macOS"], [/\.exe$|\.msi$/i, "Windows"], [/\.appimage$|\.deb$|\.rpm$/i, "Linux"]];
const systemOf = (name) => (/\.zip$/i.test(name) && /linux/i.test(name) ? "Linux" : /\.zip$/i.test(name) && /win/i.test(name) ? "Windows" : SYSTEMS.find(([re]) => re.test(name))?.[1] ?? null);
const archOf = (name) => (/[-_.](arm64|aarch64)[-_.]/i.test(name) ? "arm64" : /[-_.](x64|x86_64|amd64)[-_.]/i.test(name) ? "x64" : null);
const raw = (id) => `${FILES}/api/public/files/${id}/raw`;

async function ask(fetch, url, as = "json") {
  const res = await fetch(url, { headers: { accept: as === "json" ? "application/json" : "text/plain" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`FileFreak answered ${res.status} for the release folder.`);
  return as === "json" ? res.json() : res.text();
}

/** Everything directly in a public folder, every page of its listing. */
async function listing(fetch, id) {
  const items = [];
  for (let offset = 0; offset !== null;) {
    const page = await ask(fetch, `${FILES}/api/public/files/${id}/items?offset=${offset}&limit=200`);
    if (!Array.isArray(page?.items) || !(page.nextOffset === null || page.nextOffset > offset)) throw new Error("FileFreak's answer is not the release folder's listing.");
    items.push(...page.items.filter((i) => i && UUID.test(String(i.id)) && typeof i.name === "string"));
    offset = page.nextOffset;
  }
  return items;
}

/** The release folder's versions, from its v<version> folders. */
export async function versionsIn(fetch, folder = RELEASES) {
  return (await listing(fetch, folder)).filter((i) => i.kind === "folder" && VERSION.test(i.name)).map((i) => ({ version: i.name.replace(/^v/, ""), id: i.id }));
}

/**
 * A version's installers, as the site's list has them, each with the SHA-256 its folder's
 * SHA256SUMS.txt records. publish-release.mjs sends that file last, so until it is there
 * the version is still going up (finished: false). Its notes are NOTES.md, the version's
 * entry in the changelog, when the release has them (0.1.67 on).
 */
export async function releaseIn(fetch, { version, id }) {
  const files = (await listing(fetch, id)).filter((i) => i.kind === "file");
  const sums = files.find((i) => i.name === "SHA256SUMS.txt");
  const hashes = new Map();
  for (const line of sums ? (await ask(fetch, raw(sums.id), "text")).split("\n") : []) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/i.exec(line.trim());
    if (m) hashes.set(m[2], m[1].toLowerCase());
  }
  const notesFile = files.find((i) => i.name === "NOTES.md");
  const notes = notesFile ? await ask(fetch, raw(notesFile.id), "text").then((t) => t.slice(0, NOTES_MAX), () => null) : null;
  return {
    version,
    finished: !!sums,
    notes,
    files: files.filter((i) => systemOf(i.name)).map((i) => ({ system: systemOf(i.name), arch: archOf(i.name), name: i.name, url: raw(i.id), sha256: hashes.get(i.name) ?? "not recorded", size: Number(i.sizeBytes) || null })),
  };
}

/** A version's notes from the release folder, or null: for "Updated to" after an update. */
export async function notesOf(fetch, version, folder = RELEASES) {
  const v = (await versionsIn(fetch, folder)).find((x) => x.version === String(version).replace(/^v/, ""));
  return v ? (await releaseIn(fetch, v)).notes : null;
}

/** pickUpdate, from the release folder itself. Only the versions it may offer are opened, newest first. */
export async function latest(fetch, current, platform, arch, folder = RELEASES) {
  for (const v of offered(await versionsIn(fetch, folder), current)) {
    const release = await releaseIn(fetch, v);
    if (!release.finished) continue;
    const found = pickUpdate([release], current, platform, arch);
    if (found) return found;
  }
  return null;
}

const run = (cmd, args) => new Promise((ok, fail) => execFile(cmd, args, { maxBuffer: 1 << 20 }, (e, out, err) => (e ? fail(new Error(`${basename(cmd)}: ${String(err || e.message).trim()}`)) : ok(String(out)))));
const plist = async (app, key) => (await run("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", join(app, "Contents/Info.plist")])).trim();
const writable = (p) => { try { accessSync(p, constants.W_OK); return true; } catch { return false; } };

/**
 * The app macOS is really running. A downloaded app opened where it was downloaded runs
 * from a read-only copy (App Translocation, at .../AppTranslocation/<id>/d/knitted.app);
 * the copy is mounted from the real one, and the mount says where that is.
 */
export function untranslocated(bundle, mounts) {
  const m = /^(.+\/AppTranslocation\/[^/]+)\/d\/[^/]+\.app$/.exec(bundle);
  if (!m) return bundle;
  const on = ` on ${m[1]} (`;
  const line = mounts.split("\n").find((l) => l.includes(on));
  return line ? line.slice(0, line.indexOf(on)) : null;
}


/**
 * @param electron { app, dialog, net, shell, BrowserWindow, Menu }
 * @param o.onChange  (state) => void, whenever the state changes: main.mjs sends it to the window
 * @param o.quit      closes the server and exits, as main.mjs does
 * @param o.busy      async () => how many knits are running or waiting (a restart stops them)
 * @param o.show      opens the window, for the menu's Check for Updates when it is closed
 *
 * state: { phase: "idle"|"checking"|"current"|"available"|"downloading"|"ready"|"failed"|"manual"|"updated",
 *          current, auto, ask, version?, notes?, size?, got?, total?, startedAt?, message?, mismatch?, page?, waiting?, from? }
 *
 * auto is whether it looks by itself: null until the person answers, and ask is true while
 * an installed copy has that one question to put (the card asks it). notes is the release's NOTES.md, for the card and What's new. "updated" is the first start
 * of a new version: the card says so once, with its notes. Dismissing an offer hides it until
 * a newer version (prefs.skipped); Check for Updates still shows it. Looking by itself, it
 * looks every 30 minutes, and when the computer wakes or the window comes to the front
 * (nudge), quietly: see check().
 *
 * platform and arch are this computer's; a test names them, so it means the same on any host.
 */
export function createUpdater({ app, dialog, net, shell, BrowserWindow, Menu }, { version, onChange, quit, busy = async () => 0, show, feed = process.env.KNITTED_UPDATE_URL, platform = process.platform, arch = process.arch, now = Date.now }) {
  const dir = join(app.getPath("userData"), "update");
  const prefsFile = join(app.getPath("userData"), "updates.json");
  const current = version ?? app.getVersion();
  const mac = platform === "darwin";
  let state = { phase: "idle", current, auto: null, ask: false };
  let found = null;        // { version, file, notes } of what is on offer
  let install = null;      // (relaunch) => void, once the download is in place
  let stop = null;         // aborts the download
  let afterKnits = null;   // the timer waiting for knits to finish before a restart
  let timer = null;
  let looking = false;     // a check is under way
  let lastLook = 0;        // when it last looked, asked or not

  const prefs = () => { try { return JSON.parse(readFileSync(prefsFile, "utf8")); } catch { return {}; } };
  const keep = (patch) => { try { writeFileSync(prefsFile, JSON.stringify({ ...prefs(), ...patch })); } catch { /* not kept: asked again, or a note is lost */ } };
  const autoNow = () => { const a = prefs().auto; return a === true || a === false ? a : null; };
  const set = (patch) => { const auto = autoNow(); state = { ...patch, current, auto, ask: auto === null && !!app.isPackaged }; onChange?.(state); };
  const offer = () => ({ version: found.version, notes: found.notes ?? null, size: found.file.size ?? null });
  const window = () => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const ask = async (o) => { const w = window(); return (await (w ? dialog.showMessageBox(w, { noLink: true, ...o }) : dialog.showMessageBox({ noLink: true, ...o }))).response; };
  const offerPage = async (message, detail) => {
    if (await ask({ type: "info", message, detail, buttons: ["Open Download Page", "Close"], defaultId: 0, cancelId: 1 }) === 0) shell.openExternal(DOWNLOAD_PAGE);
  };

  const fetch = (url, init) => net.fetch(url, init);
  /** A list as the website publishes it: its own, or a stand-in's (KNITTED_UPDATE_URL, to try an update by hand). */
  const fromList = async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`The website answered ${res.status}.`);
    return pickUpdate((await res.json()).releases, current, platform, arch);
  };
  async function find() {
    if (feed) return fromList(feed);
    try {
      return await latest(fetch, current, platform, arch);
    } catch (e) {
      console.error("[update] release folder:", e?.message ?? e);
      return fromList(`${SITE}/releases.json`);
    }
  }

  /** Where this copy lives, if it can replace itself there; otherwise why not. */
  async function here() {
    if (!app.isPackaged) return { why: "This copy runs from the source code. Pull the newest code instead." };
    if (mac) {
      const running = resolve(app.getPath("exe"), "../../..");
      const bundle = untranslocated(running, running.includes("/AppTranslocation/") ? await run("/sbin/mount", []).catch(() => "") : "");
      if (!bundle?.endsWith(".app") || (bundle !== running && await plist(bundle, "CFBundleIdentifier").catch(() => null) !== await plist(running, "CFBundleIdentifier"))) {
        return { why: "knitted cannot find its own app to replace. Move it to your Applications folder and open it from there." };
      }
      if (!writable(dirname(bundle)) || !writable(bundle)) {
        return { why: "Move knitted to your Applications folder and open it from there. It cannot replace a copy that runs from the disk image or from a folder it cannot write to." };
      }
      return { kind: "mac", bundle, exe: join(bundle, "Contents/MacOS", basename(app.getPath("exe"))) };
    }
    if (platform === "win32") return { kind: "win" };
    if (platform === "linux") {
      const image = process.env.APPIMAGE;
      if (!image) return { why: "This copy was not installed as an AppImage, so it cannot replace itself." };
      if (!writable(dirname(image)) || !writable(image)) return { why: "knitted is in a folder it cannot write to." };
      return { kind: "linux", image, staged: join(dirname(image), `.${basename(image)}.update`) };
    }
    return { why: "knitted cannot update itself on this system." };
  }

  async function download(file, to) {
    const w = window();
    const ctl = new AbortController();
    stop = () => ctl.abort(new Error("Cancelled. Nothing changed."));
    let idle;
    const wait = () => { clearTimeout(idle); idle = setTimeout(() => ctl.abort(new Error("The download stopped answering.")), 60_000); };
    wait();
    try {
      const res = await net.fetch(file.url, { signal: ctl.signal });
      if (!res.ok || !res.body) throw new Error(`The download answered ${res.status}.`);
      const total = Number(res.headers.get("content-length")) || 0;
      const hash = createHash("sha256");
      let got = 0, shown = -1;
      const startedAt = now();
      const count = new Transform({
        transform(chunk, _enc, done) {
          wait();
          hash.update(chunk);
          got += chunk.length;
          const pct = total ? Math.floor((got * 100) / total) : -1;
          if (pct !== shown) { shown = pct; w?.setProgressBar(pct / 100); set({ phase: "downloading", ...offer(), got, total, startedAt }); }
          done(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body), count, createWriteStream(to));
      if (hash.digest("hex") !== String(file.sha256).toLowerCase()) throw Object.assign(new Error("The download is not the file the release lists: its SHA-256 is different, so it was deleted and nothing changed. This can be a bad connection."), { mismatch: true });
    } finally {
      clearTimeout(idle);
      stop = null;
      w?.setProgressBar(-1);
    }
  }

  // Each returns what installs it: now (and restart), or when the person quits.
  async function prepare(where, version, file) {
    await mkdir(dir, { recursive: true });
    if (where.kind === "mac") {
      const zip = join(dir, "knitted-next.zip"), out = join(dir, "knitted-next");
      await download(file, zip);
      await rm(out, { recursive: true, force: true });
      await run("/usr/bin/ditto", ["-x", "-k", zip, out]);
      const apps = (await readdir(out)).filter((n) => n.endsWith(".app"));
      if (apps.length !== 1) throw new Error("The download does not hold one app.");
      const staged = join(out, apps[0]);
      await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", staged]);
      if (await plist(staged, "CFBundleIdentifier") !== await plist(where.bundle, "CFBundleIdentifier")) throw new Error("The download is a different app.");
      if (await plist(staged, "CFBundleShortVersionString") !== version) throw new Error(`The download is not version ${version}.`);
      // By its real path: the read-only copy macOS may be running this from goes with the old app.
      return (relaunch) => { swap(where.bundle, staged); if (relaunch) app.relaunch({ execPath: where.exe, args: process.argv.slice(1) }); };
    }
    if (where.kind === "win") {
      const exe = join(dir, "knitted-next.exe");
      await download(file, exe);
      return (relaunch) => spawn(exe, ["--updated", "/S", ...(relaunch ? ["--force-run"] : [])], { detached: true, stdio: "ignore" }).unref();
    }
    await download(file, where.staged);
    chmodSync(where.staged, 0o755);
    return (relaunch) => { renameSync(where.staged, where.image); if (relaunch) app.relaunch({ execPath: where.image, args: process.argv.slice(1) }); };
  }

  // The old app steps aside, the new one takes its name, then the old one goes. If the
  // new one cannot take its place, the old one comes back, so there is always a knitted.
  // An app on another disk than userData is copied across instead of moved.
  function swap(bundle, staged) {
    const old = `${bundle}.old`;
    rmSync(old, { recursive: true, force: true });
    renameSync(bundle, old);
    try {
      try { renameSync(staged, bundle); } catch (e) { if (e.code !== "EXDEV") throw e; execFileSync("/usr/bin/ditto", [staged, bundle]); }
    } catch (e) {
      rmSync(bundle, { recursive: true, force: true });
      renameSync(old, bundle);
      throw e.code === "EPERM" || e.code === "EACCES"
        ? new Error("macOS did not let knitted replace itself. Allow it in System Settings, Privacy & Security, App Management, then try again.")
        : e;
    }
    rmSync(old, { recursive: true, force: true });
  }

  /**
   * Looks for a newer version. Returns the state it ends in. Asked (manual: Check for Updates,
   * in the menu or Settings), it says it is checking, says so if it could not, and shows a
   * dismissed version again. On its own it is quiet: what the card shows stays while it looks,
   * a look that fails (asleep, offline, the website down) changes nothing and the next one
   * tries again, and a version the person dismissed stays hidden. The "updated" note stays
   * up while it looks, either way.
   */
  async function check({ manual = false } = {}) {
    if (looking || ["downloading", "ready"].includes(state.phase)) return state;
    const note = state.phase === "updated" ? state : null;
    const loud = manual && !note;
    looking = true;
    lastLook = now();
    if (loud) set({ phase: "checking" });
    try {
      found = await find();
    } catch (e) {
      if (loud) set({ phase: "failed", message: `knitted could not check for updates. ${e?.message ?? e}`, page: DOWNLOAD_PAGE });
      else console.error("[update] check:", e?.message ?? e);
      return state;
    } finally { looking = false; }
    if (!found || (!manual && prefs().skipped === found.version)) {
      if (!note) set({ phase: "current" });
      return state;
    }
    const where = await here();
    if (where.why) set({ phase: "manual", ...offer(), message: where.why, page: DOWNLOAD_PAGE });
    else if (!checkable(found.file)) set({ phase: "manual", ...offer(), message: "The release does not list this file's SHA-256, so knitted cannot check the download and will not install it by itself.", page: DOWNLOAD_PAGE });
    else set({ phase: "available", ...offer() });
    return state;
  }

  /** Downloads what check() found; then (restart) restarts into it once no knit is running. */
  async function get({ restart: then = false } = {}) {
    if (!found || !["available", "failed"].includes(state.phase)) return;
    const where = await here();
    if (where.why) return set({ phase: "manual", ...offer(), message: where.why, page: DOWNLOAD_PAGE });
    set({ phase: "downloading", ...offer(), got: 0, total: found.file.size ?? 0, startedAt: now() });
    try {
      install = await prepare(where, found.version, found.file);
      set({ phase: "ready", ...offer() });
    } catch (e) {
      // Nothing half-downloaded or refused is kept.
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      if (where.staged) await rm(where.staged, { force: true }).catch(() => {});
      set({ phase: "failed", ...offer(), message: String(e?.message ?? e), mismatch: !!e?.mismatch, page: DOWNLOAD_PAGE });
      return;
    }
    if (then) await later({ whenIdle: true });
  }

  function restart() {
    const go = install;
    if (!go) return;
    install = null;
    clearInterval(afterKnits);
    afterKnits = null;
    // The new version's first start says it was updated, with these notes (welcome()).
    keep({ updated: { from: current, to: found?.version, notes: found?.notes ?? null } });
    try { go(true); } catch (e) { keep({ updated: null }); set({ phase: "failed", ...(found ? offer() : {}), message: `knitted could not install the update. ${e?.message ?? e}`, page: DOWNLOAD_PAGE }); return; }
    quit(0);
  }

  const knits = () => busy().then((n) => Number(n) || 0, () => 0);
  /** Restart into the new version now, or once no knit is running (whenIdle). */
  async function later({ whenIdle = false } = {}) {
    if (state.phase !== "ready") return;
    if (!whenIdle || await knits() === 0) return restart();
    set({ ...state, waiting: true });
    clearInterval(afterKnits);
    afterKnits = setInterval(() => { void knits().then((n) => { if (n === 0 && state.phase === "ready") restart(); }); }, 3000);
    afterKnits.unref?.();
  }

  /**
   * The first start of a new version, by this updater or by hand from the Download page:
   * "Updated to 0.1.67", once, with its notes (kept from the update, or read from the release).
   */
  function welcome() {
    const p = prefs();
    const was = p.lastVersion ?? (p.auto !== undefined ? "an earlier version" : null);
    keep({ lastVersion: current, updated: null });
    if (!was || was === current || (p.lastVersion && !newer(p.lastVersion, current))) return;
    const notes = p.updated?.to === current ? p.updated.notes ?? null : null;
    set({ phase: "updated", version: current, from: p.lastVersion ?? null, notes });
    if (notes || feed) return;
    notesOf(fetch, current).then((n) => { if (n && state.phase === "updated") set({ ...state, notes: n }); }).catch(() => {});
  }

  /** Look by itself, or not: the person's answer, kept. */
  function setAuto(on) {
    keep({ auto: on });
    const item = Menu?.getApplicationMenu()?.getMenuItemById("update-auto");
    if (item) item.checked = on;
    clearInterval(timer);
    timer = null;
    // unref: Electron keeps the app up; plain Node (the tests) may end.
    if (on && app.isPackaged) {
      (timer = setInterval(() => void check(), EVERY)).unref?.();
      setTimeout(() => void check(), 10_000).unref?.();
    }
    set({ ...state });
  }

  /** The menu's Check for Updates: what the card shows stays there; anything else gets an answer. */
  async function checkNow() {
    const w = BrowserWindow.getAllWindows()[0];
    const front = () => { if (show) void show(); else { w?.show(); w?.focus(); } };
    if (w && ["available", "downloading", "ready"].includes(state.phase)) return front();
    const s = await check({ manual: true });
    if (s.phase === "current") return void await ask({ type: "info", message: "knitted is up to date.", detail: `You have ${current}, the newest version.`, buttons: ["OK"] });
    if (s.phase === "failed") return offerPage("knitted could not check for updates.", `${String(s.message ?? "").replace(/^knitted could not check for updates\. /, "")}\n\nYou can download the newest version from the Download page instead.`);
    if (w && s.phase === "available") return front();
    if (s.phase === "manual") return offerPage(`knitted ${s.version} is out.`, `You have ${current}. ${s.message}`);
    if (s.phase === "available" && await ask({ type: "info", message: `knitted ${s.version} is out.`, detail: `You have ${current}. Open knitted to update it.`, buttons: ["Open knitted", "Close"], defaultId: 0, cancelId: 1 }) === 0) front();
  }

  return {
    get state() { return state; },
    check,
    /** The menu items, for the knitted menu on a Mac and the Help menu elsewhere. */
    menu: () => [
      { label: "Check for Updates…", click: () => checkNow() },
      { id: "update-auto", label: "Check for Updates Automatically", type: "checkbox", checked: prefs().auto === true, click: (item) => setAuto(item.checked) },
    ],
    /** Download what check() found; with { restart: true } (Update), restart into it after. */
    download: (o) => get(o),
    cancel: () => stop?.(),
    /** Restart into the new version now, or once no knit is running (whenIdle). */
    restart: later,
    /** Hide the card. An offer stays hidden until a newer version (or Check for Updates). */
    dismiss() {
      if (["available", "manual"].includes(state.phase) && state.version) keep({ skipped: state.version });
      if (["available", "failed", "manual", "current", "updated"].includes(state.phase)) set({ phase: "idle" });
    },
    setAuto,
    /** The computer woke, or the window came to the front: look, if it last looked a while ago. */
    nudge() {
      if (prefs().auto !== true || !app.isPackaged || now() - lastLook < AGAIN) return;
      void check();
    },
    /** After the window opens: tidy what an earlier update left, then look now and every 30 minutes, or ask once whether to. */
    start() {
      if (app.isPackaged) welcome();
      rm(dir, { recursive: true, force: true }).catch(() => {});
      here().then((where) => {
        if (where.kind === "mac") return rm(`${where.bundle}.old`, { recursive: true, force: true });
        if (where.kind === "linux") return rm(where.staged, { force: true });
      }).catch(() => {});
      if (prefs().auto === true) setAuto(true);
      else set({ ...state });
    },
    /** On quit: a downloaded update goes in now, without a restart. */
    finish() {
      const go = install;
      install = null;
      if (go) try { go(false); } catch (e) { console.error("[update] install on quit:", e?.message ?? e); }
    },
  };
}
