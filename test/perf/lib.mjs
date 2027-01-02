// Shared parts of the perf scripts: the guard on KNITTED_HOME, the seeded random numbers, a small
// HTTP helper, and how a studio is started on a fixture library.
//
// Nothing in test/perf ever touches a library that is not a fixture this folder made: every script
// that reads or writes a library calls requireFixtureHome() first.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

export const MARKER = "perf-fixture.json";
export const DEAD_ANTHROPIC_URL = "http://127.0.0.1:9";

/** Where the maintainer's own library can be: the CLI's default, and the desktop app's userData (and its library inside). */
export function protectedFolders(env = process.env, platform = process.platform, home = homedir()) {
  const names = ["knitted-studio", "knitted", "Knitted"];
  const base = platform === "darwin" ? join(home, "Library", "Application Support")
    : platform === "win32" ? (env.APPDATA || join(home, "AppData", "Roaming"))
      : (env.XDG_CONFIG_HOME || join(home, ".config"));
  return [join(home, ".knitted-studio"), ...names.map((n) => join(base, n))];
}

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
// The nearest parent that exists, so a folder not made yet is compared by where it would be.
function settled(p) {
  const abs = resolve(p);
  const rest = [];
  let at = abs;
  while (!existsSync(at) && dirname(at) !== at) { rest.unshift(at.slice(dirname(at).length + 1)); at = dirname(at); }
  return join(real(at), ...rest);
}

/** Throws unless `home` is set and is nowhere near the maintainer's library: not it, not inside it, not above it. */
export function assertSafeHome(home, { env = process.env, platform = process.platform, homeDir = homedir() } = {}) {
  if (!home || !String(home).trim()) throw new Error("KNITTED_HOME is not set. The perf scripts only run against a throwaway library: set KNITTED_HOME to a fixture folder.");
  const mine = settled(home);
  for (const p of protectedFolders(env, platform, homeDir)) {
    const theirs = settled(p);
    if (mine === theirs || mine.startsWith(theirs + sep) || theirs.startsWith(mine + sep)) {
      throw new Error(`KNITTED_HOME (${home}) is, is inside, or holds ${p}, which is where a real library lives. The perf scripts refuse to go near it.`);
    }
  }
  if (mine === resolve(sep) || mine === settled(homeDir)) throw new Error(`KNITTED_HOME (${home}) is a root or home folder, not a fixture library.`);
  return mine;
}

/** The fixture library the script is told to use by KNITTED_HOME, and what its marker file says. */
export function requireFixtureHome(env = process.env) {
  const home = assertSafeHome(env.KNITTED_HOME, { env });
  const marker = join(home, MARKER);
  if (!existsSync(marker)) throw new Error(`${home} has no ${MARKER}: it is not a library that build-fixture.mjs made. Build one first, then set KNITTED_HOME to it.`);
  return { home, fixture: JSON.parse(readFileSync(marker, "utf8")) };
}

/** The environment a studio on a fixture library gets: no Keychain, no Anthropic, no local models. */
export function studioEnv(home) {
  return {
    KNITTED_HOME: home,
    KNITTED_SECRETS_DIR: join(home, "test-secrets"),
    ANTHROPIC_API_KEY: "sk-test-not-real",
    KNITTED_ANTHROPIC_URL: DEAD_ANTHROPIC_URL,
  };
}

/** A studio on `home`, through the e2e harness. `prod` runs the built app (npm run build:app first). Its stop() leaves the library. */
export async function startStudioOn(home, { prod = false } = {}) {
  assertSafeHome(home);
  const { startStudio } = await import("../e2e/harness.mjs");
  // The harness makes a temp folder of its own and removes it on stop; KNITTED_HOME given here wins over it, so the fixture stays.
  return startStudio({ prod, env: studioEnv(home) });
}

/** Small, fast, seeded random numbers (mulberry32): the same seed gives the same run on every machine. */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const r = {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (list) => list[Math.floor(next() * list.length)],
    chance: (p) => next() < p,
    shuffle(list) { const out = [...list]; for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; } return out; },
    fork: (label) => rng((seed ^ hash(label)) >>> 0),
  };
  return r;
}
function hash(s) { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }

/** A JSON call to the studio. Throws with the studio's own words on an error answer. */
export function api(url) {
  return async (method, path, body) => {
    const res = await fetch(url + path, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${typeof data === "string" ? data.slice(0, 300) : JSON.stringify(data).slice(0, 300)}`);
    return data;
  };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** `--name value` and `--flag` arguments, and what is left over. */
export function args(argv = process.argv.slice(2)) {
  const flags = {}, rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=");
      if (v !== undefined) flags[k] = v;
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--")) flags[k] = argv[++i];
      else flags[k] = true;
    } else rest.push(a);
  }
  return { flags, rest };
}

export function fail(e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}

/** A port nothing listens on now, asking for `want` first. Never assumed free: it is tried. */
export async function freePort(want) {
  const { createServer } = await import("node:net");
  const tryPort = (p) => new Promise((resolvePort) => {
    const s = createServer();
    s.once("error", () => resolvePort(0));
    s.listen(p, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolvePort(port)); });
  });
  return (want && (await tryPort(want))) || (await tryPort(0));
}

export const SERVER_FILE = "perf-server.json";

/**
 * A studio on the fixture library that stays up until stopped: the one the states and drivers talk to.
 * It asks for the port the library used last, so a browser's HTTP cache (keyed by address) survives a restart.
 */
export async function serve(home, { prod = false, port: want } = {}) {
  const { spawn } = await import("node:child_process");
  const { writeFileSync, rmSync, readFileSync: read } = await import("node:fs");
  const { ROOT } = await import("../lib/scan.mjs");
  assertSafeHome(home);
  const file = join(home, SERVER_FILE);
  let last = 0;
  try { last = JSON.parse(read(file, "utf8")).port; } catch { /* first time */ }
  const port = await freePort(Number(want) || last || 0);
  const env = { ...process.env, ...studioEnv(home), PORT: String(port), HOSTNAME: "127.0.0.1", NEXT_TELEMETRY_DISABLED: "1" };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = prod
    ? spawn(process.execPath, [join(ROOT, "dist/app/apps/studio/server.js")], { env, stdio: ["ignore", "pipe", "pipe"], detached: true })
    : spawn(process.execPath, [join(ROOT, "node_modules/next/dist/bin/next"), "dev", "-p", String(port), "-H", "127.0.0.1"], { cwd: join(ROOT, "apps/studio"), env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  // The server leads a group of its own, and `next dev` has a child: stopping the group stops both, and nothing else.
  const killGroup = () => { try { process.kill(-child.pid, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch { /* gone */ } } };
  let log = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (log = (log + d).slice(-4000)));
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 120_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`the studio exited early\n${log}`);
    try { if ((await fetch(`${url}/api/health`)).ok) break; } catch { /* not up yet */ }
    if (Date.now() > deadline) { killGroup(); throw new Error(`the studio did not start\n${log}`); }
    await sleep(300);
  }
  writeFileSync(file, JSON.stringify({ url, port, pid: child.pid, prod, startedAt: new Date().toISOString(), owner: process.pid }));
  return {
    url, port, pid: child.pid, log: () => log,
    stop() { killGroup(); child.stdout.destroy(); child.stderr.destroy(); try { rmSync(file, { force: true }); } catch { /* already gone */ } },
  };
}

/** The studio `serve.mjs` left running for this library: its address, if it still answers. */
export async function runningStudio(home) {
  const { readFileSync: read } = await import("node:fs");
  try {
    const rec = JSON.parse(read(join(home, SERVER_FILE), "utf8"));
    if ((await fetch(`${rec.url}/api/health`)).ok) return rec;
  } catch { /* none running */ }
  return null;
}

/** The command line of a process, or "" when there is none: how a recorded pid is checked to still be ours. */
export async function commandOf(pid) {
  // Linux has it in /proc, and a small machine may have no `ps`; macOS has `ps` and no /proc.
  if (existsSync("/proc/self")) {
    try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ").trim(); } catch { return ""; }
  }
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

/**
 * Stops the process a script recorded, and only it: its pid is signalled only while its command line
 * still names `mustContain` (the script and the token it was started with), so a pid that has since
 * gone to another program is left alone. Returns what happened, in a word.
 */
export async function stopRecorded(pid, mustContain, { waitMs = 8000 } = {}) {
  if (!pid) return "not running";
  const cmd = await commandOf(pid);
  if (!cmd) return "not running";
  if (!cmd.includes(mustContain)) return "pid belongs to something else: left alone";
  try { process.kill(pid, "SIGTERM"); } catch { return "not running"; }
  const end = Date.now() + waitMs;
  while (Date.now() < end) { if (!(await commandOf(pid))) return "stopped"; await sleep(100); }
  if ((await commandOf(pid)).includes(mustContain)) { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
  return "killed";
}
