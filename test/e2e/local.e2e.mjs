// Models on this computer, through the studio's API: the catalogue read from where it is
// published, a model and the runtime downloaded and checked as a job, paused and carried on,
// the model started and timed, and removed again. The files come from a stand-in host here,
// and the runtime is a stand-in llama-server packed the way llama.cpp's builds are.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "../lib/scan.mjs";
import { serverHas, startStudio } from "./harness.mjs";

const posix = process.platform !== "win32"; // the stand-in server is a shell script
const sha = (b) => createHash("sha256").update(b).digest("hex");
const MB = 1024 * 1024;
let studio, host, base;
const files = new Map();
let slow = false;
const ranges = [];
const j = async (method, path, body) => {
  const res = await fetch(studio.url + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const file = (name) => ({ file: name, bytes: files.get(name).length, sha256: sha(files.get(name)), sources: [`${base}/files/${name}`] });
const model = (id, name, weights, needBytes) => ({
  id, kind: "chat", name, description: `${name}, for the test.`,
  model: { repo: "test/test", revision: "0".repeat(40), parameters: "1B", quantization: "Q4_K_M" },
  licence: { name: "Apache-2.0", url: "https://www.apache.org/licenses/LICENSE-2.0", commercial: "Any use." },
  tools: true, sees: false, needs: [{ context: 16384, bytes: needBytes }, { context: 32768, bytes: needBytes }],
  weights: file(weights), extra: [],
  knitted: { trialAt: "2026-12-07", scores: { captions: "good", brief: "good", patterns: "good" } },
});

before(async () => {
  if (!posix) return;
  // The runtime: a llama-server that is the stand-in, in a tar as llama.cpp packs its builds.
  const pack = mkdtempSync(join(tmpdir(), "knitted-llama-"));
  mkdirSync(join(pack, "build", "bin"), { recursive: true });
  const exe = join(pack, "build", "bin", "llama-server");
  writeFileSync(exe, `#!/bin/sh\nexec "${process.execPath}" "${join(ROOT, "packages/local/test/fixtures/fake-llama-server.mjs")}" "$@"\n`);
  chmodSync(exe, 0o755);
  execFileSync("tar", ["-czf", join(pack, "llama.tar.gz"), "-C", pack, "build"]);
  files.set("llama-b1-bin.tar.gz", readFileSync(join(pack, "llama.tar.gz")));
  files.set("tiny.gguf", Buffer.alloc(64 * 1024, 7));
  files.set("slow.gguf", Buffer.alloc(3 * MB, 9));

  // The host: the catalogue, and files with Range, one of them slowly.
  host = createServer((req, res) => {
    if (req.url === "/catalogue.json") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify(catalogue())); }
    const name = decodeURIComponent(req.url.replace(/^\/files\//, ""));
    const body = files.get(name);
    if (!body) { res.statusCode = 404; return res.end(); }
    const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1] ?? 0);
    if (from) ranges.push({ name, from });
    res.statusCode = from ? 206 : 200;
    res.setHeader("content-length", String(body.length - from));
    if (name !== "slow.gguf" || !slow) return res.end(body.subarray(from));
    let at = from;
    const drip = setInterval(() => {
      if (res.destroyed) return clearInterval(drip);
      const next = Math.min(body.length, at + 64 * 1024);
      res.write(body.subarray(at, next)); at = next;
      if (at >= body.length) { clearInterval(drip); res.end(); }
    }, 40);
    res.on("close", () => clearInterval(drip));
  });
  await new Promise((r) => host.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${host.address().port}`;
  const catalogue = () => ({
    publishedAt: "2026-12-07T00:00:00Z",
    runtime: { llama: { tag: "b1", files: ["metal", "cuda", "vulkan", "cpu"].map((compute) => ({ ...file("llama-b1-bin.tar.gz"), os: process.platform, arch: process.arch === "arm64" ? "arm64" : "x64", compute, with: [] })) } },
    models: [model("tiny", "Tiny", "tiny.gguf", 200 * MB), model("slow", "Slow", "slow.gguf", 300 * MB), model("huge", "Huge", "tiny.gguf", 4096 * 1024 * MB)],
  });
  studio = await startStudio({ env: { KNITTED_CATALOGUE_URL: `${base}/catalogue.json` } });
});
after(async () => { await studio?.stop(); host?.close(); });

test("what this computer has and the models grouped by how they fit, from the published catalogue", { skip: !posix }, async () => {
  const v = (await j("GET", "/api/local")).body;
  assert.match(v.computer.text, /^This (Mac|computer): .+ Room for a model of about \d+ GB\.$/);
  assert.equal(v.catalogue.from, "published");
  const runs = [...v.groups.well, ...v.groups.slowly].map((m) => m.id);
  assert.ok(runs.includes("tiny") && runs.includes("slow"));
  assert.deepEqual(v.groups.big.map((m) => m.id), ["huge"]);
  assert.match(v.groups.big[0].fit.note, /^Needs [\d.]+ GB; this computer has room for [\d.]+ GB\.$/);
  assert.equal(v.recommended, "tiny", "the smallest rated Good");
  assert.deepEqual([v.installed, v.status.state, v.settings], [[], "stopped", { use: "nothing", model: null }]);
});

test("a model and the runtime download as a job, are checked, and the first is the one used", { skip: !posix }, async () => {
  const r = await j("POST", "/api/local/models/tiny");
  assert.equal(r.status, 202);
  assert.equal(r.body.kind, "local-download");
  const done = await serverHas(studio, `/api/jobs/${r.body.id}`, (x) => x.status === "done" || x.status === "failed");
  assert.equal(done.status, "done", done.error);
  assert.equal(done.progress.have, files.get("llama-b1-bin.tar.gz").length + files.get("tiny.gguf").length, "one bar across the runtime and the model");
  const v = (await j("GET", "/api/local")).body;
  assert.deepEqual(v.installed.map((m) => m.id), ["tiny"]);
  assert.deepEqual(v.settings, { use: "nothing", model: "tiny" });
  assert.ok(existsSync(join(studio.home, "models", "runtimes", "llama", "b1")), "the runtime is unpacked under the library's models");
  assert.equal((await j("PUT", "/api/local", { use: "everything" })).body.settings.use, "everything");
  assert.equal((await j("PUT", "/api/local", { model: "slow" })).status, 400, "only a downloaded model can be chosen");
  assert.equal((await j("POST", "/api/local/models/nope")).status, 404);
  const big = await j("POST", "/api/local/models/huge");
  assert.deepEqual([big.status, big.body.error.message], [400, "Huge is too big for this computer."]);
});

test("the model starts when asked, is timed here, and its process is written down for quitting", { skip: !posix }, async () => {
  const s = await j("POST", "/api/local/runtime", { action: "speed" });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.text, "About 34 words a second here: a caption in about 4 seconds, a page in a minute or two.");
  const st = (await j("GET", "/api/local/runtime")).body;
  assert.deepEqual([st.state, st.model, st.context], ["running", "tiny", 32768]);
  assert.equal(JSON.parse(readFileSync(join(studio.home, "models", "runtime.json"), "utf8")).pid, st.pid);
  assert.equal((await j("GET", "/api/local")).body.speed.wordsPerSecond, 34, "kept for Settings");
  assert.ok((await j("GET", "/api/local/log")).body.lines.some((l) => /server is listening/.test(l)));
});

test("with no key, Ask answers on the model here, free, and the picker offers it", { skip: !posix }, async () => {
  const m = (await j("GET", "/api/agent/model")).body;
  assert.equal(m.key.present, false);
  assert.ok(m.models.some((c) => c.id === "local" && c.label === "On this computer: Tiny (free and private)"));
  const r = await j("POST", "/api/chats", { prompt: "Hello there" });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const done = await serverHas(studio, `/api/jobs/${r.body.job.id}`, (x) => x.status === "done" || x.status === "failed");
  assert.equal(done.status, "done", done.error);
  assert.deepEqual([done.result.text, done.result.model, done.result.window, done.result.usage.cost], ["Hello.", "local:tiny", 32768, 0]);
  assert.equal((await j("PUT", "/api/agent/model", { model: "local" })).body.model, "local");
  await j("PUT", "/api/local", { use: "nothing" });
  const picked = await j("POST", "/api/chats", { prompt: "Hello again" });
  assert.deepEqual([picked.status, picked.body.error?.kind], [202, undefined], "picked as the model, it is used whatever Settings says it is for");
  await serverHas(studio, `/api/jobs/${picked.body.job.id}`, (x) => x.status === "done");
  await j("PUT", "/api/agent/model", { model: "auto" });
  const none = await j("POST", "/api/chats", { prompt: "Hello again" });
  assert.deepEqual([none.status, none.body.error.kind], [400, "no-key"], "Nothing: Claude, and there is no key");
  await j("PUT", "/api/local", { use: "everything" });
});

test("a download pauses, keeps what came, and carries on from there", { skip: !posix }, async () => {
  slow = true;
  const r = (await j("POST", "/api/local/models/slow")).body;
  await serverHas(studio, `/api/jobs/${r.id}`, (x) => x.progress?.have > 256 * 1024);
  assert.equal((await j("POST", "/api/local/models/slow")).body.id, r.id, "one download of a model at a time");
  await j("DELETE", `/api/jobs/${r.id}`);
  const paused = await serverHas(studio, `/api/jobs/${r.id}`, (x) => x.status === "cancelled");
  assert.match(paused.error, /^Paused\./);
  slow = false;
  const again = (await j("POST", "/api/local/models/slow")).body;
  assert.notEqual(again.id, r.id);
  const done = await serverHas(studio, `/api/jobs/${again.id}`, (x) => x.status === "done" || x.status === "failed");
  assert.equal(done.status, "done", done.error);
  assert.ok(ranges.some((x) => x.name === "slow.gguf" && x.from >= 256 * 1024), "it asked for the rest, not the whole file again");
  assert.deepEqual((await j("GET", "/api/local")).body.installed.map((m) => m.id).sort(), ["slow", "tiny"]);
});

test("removing the model in use stops it, frees the disk and falls back to another", { skip: !posix }, async () => {
  const r = await j("DELETE", "/api/local/models/tiny");
  assert.deepEqual(r.body, { removed: true, bytes: files.get("tiny.gguf").length });
  const v = (await j("GET", "/api/local")).body;
  assert.equal(v.status.state, "stopped");
  assert.deepEqual(v.settings, { use: "everything", model: "slow" });
  assert.ok(!existsSync(join(studio.home, "models", "runtime.json")), "nothing is left running");
  await j("DELETE", "/api/local/models/slow");
  assert.deepEqual((await j("GET", "/api/local")).body.settings, { use: "nothing", model: null }, "with none left, nothing is used");
});
