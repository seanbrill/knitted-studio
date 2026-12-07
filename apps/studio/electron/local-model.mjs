// The model on this computer stops when knitted quits.
//
// The server runs llama.cpp's server as its child (apps/studio/lib/local.ts), and quitting
// stops the server at once (SIGKILL), which a child outlives. So the server writes down the
// model's process id (models/runtime.json in the library), and this stops it, only if that
// process is still a llama-server: a process id can be another program's by now.

import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

/** Whether a process id is a llama-server running now. */
export function isLlamaServer(pid, { platform = process.platform, run = execFileSync } = {}) {
  try {
    const out = platform === "win32"
      ? run("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { windowsHide: true, timeout: 3000, encoding: "utf8" })
      : run("ps", ["-p", String(pid), "-o", "command="], { timeout: 3000, encoding: "utf8" });
    return /llama-server/i.test(String(out));
  } catch { return false; }
}

/** Stop the model on this computer that the library's record names, if it is still running. */
export function stopLocalModel(home, { check = isLlamaServer, kill = (pid) => process.kill(pid) } = {}) {
  if (!home) return false;
  const record = join(home, "models", "runtime.json");
  let pid;
  try { pid = Number(JSON.parse(readFileSync(record, "utf8")).pid); } catch { return false; }
  if (!Number.isInteger(pid) || pid <= 0) return false;
  let stopped = false;
  if (check(pid)) { try { kill(pid); stopped = true; } catch { /* gone already */ } }
  try { rmSync(record, { force: true }); } catch { /* the next start clears it */ }
  return stopped;
}
