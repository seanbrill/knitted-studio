// Running a model on this computer: llama.cpp's server as a child process, one at a time.
//
// It listens on 127.0.0.1 alone, on a free port. It is ready when /health answers; if it exits
// first, the last lines it wrote are the error, in words. It stops when another model starts,
// after 15 minutes with nothing asked of it, and when knitted quits. Its process id is written
// down, so one left behind by a crash is found and stopped the next time knitted starts.

import { spawn, execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { chmod, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { downloadFrom } from "./download.mjs";

export class RuntimeError extends Error { constructor(m, kind = "runtime") { super(m); this.kind = kind; } }

/** A port nothing is listening on. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

const exe = (os) => (os === "win32" ? "llama-server.exe" : "llama-server");
async function find(dir, name) {
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name);
    if (e.isFile() && e.name === name) return p;
    if (e.isDirectory()) { const f = await find(p, name); if (f) return f; }
  }
  return null;
}
/** Unpack a .tar.gz or a .zip with the system's tar: bsdtar on macOS and Windows 10 and later reads both. */
function unpack(archive, into) {
  return new Promise((resolve, reject) => execFile("tar", ["-xf", archive, "-C", into], { windowsHide: true }, (e, _o, err) => (e ? reject(new RuntimeError(`Could not unpack ${archive}: ${String(err || e.message).trim()}`)) : resolve())));
}

const homeOf = (modelsDir, tag, compute) => join(modelsDir, "runtimes", "llama", tag, compute);

/** @typedef {import("./catalogue.mjs").RuntimeFile} RuntimeFile */

/**
 * Whether a runtime build is downloaded and unpacked already.
 * @param {RuntimeFile} file
 * @param {{ modelsDir: string, tag: string }} o
 */
export function hasRuntime(file, { modelsDir, tag }) {
  return stat(join(homeOf(modelsDir, tag, file.compute), ".ready")).then(() => true, () => false);
}

/**
 * The newest runtime already here for a kind of compute, whatever its tag: for when the one the catalogue names can't be fetched.
 * @param {{ modelsDir: string, compute: string, os?: string }} o
 * @returns {Promise<{ tag: string, path: string } | null>}
 */
export async function anyRuntime({ modelsDir, compute, os = process.platform }) {
  const tags = (await readdir(join(modelsDir, "runtimes", "llama")).catch(() => [])).filter((t) => /^b\d+$/.test(t)).sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)));
  for (const tag of tags) {
    const home = homeOf(modelsDir, tag, compute);
    if (!(await stat(join(home, ".ready")).then(() => true, () => false))) continue;
    const p = await find(home, exe(os));
    if (p) return { tag, path: p };
  }
  return null;
}

/**
 * The runtime build for this computer, downloaded and checked once, unpacked under
 * `modelsDir/runtimes/llama/<tag>/<compute>`. Gives the server program's path.
 * @param {RuntimeFile} file
 * @param {{ modelsDir: string, tag: string, os?: string, onProgress?: (done: number) => void, signal?: AbortSignal, fetchImpl?: typeof fetch }} o
 * @returns {Promise<string>}
 */
export async function ensureRuntime(file, { modelsDir, tag, os = process.platform, onProgress, signal, fetchImpl }) {
  const home = homeOf(modelsDir, tag, file.compute);
  const ready = join(home, ".ready");
  if (await stat(ready).then(() => true, () => false)) { const p = await find(home, exe(os)); if (p) return p; }
  await mkdir(home, { recursive: true });
  // Progress is one count across the build and what goes with it.
  let before = 0;
  for (const f of [file, ...(file.with ?? [])]) {
    const archive = join(modelsDir, "runtimes", "llama", tag, f.file);
    const base = before;
    await downloadFrom(f, archive, { onProgress: (done) => onProgress?.(base + done), signal, fetchImpl });
    await unpack(archive, home);
    await rm(archive, { force: true });
    before += f.bytes;
  }
  const p = await find(home, exe(os));
  if (!p) throw new RuntimeError(`The runtime ${file.file} has no ${exe(os)} in it.`);
  if (os !== "win32") await chmod(p, 0o755);
  await writeFile(ready, tag);
  return p;
}

/** The arguments llama-server is started with: every layer on the card, or none on the processor; native tool calls; one slot. */
export function serverArgs({ weights, projector, context, port, where }) {
  return [
    "-m", weights, "--host", "127.0.0.1", "--port", String(port), "-c", String(context),
    "-ngl", where === "gpu" ? "999" : "0", "--jinja", "-np", "1", "--metrics", "--no-webui",
    ...(projector ? ["--mmproj", projector] : []),
  ];
}

/**
 * One runtime for the whole studio. `command` is how a server is started, the program first
 * (a stand-in in tests). `record` is where its process id is written down.
 * @param {{ logFile?: string, record?: string, idleMs?: number, readyMs?: number, fetchImpl?: typeof fetch, spawnImpl?: typeof spawn, alive?: (pid: number) => Promise<boolean>, kill?: (pid: number) => void }} [o]
 */
export function createRuntime({ logFile, record, idleMs = 15 * 60_000, readyMs = 120_000, fetchImpl = fetch, spawnImpl = spawn, alive = isRunning, kill = (pid) => process.kill(pid) } = {}) {
  let cur = null; // { child, model, port, context, startedAt, lastUsed, ready: Promise }
  let watch = null;
  const tail = [];

  const write = (rec) => (record ? mkdir(dirname(record), { recursive: true }).then(() => writeFile(record, JSON.stringify(rec))) : Promise.resolve());
  const clear = () => (record ? rm(record, { force: true }) : Promise.resolve());

  async function stop() {
    clearInterval(watch); watch = null;
    const c = cur; cur = null;
    if (!c) return false;
    await new Promise((resolve) => {
      if (c.child.exitCode !== null || c.child.signalCode) return resolve();
      const t = setTimeout(() => { try { c.child.kill("SIGKILL"); } catch { /* gone */ } }, 5000);
      c.child.once("exit", () => { clearTimeout(t); resolve(); });
      try { c.child.kill(); } catch { clearTimeout(t); resolve(); }
    });
    await clear();
    return true;
  }

  /** A server one of knitted's runs left behind, stopped. */
  async function stopLeftover() {
    if (!record) return false;
    const rec = await readFile(record, "utf8").then((s) => JSON.parse(s), () => null);
    if (!rec?.pid) return false;
    let stopped = false;
    if (await alive(rec.pid)) { try { kill(rec.pid); stopped = true; } catch { /* not ours to stop */ } }
    await clear();
    return stopped;
  }

  /**
   * Start a model, stopping the one running, unless it is this one. Resolves when it answers
   * /health. `command` is [program, ...arguments before the server's own].
   * @param {string} model
   * @param {{ command: string[], weights: string, projector?: string, context: number, where: "gpu" | "cpu" }} o
   */
  async function start(model, { command, weights, projector, context, where }) {
    if (cur && cur.model === model && cur.context === context) { await cur.ready; cur.lastUsed = Date.now(); return status(); }
    await stop();
    const port = await freePort();
    const [prog, ...pre] = command;
    const args = [...pre, ...serverArgs({ weights, projector, context, port, where })];
    const log = logFile ? (await mkdir(dirname(logFile), { recursive: true }), createWriteStream(logFile, { flags: "a" })) : null;
    tail.length = 0;
    const child = spawnImpl(prog, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const keep = (chunk) => {
      log?.write(chunk);
      for (const line of String(chunk).split(/\r?\n/)) if (line.trim()) { tail.push(line); if (tail.length > 20) tail.shift(); }
    };
    child.stdout?.on("data", keep); child.stderr?.on("data", keep);
    const me = { child, model, port, context, where, startedAt: Date.now(), lastUsed: Date.now(), ready: null };
    cur = me;
    child.once("exit", () => { log?.end(); if (cur === me) { cur = null; clearInterval(watch); watch = null; void clear(); } });
    await write({ pid: child.pid, model, port, at: new Date().toISOString() });
    me.ready = (async () => {
      const until = Date.now() + readyMs;
      while (Date.now() < until) {
        if (child.exitCode !== null || child.signalCode) throw new RuntimeError(`The model stopped before it was ready. It said:\n${tail.join("\n") || "nothing"}`, "crashed");
        const ok = await fetchImpl(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
        if (ok) return;
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new RuntimeError(`The model was not ready after ${Math.round(readyMs / 1000)} seconds.`, "slow");
    })();
    try { await me.ready; me.readyAt = Date.now(); } catch (e) { await stop(); throw e; }
    watch = setInterval(() => { void idle(); }, Math.min(60_000, Math.max(50, Math.floor(idleMs / 4))));
    watch.unref?.();
    return status();
  }

  /** Something was asked of it: it stays up for another idleMs. */
  function touch() { if (cur) cur.lastUsed = Date.now(); }

  /** Stopped when nothing was asked of it for idleMs. Work done by anything else that talks to it counts, read from /metrics. */
  async function idle() {
    const c = cur;
    if (!c) return;
    const text = await fetchImpl(`http://127.0.0.1:${c.port}/metrics`, { signal: AbortSignal.timeout(2000) }).then((r) => (r.ok ? r.text() : ""), () => "");
    const busy = /llamacpp:requests_processing\s+([1-9]\d*)/.test(text);
    const done = Number(/llamacpp:tokens_predicted_total\s+(\d+)/.exec(text)?.[1] ?? 0) + Number(/llamacpp:prompt_tokens_total\s+(\d+)/.exec(text)?.[1] ?? 0);
    if (busy || (c.tokens != null && done !== c.tokens)) c.lastUsed = Date.now();
    c.tokens = done;
    if (Date.now() - c.lastUsed >= idleMs && cur === c) await stop();
  }

  /** @returns {{ state: "stopped" | "starting" | "running", model?: string, port?: number, context?: number, where?: string, startedAt?: string, pid?: number, baseUrl?: string }} */
  function status() {
    if (!cur) return { state: "stopped" };
    return { state: cur.readyAt ? "running" : "starting", model: cur.model, port: cur.port, context: cur.context, where: cur.where, startedAt: new Date(cur.startedAt).toISOString(), pid: cur.child.pid, baseUrl: `http://127.0.0.1:${cur.port}/v1` };
  }

  return { start, stop, stopLeftover, touch, status, idle, lastLines: () => [...tail] };
}

/** Whether a process id is a llama-server still running. */
export function isRunning(pid) {
  return new Promise((resolve) => {
    try { process.kill(pid, 0); } catch { return resolve(false); }
    if (process.platform === "win32") return execFile("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { windowsHide: true }, (e, out) => resolve(!e && /llama-server/i.test(String(out))));
    execFile("ps", ["-p", String(pid), "-o", "command="], (e, out) => resolve(!e && /llama-server/.test(String(out))));
  });
}
