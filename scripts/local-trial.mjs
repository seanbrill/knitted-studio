#!/usr/bin/env node
// The trial (phase 7): runs each candidate model through knitted's own agent, on knitted's own
// tasks (scripts/lib/trial.mjs), each on a fresh scratch library, never the person's, and
// checks the result in the store. Writes a readable report to claude-workspace/local-trials/,
// and with --write the scores into packages/local/catalogue.json, where the wizard reads them.
//
//   node scripts/local-trial.mjs --models qwen3.5-0.8b,qwen3.5-4b [--runs 5] [--families captions,brief] [--write]
//   node scripts/local-trial.mjs --base-url http://127.0.0.1:1234/v1 --serve-name qwen3.5-4b --context 32768
//
// Models and the runtime are downloaded once to --models-dir (default ~/.knitted-trial/models),
// checked against the catalogue's SHA-256, and llama.cpp's server is started for each in turn.
// --base-url uses a server already running instead (LM Studio, Ollama) and starts nothing.

import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundledCatalogue, checkCatalogue, createRuntime, describeComputer, ensureRuntime, fitModel, installModel, measureSpeed, pathsFor, roomFor, runtimeFor, thisComputer } from "../packages/local/src/index.mjs";
import { openaiProvider } from "../packages/agent/src/index.mjs";
import { FAMILIES, report, runTask, scoresFrom } from "./lib/trial.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, d) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
const flag = (name) => process.argv.includes(`--${name}`);
const runs = Number(arg("runs", 5));
const families = (arg("families", FAMILIES.join(","))).split(",").map((f) => f.trim()).filter(Boolean);
const bad = families.filter((f) => !FAMILIES.includes(f));
if (bad.length) { console.error(`No such family: ${bad.join(", ")}. The families are ${FAMILIES.join(", ")}.`); process.exit(1); }
const modelsDir = arg("models-dir", join(homedir(), ".knitted-trial", "models"));
const out = join(root, "claude-workspace", "local-trials");
const today = new Date().toISOString().slice(0, 10);

/** Every run of every family on one model, printed as it goes. */
async function trial(model, provider) {
  const results = [];
  for (const family of families) {
    for (let i = 1; i <= runs; i++) {
      const r = await runTask(family, { provider, dir: await mkdtemp(join(tmpdir(), "knitted-trial-")) });
      results.push(r);
      console.log(`  ${family} ${i}/${runs}: ${r.pass ? "passed" : "failed"}, ${r.why} (${r.calls} calls, ${r.seconds}s)`);
    }
  }
  return results;
}

async function keep(model, results, where) {
  await mkdir(out, { recursive: true });
  const file = join(out, `${today}-${model.id}.md`);
  await writeFile(file, report(model, results, { where }));
  await writeFile(file.replace(/\.md$/, ".json"), JSON.stringify({ model: model.id, at: new Date().toISOString(), where, runs, results }, null, 2));
  console.log(`  Report: ${file}`);
  return scoresFrom(results);
}

const written = {};
const c = await thisComputer();
const where = describeComputer(c, roomFor(c));
console.log(where);

if (arg("base-url")) {
  // A server the person runs: knitted starts nothing, and nothing is written to the catalogue.
  const name = arg("serve-name");
  if (!name) { console.error("Give --serve-name, the model's name on that server."); process.exit(1); }
  const model = { id: name.replace(/[^a-z0-9.-]+/gi, "-").toLowerCase(), name };
  const provider = openaiProvider({ id: `server:${name}`, name, endpoint: async () => ({ baseUrl: arg("base-url"), model: name }), context: Number(arg("context", 32768)), sees: flag("sees"), thinking: !flag("no-thinking"), where: "the server you run" });
  console.log(`${name} at ${arg("base-url")}`);
  const scores = await keep(model, await trial(model, provider), `${where} The model ran on a server the person runs.`);
  console.log(`  Scores: ${JSON.stringify(scores)}`);
  process.exit(0);
}

const catalogue = await bundledCatalogue();
const ids = (arg("models", "") || catalogue.models.filter((m) => m.kind === "chat").map((m) => m.id).join(",")).split(",").map((x) => x.trim()).filter(Boolean);
const file = runtimeFor(catalogue, c);
if (!file) { console.error("The catalogue has no runtime for this computer."); process.exit(1); }
const runtime = createRuntime({ logFile: join(modelsDir, "trial-server.log"), record: join(modelsDir, "trial-runtime.json"), idleMs: 24 * 3600_000 });
await runtime.stopLeftover();
const stop = async () => { await runtime.stop(); process.exit(130); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
const server = await ensureRuntime(file, { modelsDir, tag: catalogue.runtime.llama.tag, os: c.os, onProgress: (n) => process.stdout.write(`\r  The runtime: ${Math.round(n / 1e6)} MB`) });
console.log(`\nllama.cpp ${catalogue.runtime.llama.tag} (${file.compute}): ${server}`);

for (const id of ids) {
  const m = catalogue.models.find((x) => x.id === id);
  if (!m) { console.error(`The catalogue has no ${id}.`); continue; }
  const fit = fitModel(m, c);
  if (fit.group === "big") { console.log(`${m.name}: too big for this computer, left out.`); continue; }
  console.log(`\n${m.name} (${fit.where}, ${fit.context / 1024}K)`);
  await installModel(m, { modelsDir, onProgress: (p) => process.stdout.write(`\r  Downloading: ${Math.round(p.have / 1e6)} of ${Math.round(p.bytes / 1e6)} MB`) });
  const p = pathsFor(modelsDir, m);
  const st = await runtime.start(m.id, { command: [server], weights: p.weights, projector: p.projector, context: fit.context, where: fit.where });
  const speed = await measureSpeed(st.baseUrl);
  console.log(`\n  ${speed.wordsPerSecond} words a second (${speed.tokensPerSecond} tokens)`);
  const provider = openaiProvider({ id: `local:${m.id}`, name: m.name, endpoint: async () => ({ baseUrl: runtime.status().baseUrl, model: m.id }), context: fit.context, sees: !!(m.sees && m.projector), thinking: (Number.parseFloat(m.model.parameters) || 0) >= 3 });
  written[m.id] = await keep(m, await trial(m, provider), `${where} llama.cpp ${catalogue.runtime.llama.tag}, ${fit.where}, ${fit.context / 1024}K context, ${speed.wordsPerSecond} words a second. ${runs} runs a family.`);
  console.log(`  Scores: ${JSON.stringify(written[m.id])}`);
}
await runtime.stop();

if (flag("write") && Object.keys(written).length) {
  const path = join(root, "packages/local/catalogue.json");
  const cat = JSON.parse(await readFile(path, "utf8"));
  for (const m of cat.models) if (written[m.id]) m.knitted = { trialAt: today, scores: written[m.id], note: `Measured by knitted's trial: ${runs} runs of each task, checked in the library.` };
  const r = checkCatalogue(cat);
  if (!r.ok) { console.error(`Not written, it is not right:\n${r.problems.join("\n")}`); process.exit(1); }
  await writeFile(path, `${JSON.stringify(cat, null, 2)}\n`);
  console.log(`\nScores written to ${path}.`);
}
