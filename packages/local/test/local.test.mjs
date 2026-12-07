// Models on this computer: reading what the computer has, which models fit, the catalogue,
// downloads that check what they get, and the runtime, run here against a stand-in server.

import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  bundledCatalogue, checkCatalogue, createRuntime, describeComputer, downloadFrom, fitModel, getCatalogue, needAt, parseLinux, parseMac, parseWindows,
  pickModels, roomFor, runtimeFor, serverArgs, thisComputer, describeSpeed, measureSpeed, fileFor, installModel, installedModels, pathsFor, removeModel,
} from "../src/index.mjs";

const GB = 1024 ** 3;
const here = dirname(fileURLToPath(import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "knitted-local-"));
const sha = (b) => createHash("sha256").update(b).digest("hex");

test("what a computer has, read from what each system prints", async () => {
  const m3 = parseMac({ memsize: "38654705664\n", brand: "Apple M3 Pro\n", arm64: "1\n" });
  assert.deepEqual([m3.arch, m3.gpu.compute, m3.gpu.unified, m3.usable.gpu], ["arm64", "metal", true, 24 * GB]);
  assert.equal(describeComputer(m3, roomFor(m3)), "This Mac: Apple M3 Pro, 36 GB, its GPU sharing that memory. Room for a model of about 18 GB.");
  const intel = parseMac({ memsize: "17179869184", brand: "Intel(R) Core(TM) i7-9750H CPU @ 2.60GHz", arm64: "" });
  assert.deepEqual([intel.arch, intel.gpu], ["x64", null], "an Intel Mac runs on the processor");

  const nv = parseWindows({ system: '{"TotalPhysicalMemory":34359738368}', processor: '{"Name":"AMD Ryzen 7 5800X 8-Core Processor"}', nvidia: "NVIDIA GeForce RTX 4070, 12282\n",
    adapters: '[{"DriverDesc":"NVIDIA GeForce RTX 4070","HardwareInformation.qwMemorySize":12878610432},{"DriverDesc":"Microsoft Basic Display Adapter","HardwareInformation.qwMemorySize":0}]' });
  assert.deepEqual([nv.gpu.name, nv.gpu.compute, Math.round(nv.gpu.memory / GB)], ["NVIDIA GeForce RTX 4070", "cuda", 12]);
  assert.match(describeComputer(nv, roomFor(nv)), /This PC: AMD Ryzen 7 5800X 8-Core Processor, 32 GB, and NVIDIA GeForce RTX 4070 with 12 GB of its own\./);
  const amd = parseWindows({ system: '{"TotalPhysicalMemory":17179869184}', processor: '{"Name":"Intel Core i5"}', nvidia: "", adapters: '{"DriverDesc":"AMD Radeon RX 6700 XT","HardwareInformation.qwMemorySize":12884901888}' });
  assert.deepEqual([amd.gpu.compute, amd.gpu.memory], ["vulkan", 12 * GB], "a card over 4 GB, from the registry, on Vulkan");
  const cpuOnly = parseWindows({ system: '{"TotalPhysicalMemory":8589934592}', processor: '{"Name":"Intel Celeron"}', nvidia: "", adapters: '{"DriverDesc":"Intel(R) UHD Graphics","HardwareInformation.qwMemorySize":1073741824}' });
  assert.equal(cpuOnly.gpu, null);
  assert.match(describeComputer(cpuOnly, roomFor(cpuOnly)), /No graphics card a model can use: models run on the processor, more slowly\./);

  const lin = parseLinux({ meminfo: "MemTotal:       65777012 kB\n", cpuinfo: "model name\t: AMD Ryzen 9 7950X\n", nvidia: "", drm: [{ vendor: "0x1002", vram: 16 * GB }] });
  assert.deepEqual([lin.gpu.compute, lin.cpu], ["vulkan", "AMD Ryzen 9 7950X"]);

  // A probe that fails or times out tells nothing: the computer still comes back.
  const blank = await thisComputer({ platform: "darwin", run: async () => "" });
  assert.ok(blank.ram > 0, "the memory Node sees, when sysctl says nothing");
});

const model = (id, bytes, need16, need32, scores) => ({ id, kind: "chat", weights: { bytes }, needs: [{ context: 8192, bytes: need16 - GB }, { context: 16384, bytes: need16 }, { context: 32768, bytes: need32 }], ...(scores ? { knitted: { trialAt: "x", scores } } : {}) });

test("a model fits where its need is three quarters of the room at most, at 32K or else 16K; the smallest Good one is recommended", () => {
  const m3 = parseMac({ memsize: String(36 * GB), brand: "Apple M3 Pro", arm64: "1" });
  assert.equal(needAt(model("a", 1, 3 * GB, 4 * GB), 20_000), 4 * GB, "the next context listed up");
  assert.deepEqual(fitModel(model("small", 1, 4 * GB, 5 * GB), m3), { group: "well", where: "gpu", context: 32768, need: 5 * GB, room: 18 * GB });
  assert.equal(fitModel(model("mid", 1, 17 * GB, 19 * GB), m3).context, 16384, "only 16K fits");
  assert.deepEqual(fitModel(model("big", 1, 20 * GB, 22 * GB), m3), { group: "big", where: null, context: null, need: 20 * GB, room: 18 * GB });
  const nv = parseWindows({ system: `{"TotalPhysicalMemory":${64 * GB}}`, processor: '{"Name":"x"}', nvidia: "RTX, 8192", adapters: "" });
  assert.equal(fitModel(model("m", 1, 7 * GB, 8 * GB), nv).group, "slowly", "too big for the card's 8 GB, fine on the processor");

  const good = { captions: "good", brief: "good", patterns: "good", pages: "okay", sites: "weak" };
  const models = [model("q2", 1.3 * GB, 2.4 * GB, 2.9 * GB, { ...good, patterns: "okay" }), model("q4", 2.7 * GB, 4.4 * GB, 5 * GB, good), model("q9", 5.7 * GB, 7.5 * GB, 8 * GB, { ...good, pages: "good" }), model("huge", 17 * GB, 20 * GB, 22 * GB)];
  const p = pickModels(models, m3, "small");
  assert.deepEqual([p.well.map((r) => r.model.id), p.big.map((r) => r.model.id), p.recommended], [["q2", "q4", "q9"], ["huge"], "q4"]);
  assert.equal(pickModels(models, m3, "pages").recommended, "q9");
  assert.equal(pickModels(models.map(({ knitted: _, ...m }) => m), m3, "small").recommended, null, "with no scores yet, none is said to be recommended");
});

test("the catalogue is checked before it is used; the one that came with knitted is right; the published one is kept a day", async () => {
  const bundled = await bundledCatalogue();
  assert.ok(bundled.models.length >= 4 && bundled.models.every((m) => /^Apache-2\.0$/.test(m.licence.name)), "only licences that allow any business use");
  assert.ok(bundled.models.every((m) => m.weights.sources[0].startsWith("https://huggingface.co/") && m.weights.sources[0].includes(m.model.revision)), "pinned to a revision");
  const m3 = parseMac({ memsize: String(36 * GB), brand: "Apple M3 Pro", arm64: "1" });
  assert.equal(runtimeFor(bundled, m3).file, `llama-${bundled.runtime.llama.tag}-bin-macos-arm64.tar.gz`);
  const nv = parseWindows({ system: `{"TotalPhysicalMemory":${32 * GB}}`, processor: '{"Name":"x"}', nvidia: "RTX, 12282", adapters: "" });
  const cuda = runtimeFor(bundled, nv);
  assert.deepEqual([cuda.compute, cuda.with.map((w) => w.file)], ["cuda", ["cudart-llama-bin-win-cuda-12.4-x64.zip"]]);
  assert.equal(runtimeFor(bundled, { ...nv, gpu: null }).compute, "cpu");

  const bad = structuredClone(bundled);
  bad.models[0].weights.sha256 = "abc";
  bad.models.push(structuredClone(bundled.models[1]));
  const r = checkCatalogue(bad);
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((x) => /models\.0\.weights\.sha256: a SHA-256 is 64 lowercase hex digits/.test(x)));
  assert.ok(r.problems.some((x) => /is in the catalogue twice/.test(x)));
  assert.equal(checkCatalogue({ ...bundled, models: [{ ...bundled.models[0], weights: { ...bundled.models[0].weights, file: "../x.gguf" } }] }).ok, false, "a file name, never a path");

  const dir = tmp(), cacheFile = join(dir, "catalogue.json");
  let calls = 0;
  const published = { ...bundled, publishedAt: "2026-12-08T00:00:00Z" };
  const fetchImpl = async () => { calls++; return new Response(JSON.stringify(published)); };
  assert.equal((await getCatalogue({ url: "https://example.test/c.json", cacheFile, fetchImpl, now: 1000 })).from, "published");
  assert.equal((await getCatalogue({ url: "https://example.test/c.json", cacheFile, fetchImpl, now: 2000 })).from, "kept");
  assert.equal(calls, 1);
  const down = async () => { throw new Error("offline"); };
  const later = await getCatalogue({ url: "https://example.test/c.json", cacheFile, fetchImpl: down, now: 1000 + 2 * 86_400_000 });
  assert.deepEqual([later.from, later.catalogue.publishedAt], ["kept", "2026-12-08T00:00:00Z"], "offline, the last good copy");
  assert.equal((await getCatalogue({ url: "https://example.test/c.json", fetchImpl: async () => new Response('{"models":"no"}') })).from, "bundled", "a published one that is not right is not used");
  assert.equal((await getCatalogue({ url: "" })).from, "bundled");
});

test("a download checks the room first, tries each source in turn, refuses a wrong SHA-256, and resumes a partial file", async () => {
  const dir = tmp();
  const body = Buffer.from("weights ".repeat(5000));
  const f = { file: "w.gguf", bytes: body.length, sha256: sha(body), sources: ["https://filefreak.test/w", "https://hf.test/w"] };
  const seen = [];
  const fetchImpl = async (url, o = {}) => {
    seen.push([url, o.headers?.range ?? ""]);
    if (url.startsWith("https://filefreak.test")) return new Response("nope", { status: 404 });
    const from = Number(/bytes=(\d+)-/.exec(o.headers?.range ?? "")?.[1] ?? 0);
    return new Response(body.subarray(from), { status: from ? 206 : 200, headers: { "content-length": String(body.length - from) } });
  };
  await assert.rejects(downloadFrom(f, join(dir, "w.gguf"), { fetchImpl, free: async () => GB }), /needs 1 MB and 1 GB to spare; this disk has 1\.0 GB free/);
  // Half of it from before a restart.
  writeFileSync(join(dir, "w.gguf.part"), body.subarray(0, 10_000));
  const got = await downloadFrom(f, join(dir, "w.gguf"), { fetchImpl, free: async () => 10 * GB });
  assert.equal(got.from, "https://hf.test/w");
  assert.deepEqual(seen, [["https://filefreak.test/w", "bytes=10000-"], ["https://hf.test/w", "bytes=10000-"]]);
  assert.equal(sha(readFileSync(join(dir, "w.gguf"))), f.sha256);
  assert.equal((await downloadFrom(f, join(dir, "w.gguf"), { fetchImpl: async () => { throw new Error("not asked"); }, free: async () => 10 * GB })).kept, true, "a file in place and right is kept");

  const wrong = { ...f, file: "x.gguf", sha256: "0".repeat(64), sources: ["https://hf.test/w"] };
  await assert.rejects(downloadFrom(wrong, join(dir, "x.gguf"), { fetchImpl, free: async () => 10 * GB }), /did not match its checksum, so it was thrown away/);
  assert.ok(!existsSync(join(dir, "x.gguf")) && !existsSync(join(dir, "x.gguf.part")));
});

const fake = [process.execPath, join(here, "fixtures/fake-llama-server.mjs")];
const at = (r) => `http://127.0.0.1:${r.status().port}`;

test("the runtime starts a model, waits for it, runs one at a time, and stops when idle", async () => {
  const dir = tmp();
  const rt = createRuntime({ logFile: join(dir, "logs/local-model.log"), record: join(dir, "local-model.json"), idleMs: 400 });
  const s = await rt.start("qwen3.5-0.8b", { command: fake, weights: "/m/w.gguf", context: 32768, where: "gpu" });
  assert.deepEqual([s.state, s.model, s.context], ["running", "qwen3.5-0.8b", 32768]);
  const reply = await (await fetch(`${at(rt)}/v1/chat/completions`, { method: "POST", body: "{}" })).json();
  assert.deepEqual(reply.args.slice(0, 2), ["-m", "/m/w.gguf"]);
  assert.ok(reply.args.includes("--jinja") && reply.args.join(" ").includes("-ngl 999") && reply.args.join(" ").includes("--host 127.0.0.1"));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "local-model.json"), "utf8")).pid, s.pid, "its process id is written down");
  const speed = await measureSpeed(s.baseUrl);
  assert.deepEqual([speed.tokensPerSecond, speed.wordsPerSecond, speed.readsPerSecond, speed.text], [45.6, 34, 812, "Hello."], "the server's own timings");
  assert.equal(describeSpeed(speed.wordsPerSecond), "About 34 words a second here: a caption in about 4 seconds, a page in a minute or two.");
  assert.equal(describeSpeed(3), "About 3 words a second here: a caption in about 43 seconds, a page in several minutes.");
  const first = s.port;
  const t = await rt.start("qwen3.5-4b", { command: fake, weights: "/m/four.gguf", context: 16384, where: "cpu" });
  assert.notEqual(t.port, first, "one at a time: the first was stopped");
  assert.equal(await fetch(`http://127.0.0.1:${first}/health`).then(() => "up", () => "down"), "down");
  // Idle: nothing asked of it for idleMs, and it stops on its own.
  for (let i = 0; i < 40 && rt.status().state !== "stopped"; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(rt.status().state, "stopped");
  // The record stays until the process has gone, so a quit in between still finds it.
  for (let i = 0; i < 40 && existsSync(join(dir, "local-model.json")); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(!existsSync(join(dir, "local-model.json")), "the record goes with it");
  assert.match(readFileSync(join(dir, "logs/local-model.log"), "utf8"), /server is listening/);
});

test("a model that stops before it is ready says what it printed; one left by a crash is stopped next time", async () => {
  const dir = tmp();
  process.env.FAKE_LLAMA = "crash";
  try {
    const rt = createRuntime({ record: join(dir, "r.json") });
    await assert.rejects(rt.start("x", { command: fake, weights: "w", context: 16384, where: "cpu" }), /stopped before it was ready\. It said:\n[^]*unknown model architecture/);
    assert.equal(rt.status().state, "stopped");
  } finally { delete process.env.FAKE_LLAMA; }

  writeFileSync(join(dir, "r.json"), JSON.stringify({ pid: 424242, model: "x" }));
  const killed = [];
  const rt2 = createRuntime({ record: join(dir, "r.json"), alive: async (pid) => pid === 424242, kill: (pid) => killed.push(pid) });
  assert.equal(await rt2.stopLeftover(), true);
  assert.deepEqual(killed, [424242]);
  assert.ok(!existsSync(join(dir, "r.json")));
  assert.equal(await rt2.stopLeftover(), false, "nothing left the second time");
  const args = serverArgs({ weights: "w", projector: "p", context: 16384, port: 9, where: "cpu" });
  assert.deepEqual([args.slice(args.indexOf("-ngl"), args.indexOf("-ngl") + 2), args.slice(-2)], [["-ngl", "0"], ["--mmproj", "p"]], "none on the card; the projector for a model that sees");
});

test("a downloaded model is written down, its files kept once by SHA-256, and removing it keeps what another model uses", async () => {
  const modelsDir = tmp();
  const body = { "w1.gguf": Buffer.from("weights one"), "w2.gguf": Buffer.from("weights two, longer"), "proj.gguf": Buffer.from("projector") };
  const f = (name) => ({ file: name, bytes: body[name].length, sha256: sha(body[name]), sources: [`https://example.test/${name}`] });
  const fetchImpl = async (url) => new Response(body[url.split("/").pop()], { status: 200, headers: { "content-length": String(body[url.split("/").pop()].length) } });
  const entry = (id, weights, projector) => ({ id, name: id, weights: f(weights), ...(projector ? { projector: f(projector) } : {}), extra: [] });
  const a = entry("a", "w1.gguf", "proj.gguf"), b = entry("b", "w2.gguf", "proj.gguf");
  const seen = [];
  await installModel(a, { modelsDir, fetchImpl, free: async () => Infinity, onProgress: (p) => seen.push(p), now: () => new Date("2026-12-07T10:00:00Z") });
  await installModel(b, { modelsDir, fetchImpl, free: async () => Infinity, now: () => new Date("2026-12-07T11:00:00Z") });
  assert.deepEqual(seen.at(-1), { file: "proj.gguf", have: body["w1.gguf"].length + body["proj.gguf"].length, bytes: body["w1.gguf"].length + body["proj.gguf"].length }, "one bar across a model's files");
  assert.ok(seen.every((p, i) => i === 0 || p.have >= seen[i - 1].have), "the bar only moves forward");
  assert.deepEqual((await installedModels(modelsDir)).map((m) => m.id), ["b", "a"], "newest first");
  assert.match(pathsFor(modelsDir, a).weights, /weights\/[0-9a-f]{64}\.gguf$/);
  assert.equal(pathsFor(modelsDir, a).projector, pathsFor(modelsDir, b).projector, "a file two models use is kept once");

  const r = await removeModel("a", { modelsDir });
  assert.deepEqual(r, { removed: true, bytes: body["w1.gguf"].length });
  assert.ok(!existsSync(fileFor(modelsDir, a.weights)) && existsSync(fileFor(modelsDir, b.projector)), "the shared projector stays for b");
  assert.deepEqual((await installedModels(modelsDir)).map((m) => m.id), ["b"]);
  assert.deepEqual(await removeModel("a", { modelsDir }), { removed: false, bytes: 0 });
  writeFileSync(fileFor(modelsDir, b.weights), "cut short");
  assert.deepEqual(await installedModels(modelsDir), [], "one whose file is no longer whole is not listed as downloaded");
});
