#!/usr/bin/env node
// Builds packages/local/catalogue.json: the models knitted offers to run on this computer, and
// the llama.cpp runtime that runs them.
//
//   node scripts/local-catalogue.mjs --fred ../FileFreak.io/fred/catalogue.json [--tag b13043]
//
// Each model's file, size, SHA-256, revision and memory needs come from Fred's catalogue (the same
// files, measured by llm-factory's estimator), with knitted's own words. The runtime builds come
// from llama.cpp's GitHub release at the pinned tag, with the SHA-256 GitHub records for each.
// Scores from knitted's trial (scripts/local-trial.mjs) already in the catalogue are kept.
// Publishing it to knitted's public FileFreak folder is the person's step, with their key.

import { readFile, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { checkCatalogue } from "../packages/local/src/catalogue.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "packages/local/catalogue.json");
const arg = (name, d) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };

/** The models offered, by Fred's ids, with what knitted says about each. Only licences that allow any business use. */
const OFFERED = {
  "qwen3.5-0.8b": "The smallest: quick on any computer, for captions and short edits.",
  "qwen3.5-2b": "Small and quick: captions, post text and keeping the Brief up to date.",
  "qwen3.5-4b": "A good all-rounder for a laptop: post text, the Brief and filling patterns.",
  "qwen3.5-9b": "The strongest that fits most computers with 16 GB or more: pages from blocks too.",
  "gemma-4-12b": "Larger, for a computer with room to spare.",
};
/** Which builds knitted runs, by the name of each in llama.cpp's release. */
const BUILDS = [
  { os: "darwin", arch: "arm64", compute: "metal", name: (t) => `llama-${t}-bin-macos-arm64.tar.gz` },
  { os: "win32", arch: "x64", compute: "cuda", name: (t) => `llama-${t}-bin-win-cuda-12.4-x64.zip`, with: ["cudart-llama-bin-win-cuda-12.4-x64.zip"] },
  { os: "win32", arch: "x64", compute: "vulkan", name: (t) => `llama-${t}-bin-win-vulkan-x64.zip` },
  { os: "win32", arch: "x64", compute: "cpu", name: (t) => `llama-${t}-bin-win-cpu-x64.zip` },
  { os: "linux", arch: "x64", compute: "vulkan", name: (t) => `llama-${t}-bin-ubuntu-vulkan-x64.tar.gz` },
  { os: "linux", arch: "x64", compute: "cpu", name: (t) => `llama-${t}-bin-ubuntu-x64.tar.gz` },
];

const fredFile = arg("fred");
if (!fredFile) { console.error("Give --fred <path to FileFreak's fred/catalogue.json>."); process.exit(1); }
const fred = JSON.parse(await readFile(fredFile, "utf8"));
const was = await readFile(out, "utf8").then((s) => JSON.parse(s), () => ({ models: [] }));
const tag = arg("tag", was.runtime?.llama?.tag);
if (!tag) { console.error("Give --tag, a llama.cpp release like b13043."); process.exit(1); }

const res = await fetch(`https://api.github.com/repos/ggml-org/llama.cpp/releases/tags/${tag}`, { headers: { accept: "application/vnd.github+json" } });
if (!res.ok) { console.error(`GitHub answered ${res.status} for llama.cpp ${tag}.`); process.exit(1); }
const assets = new Map((await res.json()).assets.map((a) => [a.name, a]));
const fileOf = (name) => {
  const a = assets.get(name);
  if (!a) throw new Error(`llama.cpp ${tag} has no ${name}.`);
  const sha = /^sha256:([0-9a-f]{64})$/.exec(a.digest ?? "")?.[1];
  if (!sha) throw new Error(`GitHub gives no SHA-256 for ${name}.`);
  return { file: name, bytes: a.size, sha256: sha, sources: [a.browser_download_url] };
};

const models = Object.entries(OFFERED).map(([id, description]) => {
  const f = fred.configurations.find((m) => m.id === id);
  if (!f) throw new Error(`Fred's catalogue has no ${id}.`);
  const kept = was.models.find((m) => m.id === id);
  return {
    id, kind: "chat", name: f.name, description, model: f.model, licence: f.licence, tools: f.tools, sees: false,
    needs: f.needs, weights: f.weights, extra: [], ...(kept?.knitted ? { knitted: kept.knitted } : {}),
  };
});
const catalogue = {
  publishedAt: new Date().toISOString(),
  runtime: { llama: { tag, files: BUILDS.map((b) => ({ ...fileOf(b.name(tag)), os: b.os, arch: b.arch, compute: b.compute, with: (b.with ?? []).map(fileOf) })) } },
  models,
};
const r = checkCatalogue(catalogue);
if (!r.ok) { console.error(`Not written, it is not right:\n${r.problems.join("\n")}`); process.exit(1); }
await writeFile(out, `${JSON.stringify(catalogue, null, 2)}\n`);
console.log(`Wrote ${out}: ${models.length} models, llama.cpp ${tag} for ${BUILDS.length} builds.`);
