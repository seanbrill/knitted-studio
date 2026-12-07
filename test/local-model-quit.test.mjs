// Quitting knitted stops the model it runs on this computer: the server is stopped at once,
// which its child would outlive, so the desktop shell stops the child from the record.

import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isLlamaServer, stopLocalModel } from "../apps/studio/electron/local-model.mjs";

test("quitting stops the model the record names, only if it is still a llama-server", () => {
  const home = mkdtempSync(join(tmpdir(), "knitted-quit-"));
  const record = join(home, "models", "runtime.json");
  mkdirSync(join(home, "models"));
  const killed = [];
  writeFileSync(record, JSON.stringify({ pid: 4242, model: "qwen3.5-4b" }));
  assert.equal(stopLocalModel(home, { check: (pid) => pid === 4242, kill: (pid) => killed.push(pid) }), true);
  assert.deepEqual(killed, [4242]);
  assert.ok(!existsSync(record), "the record goes");

  writeFileSync(record, JSON.stringify({ pid: 4243 }));
  assert.equal(stopLocalModel(home, { check: () => false, kill: (pid) => killed.push(pid) }), false, "a process id that is another program's by now is left alone");
  assert.deepEqual(killed, [4242]);
  assert.equal(stopLocalModel(home, { check: () => true, kill: (pid) => killed.push(pid) }), false, "no record, nothing to stop");
  assert.equal(stopLocalModel(undefined), false);

  assert.equal(isLlamaServer(4242, { platform: "darwin", run: () => "/Users/x/models/runtimes/llama/b13043/metal/build/bin/llama-server -m w.gguf\n" }), true);
  assert.equal(isLlamaServer(4242, { platform: "win32", run: () => '"llama-server.exe","4242","Console","1","1,024 K"\r\n' }), true);
  assert.equal(isLlamaServer(4242, { platform: "darwin", run: () => "/Applications/Safari.app/Contents/MacOS/Safari\n" }), false);
  assert.equal(isLlamaServer(4242, { platform: "darwin", run: () => { throw new Error("no such process"); } }), false);
  assert.equal(isLlamaServer(process.pid), false, "this test is not a llama-server");
});
