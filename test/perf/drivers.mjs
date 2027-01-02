// Starts and stops the change drivers: things that keep changing the library while a board is open.
//
//   KNITTED_HOME=<fixture> node test/perf/drivers.mjs start <driver> [--url=<studio>] [--frame=<id>] [--seconds=N]
//   KNITTED_HOME=<fixture> node test/perf/drivers.mjs stop  <driver|all>
//   KNITTED_HOME=<fixture> node test/perf/drivers.mjs list
//
// Drivers:
//   code-patch      a PATCH of one code frame's code every 2 s (--frame, else the first code frame)
//   library-writes  an unrelated write to the library every 400 ms (a scratch project's description)
//   video-knit      a short video knit of the fixture's motion pattern, again and again, with the engine
//                   (Chromium and ffmpeg; no model, nothing leaves the computer)
//   agent-call      marks one frame with a model call that is running, until stopped (--frame)
//
// A driver is a process of its own, started here and recorded with a token in <library>/perf-drivers/.
// stop signals only a recorded process whose command line still carries its token.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { args, fail, requireFixtureHome, runningStudio, stopRecorded } from "./lib.mjs";

export const DRIVERS = ["code-patch", "library-writes", "video-knit", "agent-call"];
const RUNNER = fileURLToPath(new URL("./driver-run.mjs", import.meta.url));
const { flags, rest } = args();
const { home } = requireFixtureHome();
const dir = join(home, "perf-drivers");
const recordOf = (name) => join(dir, `${name}.json`);
const read = (name) => { try { return JSON.parse(readFileSync(recordOf(name), "utf8")); } catch { return null; } };

async function start(name) {
  if (!DRIVERS.includes(name)) throw new Error(`No driver "${name}". Drivers: ${DRIVERS.join(", ")}.`);
  mkdirSync(dir, { recursive: true });
  const old = read(name);
  if (old && (await stopRecorded(old.pid, `--token=${old.token}`, { waitMs: 100 })) === "not running") rmSync(recordOf(name), { force: true });
  else if (old) throw new Error(`${name} is already running (pid ${old.pid}). Stop it first.`);
  const url = flags.url || (await runningStudio(home))?.url;
  if (!url && name !== "agent-call") throw new Error("No studio to talk to: start one with serve.mjs, or give --url.");
  const token = randomBytes(6).toString("hex");
  const log = openSync(join(dir, `${name}.log`), "w");
  const extra = [url ? `--url=${url}` : "", flags.frame ? `--frame=${flags.frame}` : "", flags.seconds ? `--seconds=${flags.seconds}` : ""].filter(Boolean);
  // Detached so it outlives this script, and unref()d so this script can exit; it is one process, and stop signals it by its own pid.
  const child = spawn(process.execPath, [RUNNER, name, `--token=${token}`, ...extra], { env: { ...process.env, KNITTED_HOME: home }, stdio: ["ignore", log, log], detached: true });
  child.unref();
  writeFileSync(recordOf(name), JSON.stringify({ name, pid: child.pid, token, url: url ?? null, startedAt: new Date().toISOString() }));
  console.log(`${name} started (pid ${child.pid}), log ${join(dir, `${name}.log`)}`);
}

async function stop(name) {
  const rec = read(name);
  if (!rec) return console.log(`${name}: not started from here`);
  console.log(`${name}: ${await stopRecorded(rec.pid, `--token=${rec.token}`)}`);
  rmSync(recordOf(name), { force: true });
}

try {
  const [command, which] = rest;
  if (command === "start") await start(which);
  else if (command === "stop") {
    const names = which === "all" ? (() => { try { return readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)); } catch { return []; } })() : [which];
    if (!names.length || !names[0]) console.log("nothing to stop");
    for (const n of names) await stop(n);
  } else if (command === "list") {
    for (const n of DRIVERS) { const r = read(n); console.log(`${n.padEnd(15)}${r ? `pid ${r.pid} since ${r.startedAt}` : "not running"}`); }
  } else fail("Usage: KNITTED_HOME=<fixture> node test/perf/drivers.mjs start|stop|list <driver>");
} catch (e) { fail(e); }
