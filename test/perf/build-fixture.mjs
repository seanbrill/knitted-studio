// Builds the perf fixture: one big sheet in a new throwaway library.
//
//   node test/perf/build-fixture.mjs [--seed=1] [--prod]
//
// Everything goes in through the studio's own API, as a person's window or a model's tool would
// send it, so the fixture is made of what the studio really writes. The same seed gives the same
// frame ids, sizes and code bytes. It prints the library's path and what is in it; set
// KNITTED_HOME to that path for the other perf scripts (states.mjs, drivers.mjs, serve.mjs).

import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "../lib/scan.mjs";
import { codeFrame, photo, sentence, title, video, words } from "./content.mjs";
import { MARKER, api, args, assertSafeHome, fail, rng, startStudioOn } from "./lib.mjs";

export const SHAPE = {
  tabs: ["Explore", "Build", "Review"],
  sections: 20,
  pages: 86,          // desktop pages made of layers
  phones: 42,         // of those, how many get a phone version: about half
  code: 62,
  photos: 20,
  fonts: ["bricolage-grotesque-latin-wght-normal.woff2", "fraunces-latin-wght-normal.woff2"],
  pieceYarn: 7,       // photos also shown as pieces; with a pattern, a part and a video that makes 10
  labels: 60,
  comments: 30,
  resolved: 11,
};

// Header, hero and footer on every page; between them the starter blocks, most pages with the first few and some with more.
const STARTERS = ["features", "testimonials", "pricing", "faq"];
const EXTRA = ["logos", "cards", "stats", "steps", "gallery", "call-to-action", "contact-form", "newsletter", "cards", "steps", "stats", "features"];

function blocksFor(r, photos) {
  const pic = () => `yarn:${r.pick(photos)}`;
  const items = (n, make) => Array.from({ length: n }, (_, i) => make(i));
  const slots = {
    hero: () => ({ eyebrow: title(r, 2), headline: title(r, r.int(3, 6)), body: sentence(r, 16), picture: pic() }),
    features: () => ({ title: title(r, 3), intro: sentence(r, 14), items: items(r.int(3, 4), () => ({ title: title(r, 2), body: sentence(r, 12) })) }),
    testimonials: () => ({ title: title(r, 3), items: items(3, () => ({ quote: sentence(r, 20), picture: pic(), name: title(r, 2), role: title(r, 2) })) }),
    pricing: () => ({ title: title(r, 3), intro: sentence(r, 12) }),
    faq: () => ({ title: title(r, 3), items: items(r.int(4, 6), () => ({ question: `${sentence(r, 6).slice(0, -1)}?`, answer: sentence(r, 28) })) }),
    cards: () => ({ title: title(r, 3), intro: sentence(r, 12), items: items(r.int(3, 6), () => ({ picture: pic(), title: title(r, 3), body: sentence(r, 14) })) }),
    gallery: () => ({ title: title(r, 2), pictures: items(r.int(4, 8), () => ({ picture: pic() })) }),
    stats: () => ({ title: title(r, 3), items: items(4, (i) => ({ number: `${r.int(2, 99)}${["k", "%", "x", "+"][i % 4]}`, label: words(r, 2) })) }),
    steps: () => ({ title: title(r, 3), intro: sentence(r, 10), items: items(r.int(3, 5), (i) => ({ number: String(i + 1), title: title(r, 2), body: sentence(r, 12) })) }),
  };
  // Each block is about 650 to 800 px tall, so 3 to 5 of them between header and footer land a page in 3,000 to 7,000.
  const count = r.int(3, 5);
  const mid = [...r.shuffle(STARTERS).slice(0, Math.min(count, STARTERS.length)), ...r.shuffle(EXTRA).slice(0, Math.max(0, count - STARTERS.length))];
  const order = ["logos", "features", "cards", "stats", "steps", "gallery", "testimonials", "pricing", "faq", "call-to-action", "contact-form", "newsletter"];
  const sorted = mid.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return ["header", "hero", ...sorted, "footer"].map((block) => {
    const b = { block };
    if (slots[block]) b.slots = slots[block]();
    return b;
  });
}

async function main() {
  const { flags } = args();
  const seed = Number(flags.seed ?? 1);
  if (!Number.isInteger(seed)) throw new Error("--seed is a whole number.");
  const home = mkdtempSync(join(tmpdir(), "knitted-perf-"));
  process.env.KNITTED_HOME = home;
  assertSafeHome(process.env.KNITTED_HOME);
  const r = rng(seed);
  const studio = await startStudioOn(home, { prod: !!flags.prod });
  let fixture;
  try {
    fixture = await build(studio.url, r, seed, home);
  } finally { await studio.stop(); }
  const counts = readCounts(home, fixture);
  fixture.counts = counts;
  writeFileSync(join(home, MARKER), JSON.stringify(fixture, null, 2));
  console.log(`KNITTED_HOME=${home}`);
  console.log(`seed ${seed}`);
  for (const [k, v] of Object.entries(counts)) console.log(`${k.padEnd(14)}${v}`);
  console.log(`fingerprint   ${fixture.fingerprint}`);
}

async function build(url, r, seed, home) {
  const j = api(url);
  const out = (s) => console.error(`  ${s}`);

  out("project");
  const project = await j("POST", "/api/projects", { name: "Perf fixture", starter: "social" });
  const scratch = await j("POST", "/api/projects", { name: "Perf scratch" });
  const pid = project.id;

  out("Yarn: photos, fonts, video");
  const up = async (name, data, type) => {
    const res = await fetch(`${url}/api/projects/${pid}/yarn?filename=${encodeURIComponent(name)}`, { method: "POST", headers: { "content-type": type }, body: data });
    if (!res.ok) throw new Error(`Uploading ${name} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return (await res.json()).yarn;
  };
  const photos = [];
  const photoBytes = [];
  for (let i = 0; i < SHAPE.photos; i++) {
    const p = await photo(r.fork(`photo${i}`));
    photoBytes.push(p.data.length);
    photos.push(await up(`photo-${String(i + 1).padStart(2, "0")}.jpg`, p.data, "image/jpeg"));
  }
  const fonts = [];
  for (const f of SHAPE.fonts) fonts.push(await up(f, readFileSync(join(ROOT, "packages/fonts/files", f)), "font/woff2"));
  const clip = await up("clip.mp4", await video(), "video/mp4");
  const photoIds = photos.map((y) => y.id);

  out("pattern with motion, part");
  const [pattern] = await j("GET", `/api/projects/${pid}/patterns`);
  const full = await j("GET", `/api/patterns/${pattern.id}`);
  const headline = full.stitches.find((s) => s.slot === "headline") ?? full.stitches[0];
  await j("POST", `/api/patterns/${pattern.id}/commands`, { command: { type: "setMeta", durationMs: 2000 } });
  await j("POST", `/api/patterns/${pattern.id}/commands`, { command: { type: "setMotion", stitchId: headline.id, clips: [{ id: "c1", startMs: 0, endMs: 800, preset: "fade-in" }, { id: "c2", startMs: 800, endMs: 1600, preset: "pulse" }] } });
  const part = await j("POST", `/api/projects/${pid}/parts`, {
    name: "Perf button", category: "cta", kind: "code", scope: "project",
    html: '<a class="pb" data-slot="label">Get started</a>', css: ".pb{display:inline-block;padding:12px 28px;border-radius:999px;background:var(--color-primary);color:var(--color-on-primary);font:600 18px var(--font-body)}",
    slots: [{ name: "label", kind: "text", default: "Get started", locked: false }],
  });

  out("the sheet");
  const design = await j("POST", `/api/projects/${pid}/designs`, { name: "Perf sheet", start: "blank" });
  const did = design.id;
  let batches = 0;
  const lintErrors = [];
  const change = async (ops) => {
    const res = await j("PATCH", `/api/designs/${did}`, { ops });
    batches++;
    for (const [id, list] of Object.entries(res.lint ?? {})) for (const l of list) if (l.level === "error") lintErrors.push(`${id}: ${l.message}`);
    return res.made;
  };

  // Tabs and sections: 20 in 3 tabs, some in a column, some placed freely, some wrapped into rows.
  const tabNames = SHAPE.tabs;
  await change([{ op: "updateTab", tab: design.tabs[0].id, name: tabNames[0] }, { op: "addTab", name: tabNames[1] }, { op: "addTab", name: tabNames[2] }]);
  const perTab = [7, 7, 6];
  const layouts = r.shuffle(["column", "column", "column", "column", "column", "free", "free", "free", "free", "free", "free", "free", "rows", "rows", "rows", "rows", "rows", "rows", "rows", "rows"]);
  const sections = [];
  let n = 0;
  for (let t = 0; t < 3; t++) {
    for (let k = 0; k < perTab[t]; k++, n++) {
      const layout = layouts[n];
      const name = `S${String(n + 1).padStart(2, "0")} ${title(r, 2)}`;
      const op = n === 0 ? { op: "updateSection", section: design.sections[0].id, name, ...(layout === "rows" ? { width: r.int(3000, 4800) } : {}) }
        : { op: "addSection", name, tab: tabNames[t], ...(layout === "rows" ? { width: r.int(3000, 4800) } : {}) };
      const made = await change([op]);
      const id = n === 0 ? design.sections[0].id : made.sections[0];
      sections.push({ id, name, tab: tabNames[t], layout });
    }
  }
  const free = sections.filter((s) => s.layout === "free");
  for (let i = 0; i < free.length; i += 4) {
    await change(free.slice(i, i + 4).map((s) => ({ op: "placeSection", section: s.id, x: r.int(0, 24) * 400, y: r.int(0, 30) * 400 })));
  }
  // The first tab's first section is also moved on its tab by the sheet itself when it is the only one; nothing to do.

  // What goes in: 86 pages, 62 code frames, 10 pieces, dealt to the sections, biggest sections first.
  const jobs = r.shuffle([
    ...Array.from({ length: SHAPE.pages }, () => "page"),
    ...Array.from({ length: SHAPE.code }, () => "code"),
    ...Array.from({ length: SHAPE.pieceYarn + 3 }, (_, i) => `piece${i}`),
  ]);
  const weight = sections.map(() => 0.4 + r.next());
  const total = weight.reduce((a, b) => a + b, 0);
  const deal = sections.map(() => []);
  let at = 0;
  for (const [i, w] of weight.entries()) {
    const take = i === sections.length - 1 ? jobs.length - at : Math.round((w / total) * jobs.length);
    deal[i] = jobs.slice(at, at + take);
    at += take;
  }
  // Rounding can hand out a little more than there is: the last section takes what is left, never less than none.
  const pieceOf = (i) => (i < SHAPE.pieceYarn ? { kind: "yarn", id: photoIds[i % photoIds.length], name: `Photo ${i + 1}` } : i === SHAPE.pieceYarn ? { kind: "pattern", id: pattern.id, name: "Story pattern" } : i === SHAPE.pieceYarn + 1 ? { kind: "part", id: part.id, name: "Perf button" } : { kind: "yarn", id: clip.id, name: "Clip" });

  const pages = [], codes = [], pieces = [], everyFrame = [];
  let codeBytes = 0, codeN = 0, pageN = 0;
  for (const [i, s] of sections.entries()) {
    const list = deal[i];
    const queue = [];
    for (const job of list) {
      if (job === "page") {
        const name = `Page ${++pageN} ${title(r, 2)}`;
        queue.push({ kind: "page", ops: [{ op: "addPage", section: s.id, name, blocks: blocksFor(r, photoIds), header: false, phone: false }] });
      } else if (job === "code") {
        const fork = r.fork(`code${codeN}`);
        const skew = fork.next() ** 3;
        const htmlBytes = Math.round(10_000 + skew * 138_000);
        const cssBytes = Math.round(5_000 + fork.next() ** 2 * 35_000);
        const { html, css } = codeFrame(fork, { htmlBytes, cssBytes, yarn: r.shuffle(photoIds).slice(0, 4) });
        codeBytes += Buffer.byteLength(html) + Buffer.byteLength(css);
        const width = fork.pick([1440, 1440, 1440, 1200, 1080, 834, 390]);
        const height = fork.chance(0.2) ? fork.pick([900, 1200, 1600]) : undefined;
        queue.push({ kind: "code", ops: [{ op: "setFrame", section: s.id, name: `Code ${++codeN} ${title(fork, 2)}`, width, ...(height ? { height } : {}), html, css }] });
      } else {
        const p = pieceOf(Number(job.slice(5)));
        queue.push({ kind: "piece", ops: [{ op: "addPiece", section: s.id, kind: p.kind, id: p.id, name: p.name }] });
      }
    }
    // A batch is one kept version: small ones, so there are more than the fifty that Undo keeps.
    for (let k = 0; k < queue.length; k += 3) {
      const chunk = queue.slice(k, k + 3);
      const made = await change(chunk.flatMap((c) => c.ops));
      chunk.forEach((c, m) => {
        const id = made.frames[m];
        everyFrame.push(id);
        (c.kind === "page" ? pages : c.kind === "code" ? codes : pieces).push({ id, section: s.id });
      });
    }
    out(`section ${i + 1} of ${sections.length}`);
  }

  // A phone version for about half the pages.
  const withPhone = r.shuffle(pages).slice(0, SHAPE.phones);
  const phones = [];
  for (let i = 0; i < withPhone.length; i += 6) {
    const made = await change(withPhone.slice(i, i + 6).map((p) => ({ op: "addVersion", frameId: p.id })));
    phones.push(...made.frames);
  }

  // Labels: titles and notes beside sections and frames, statuses on frames, some free on a tab.
  const labelOps = [];
  const frameIds = [...pages, ...codes, ...pieces].map((f) => f.id);
  for (let i = 0; i < SHAPE.labels; i++) {
    const kind = i % 5;
    const text = sentence(r, r.int(2, 8));
    if (kind === 0) labelOps.push({ op: "addLabel", style: "title", text: title(r, 3), section: r.pick(sections).id });
    else if (kind === 1) labelOps.push({ op: "addLabel", style: "note", text, frame: r.pick(frameIds) });
    else if (kind === 2) labelOps.push({ op: "addLabel", status: r.pick(["Draft", "In review", "Approved"]), frame: frameIds[(i * 7) % frameIds.length] });
    else if (kind === 3) labelOps.push({ op: "addLabel", style: "callout", text, tab: r.pick(tabNames), x: r.int(0, 60) * 100, y: r.int(0, 80) * 100 });
    else labelOps.push({ op: "addLabel", style: "note", text, tab: r.pick(tabNames), x: r.int(0, 60) * 100, y: r.int(0, 80) * 100 });
  }
  for (let i = 0; i < labelOps.length; i += 5) await change(labelOps.slice(i, i + 5));

  out("comments");
  const threads = [];
  for (let i = 0; i < SHAPE.comments; i++) {
    threads.push(await j("POST", "/api/comments", { designId: did, frameId: r.pick(frameIds), x: Math.round(r.next() * 100) / 100, y: Math.round(r.next() * 100) / 100, text: sentence(r, r.int(6, 20)) }));
  }
  for (const t of r.shuffle(threads).slice(0, SHAPE.resolved)) await j("PATCH", `/api/comments/${t.id}`, { resolved: true });

  const meta = await j("GET", `/api/designs/${did}/board`);
  const frames = meta.sections.flatMap((s) => s.frames);
  const fingerprint = createHash("sha1").update(JSON.stringify({ seed, frames: frames.map((f) => [f.id, f.width, f.height ?? null, f.chars, !!f.layered, f.of ?? null, f.piece?.kind ?? null]), codeBytes, photos: photoBytes })).digest("hex").slice(0, 16);

  if (lintErrors.length) console.error(`${lintErrors.length} lint errors, for instance: ${lintErrors.slice(0, 3).join(" | ")}`);
  return {
    seed, home, projectId: pid, scratchProjectId: scratch.id, designId: did, patternId: pattern.id, partId: part.id, videoYarnId: clip.id,
    photoIds, fontIds: fonts.map((f) => f.id), pageFrames: pages.map((p) => p.id), phoneFrames: phones, codeFrames: codes.map((c) => c.id), pieceFrames: pieces.map((p) => p.id),
    sectionIds: sections.map((s) => s.id), changes: batches, codeBytes, photoBytes, fingerprint,
  };
}

function readCounts(home, fx) {
  const db = new DatabaseSync(join(home, "knitted.db"), { readOnly: true });
  try {
    const one = (sql, ...a) => db.prepare(sql).get(...a).n;
    const design = JSON.parse(db.prepare("select data from designs where id = ?").get(fx.designId).data);
    const all = design.sections.flatMap((s) => s.frames);
    return {
      tabs: design.tabs.length,
      sections: design.sections.length,
      frames: all.length,
      layeredPages: all.filter((f) => f.layers).length,
      phoneVersions: all.filter((f) => f.of).length,
      codeFrames: all.filter((f) => !f.layers && !f.of && !f.piece).length,
      pieces: all.filter((f) => f.piece).length,
      yarn: one("select count(*) n from yarn where project_id = ?", fx.projectId),
      labels: design.labels.length,
      comments: one("select count(*) n from comments where design_id = ?", fx.designId),
      versions: one("select count(*) n from design_versions where design_id = ?", fx.designId),
      codeBytes: fx.codeBytes,
    };
  } finally { db.close(); }
}

main().catch(fail);
