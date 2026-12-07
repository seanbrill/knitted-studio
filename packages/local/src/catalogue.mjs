// The models knitted offers to run on this computer, and the runtime that runs them.
//
// The catalogue is a JSON file in knitted's public FileFreak folder, read with no key, as the
// updater reads the release folder. It is checked against the schema below, kept for a day, and
// the last good copy is used offline. Until that folder is published, and whenever it can't be
// read, the copy that came with this version of knitted is used (catalogue.json beside this
// package). Its shape is Fred's, plus the kind of model, extra files and knitted's own trial scores.

import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
// Imported, not read by path: the bundler puts it in the server, where no path to it holds.
import shipped from "../catalogue.json" with { type: "json" };

const sha = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 is 64 lowercase hex digits");
export const FileSchema = z.object({ file: z.string().min(1).regex(/^[^/\\]+$/, "a file name, not a path"), bytes: z.number().int().positive(), sha256: sha, sources: z.array(z.url()).min(1) });
const Score = z.enum(["good", "okay", "weak"]);
export const FAMILIES = ["captions", "brief", "patterns", "pages", "sites"];

export const ModelSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9.-]*$/),
  kind: z.enum(["chat", "voice", "image"]).default("chat"),
  name: z.string().min(1),
  description: z.string(),
  model: z.object({ repo: z.string(), revision: z.string().regex(/^[0-9a-f]{40}$/), parameters: z.string(), quantization: z.string() }),
  licence: z.object({ name: z.string(), url: z.url(), commercial: z.string() }),
  tools: z.boolean().default(false),
  sees: z.boolean().default(false),
  needs: z.array(z.object({ context: z.number().int().positive(), bytes: z.number().int().positive() })).min(1),
  weights: FileSchema,
  projector: FileSchema.optional(),
  /** Phase 11: an image model's VAE and text encoder, each with its role. */
  extra: z.array(FileSchema.extend({ role: z.string() })).default([]),
  /** A voice model's voices. */
  voices: z.array(z.object({ id: z.string(), name: z.string(), language: z.string() })).optional(),
  knitted: z.object({ trialAt: z.string(), scores: z.partialRecord(z.enum(FAMILIES), Score), note: z.string().optional() }).optional(),
});

export const RuntimeFileSchema = FileSchema.extend({
  os: z.enum(["darwin", "win32", "linux"]),
  arch: z.enum(["arm64", "x64"]),
  compute: z.enum(["metal", "cuda", "vulkan", "cpu"]),
  /** Files that go with it, unpacked into the same folder: CUDA's own runtime on Windows. */
  with: z.array(FileSchema).default([]),
});

export const CatalogueSchema = z.object({
  publishedAt: z.string(),
  runtime: z.object({ llama: z.object({ tag: z.string(), files: z.array(RuntimeFileSchema).min(1) }) }),
  models: z.array(ModelSchema),
}).superRefine((c, ctx) => {
  const ids = new Set();
  for (const m of c.models) { if (ids.has(m.id)) ctx.addIssue({ code: "custom", message: `${m.id} is in the catalogue twice` }); ids.add(m.id); }
});

/** @typedef {z.infer<typeof CatalogueSchema>} Catalogue */
/** @typedef {Catalogue["models"][number]} CatalogueModel */
/** @typedef {Catalogue["runtime"]["llama"]["files"][number]} RuntimeFile */

/**
 * A catalogue checked, or the reasons it isn't one, in words.
 * @returns {{ ok: true, catalogue: Catalogue } | { ok: false, problems: string[] }}
 */
export function checkCatalogue(raw) {
  const r = CatalogueSchema.safeParse(raw);
  if (r.success) return { ok: true, catalogue: r.data };
  return { ok: false, problems: r.error.issues.map((i) => `${i.path.join(".") || "catalogue"}: ${i.message}`) };
}

/** Where the published catalogue is read from: knitted's public models folder, once it is published. */
export const CATALOGUE_URL = process.env.KNITTED_CATALOGUE_URL || "";
const DAY = 86_400_000;

/**
 * The catalogue that came with this version of knitted.
 * @returns {Promise<Catalogue>}
 */
export async function bundledCatalogue() {
  const r = checkCatalogue(structuredClone(shipped));
  if (!r.ok) throw new Error(`The catalogue that came with knitted is not right: ${r.problems.join("; ")}`);
  return r.catalogue;
}

/**
 * The catalogue to use: the published one, kept a day in `cacheFile`; the last good copy when
 * it can't be read; or the one that came with knitted. Says which.
 * @param {{ url?: string, cacheFile?: string, fetchImpl?: typeof fetch, now?: number }} [o]
 * @returns {Promise<{ catalogue: Catalogue, from: "published" | "kept" | "bundled" }>}
 */
export async function getCatalogue({ url = CATALOGUE_URL, cacheFile, fetchImpl = fetch, now = Date.now() } = {}) {
  const cached = cacheFile ? await readFile(cacheFile, "utf8").then((s) => JSON.parse(s), () => null) : null;
  const good = cached && checkCatalogue(cached.catalogue);
  if (good?.ok && now - (cached.at ?? 0) < DAY) return { catalogue: good.catalogue, from: "kept" };
  if (url) {
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`answered ${res.status}`);
      const r = checkCatalogue(await res.json());
      if (!r.ok) throw new Error(r.problems.join("; "));
      if (cacheFile) { await mkdir(dirname(cacheFile), { recursive: true }); await writeFile(cacheFile, JSON.stringify({ at: now, catalogue: r.catalogue })); }
      return { catalogue: r.catalogue, from: "published" };
    } catch {
      if (good?.ok) return { catalogue: good.catalogue, from: "kept" };
    }
  }
  return { catalogue: await bundledCatalogue(), from: "bundled" };
}

/**
 * The runtime build for this computer: the best its graphics card can use, or the processor's.
 * @param {Catalogue} catalogue
 * @param {{ os: string, arch: string, gpu: { compute: string } | null }} c
 * @returns {RuntimeFile | null}
 */
export function runtimeFor(catalogue, c) {
  const files = catalogue.runtime.llama.files.filter((f) => f.os === c.os && f.arch === c.arch);
  const want = c.gpu ? [c.gpu.compute, "cpu"] : ["cpu"];
  // On a Mac, Metal is the build itself: it runs on the processor too.
  for (const compute of want) { const f = files.find((x) => x.compute === compute); if (f) return f; }
  return files.find((x) => x.compute === "metal") ?? null;
}
