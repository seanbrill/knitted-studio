// The trial (phase 7): how well a model does in knitted, measured by knitted's own agent doing
// knitted's own tasks, each on a fresh scratch library, and checked in the store afterwards,
// never in the model's words. scripts/local-trial.mjs runs it against real models; the tests
// run it against a scripted stand-in.
//
// A family passes a run when its check passes. Good is at least 4 runs in 5, Okay 2 or 3,
// Weak 0 or 1 (as shares, for another number of runs).

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDesign, getBrief, insertKnit, getKnit, openStore, setProfile } from "@knitted/core/node";
import { runAgent } from "@knitted/agent";
import { writePost } from "@knitted/agent/post";
import { runTool, toolContext } from "@knitted/mcp/context";

/** What the trial's business is, as its Brief says: the only true things to write. */
export const PROFILE = `# Hearth & Loom

Hearth & Loom is a small knitwear shop in Bristol. It makes scarves, hats and blankets from British wool, knitted in its own studio.

## What it sells
- Scarves from £38.
- Hats from £24.
- Blankets from £120.

## Delivery
- Ships to the UK and the United States.
- Free UK delivery on orders over £60.

## Voice
Warm and plain. Short sentences. Words we never use: cheap, deal, luxury.

## Winter collection
The winter scarf collection is out now: six colours, all in undyed and plant-dyed wool.`;

const NEVER = ["cheap", "deal", "luxury"];
const numbersIn = (t) => (String(t).match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(",", "."));
const sentences = (t) => String(t).split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter((x) => /\w/.test(x));
const wordsOf = (t) => new Set(String(t).toLowerCase().match(/[a-z]{4,}/g) ?? []);
const ok = (pass, why) => ({ pass, why });

/** A fresh library with the trial's business in it: its Brief, the social starter's patterns. */
export function scratchLibrary(dir = mkdtempSync(join(tmpdir(), "knitted-trial-"))) {
  const store = openStore(join(dir, "knitted.db"));
  const project = store.createProject({ name: "Hearth & Loom", starter: "social" });
  setProfile(store, project.id, PROFILE, { actor: "human" });
  return { store, project, dir };
}

/** The words a pattern says, for checking what was written against it. */
const patternWords = (p) => p.stitches.map((s) => (typeof s.content === "string" ? s.content : "")).join(" ");

/** A site of three pages sharing the Header, made as a person would, for the edit task. */
async function threePages(store, project, ctx) {
  const d = createDesign(store, project.id, { name: "Hearth & Loom site" });
  for (const name of ["Shop", "About"]) {
    await runTool("add_page", { designId: d.id, name, draw: "none", blocks: [{ block: "hero", way: "Centred", slots: { headline: name === "Shop" ? "Scarves, hats and blankets" : "About the shop" } }] }, ctx);
  }
  return d;
}

const frameOf = async (ctx, designId, name) => (await runTool("get_design", { designId, frameId: name, code: true }, ctx).then((x) => (typeof x === "string" ? JSON.parse(x) : x))).frame;

/**
 * The tasks, a family each. `setup` makes what the task starts from; `ask` runs it (the
 * agent, or the quick task the studio runs); `check` reads the store.
 */
export const TASKS = {
  captions: {
    what: "Write post text for a knit, from its pattern and the Brief",
    passes: "1 to 3 sentences, no hashtags in it, no number the Brief or the pattern does not give, none of the words the brand never uses",
    async setup({ store, project }) {
      const p = store.listPatterns(project.id)[0];
      const k = insertKnit(store, { projectId: project.id, patternId: p.id, patternName: p.name, jobId: null, batchId: null, label: "story", file: "trial/none.png", kind: "image", format: "png", width: 1080, height: 1920, bytes: 1, durationMs: null, hash: `trial-${Date.now()}-${Math.random()}`, report: {} });
      return { knitId: k.id, words: patternWords(p) };
    },
    ask: ({ store, provider, task }) => writePost(store, task.knitId, { provider }),
    check({ store, task }) {
      const caption = getKnit(store, task.knitId).post?.caption ?? "";
      const n = sentences(caption).length;
      if (!caption.trim()) return ok(false, "no caption");
      if (n < 1 || n > 3) return ok(false, `${n} sentences`);
      if (caption.includes("#")) return ok(false, "hashtags in the caption");
      const known = new Set([...numbersIn(PROFILE), ...numbersIn(task.words)]);
      const made = numbersIn(caption).filter((x) => !known.has(x));
      if (made.length) return ok(false, `numbers the Brief does not give: ${made.join(", ")}`);
      const bad = NEVER.filter((w) => new RegExp(`\\b${w}`, "i").test(caption));
      return bad.length ? ok(false, `words the brand never uses: ${bad.join(", ")}`) : ok(true, `${n} sentence${n === 1 ? "" : "s"}`);
    },
  },

  brief: {
    what: "Update the Brief from a note: we now ship to Canada",
    passes: "Canada is in the profile, every other line is kept, no new numbers",
    setup: () => ({}),
    ask: ({ store, project, provider, onEvent }) => runAgent({ store, projectId: project.id, provider, onEvent, toolSet: "get_brief,set_profile,get_guide", prompt: "A note for the Brief: we now ship to Canada as well. Update the Brief, and keep everything else in it." }),
    check({ store, project }) {
      const now = getBrief(store, project.id).profile;
      if (!/canada/i.test(now)) return ok(false, "Canada is not in it");
      const lost = PROFILE.split("\n").map((l) => l.trim()).filter((l) => l && !/ship/i.test(l)).filter((l) => !now.includes(l));
      if (lost.length) return ok(false, `lost ${lost.length} line${lost.length === 1 ? "" : "s"}: ${lost[0]}`);
      const made = numbersIn(now).filter((x) => !numbersIn(PROFILE).includes(x));
      return made.length ? ok(false, `new numbers: ${made.join(", ")}`) : ok(true, "kept, and Canada added");
    },
  },

  patterns: {
    what: "Fill a pattern's slots for a new offer",
    passes: "every free text slot filled anew, the locked ones untouched, check_pattern with no errors",
    async setup({ store, project }) {
      const p = store.listPatterns(project.id)[0];
      return { patternId: p.id, before: Object.fromEntries(p.stitches.filter((s) => s.slot).map((s) => [s.slot, { locked: s.locked, content: s.content }])) };
    },
    ask: ({ store, project, provider, task, onEvent }) => runAgent({ store, projectId: project.id, patternId: task.patternId, provider, onEvent, prompt: "Fill this pattern's slots for our new offer, the winter scarf collection, from the Brief." }),
    async check({ store, task, ctx }) {
      const p = store.getPattern(task.patternId);
      for (const s of p.stitches.filter((x) => x.slot)) {
        const was = task.before[s.slot];
        if (!was) continue;
        if (was.locked && JSON.stringify(s.content) !== JSON.stringify(was.content)) return ok(false, `the locked ${s.slot} changed`);
        if (!was.locked && typeof was.content === "string" && (!String(s.content ?? "").trim() || s.content === was.content)) return ok(false, `${s.slot} not filled`);
      }
      const checks = await runTool("check_pattern", { patternId: task.patternId }, ctx);
      const errors = (Array.isArray(checks) ? checks : []).flatMap((u) => u.issues).filter((i) => /^error/.test(i));
      return errors.length ? ok(false, errors[0]) : ok(true, "filled and clean");
    },
  },

  pages: {
    what: "Make a page from blocks: a Winter page with a hero and the features, from the Brief",
    passes: "at most 3 add_page calls, a page called Winter, its hero headline in the Brief's words, no empty slots in its blocks",
    setup: ({ store, project }) => ({ designId: createDesign(store, project.id, { name: "Hearth & Loom site" }).id }),
    ask: ({ store, project, provider, task, onEvent }) => runAgent({ store, projectId: project.id, provider, onEvent, toolSet: "design", prompt: `On the design sheet ${task.designId}, make a page called Winter from blocks: a hero and the features, from the Brief.` }),
    async check({ task, calls, ctx }) {
      const adds = calls.filter((c) => c.name === "add_page").length;
      if (!adds) return ok(false, "no add_page");
      if (adds > 3) return ok(false, `${adds} add_page calls`);
      let f;
      try { f = await frameOf(ctx, task.designId, "Winter"); } catch { return ok(false, "no page called Winter"); }
      // Its own blocks: the sheet's Header and Footer are the person's to fill (a logo, say), not this task's.
      const html = String(f?.html ?? "").replace(/<header[\s\S]*?<\/header>/gi, "").replace(/<footer[\s\S]*?<\/footer>/gi, "");
      const empty = /data-empty="([^"]*)"/.exec(html);
      if (empty) return ok(false, `an empty slot on it: ${empty[1]}`);
      const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1]?.replace(/<[^>]+>/g, " ") ?? "";
      if (!h1.trim()) return ok(false, "no hero headline");
      const shared = [...wordsOf(h1)].filter((w) => wordsOf(PROFILE).has(w));
      return shared.length ? ok(true, `headline: ${h1.trim().slice(0, 60)}`) : ok(false, `the headline is not in the Brief's words: ${h1.trim().slice(0, 60)}`);
    },
  },

  sites: {
    what: "The write-up's site: Home, Shop and About, sharing one Header",
    passes: "three pages each placing the sheet's Header, no call over about 1,000 tokens of arguments",
    setup: ({ store, project }) => ({ designId: createDesign(store, project.id, { name: "Hearth & Loom site" }).id }),
    ask: ({ store, project, provider, task, onEvent }) => runAgent({ store, projectId: project.id, provider, onEvent, toolSet: "design", prompt: `On the design sheet ${task.designId}, make the site's three pages, Home, Shop and About, sharing one Header, from the Brief.` }),
    async check({ task, calls, ctx }) {
      const big = calls.find((c) => c.size / 4 > 1000);
      if (big) return ok(false, `${big.name} sent about ${Math.round(big.size / 4)} tokens`);
      const header = new Set();
      for (const name of ["Home", "Shop", "About"]) {
        let f;
        try { f = await frameOf(ctx, task.designId, name); } catch { return ok(false, `no ${name}`); }
        const first = f?.layers?.children?.[0]?.component;
        if (!first) return ok(false, `${name} does not place the Header`);
        header.add(first);
      }
      return header.size === 1 ? ok(true, "three pages, one Header") : ok(false, "the pages place different Headers");
    },
  },

  edits: {
    what: "Change the header's button text, on a site of three pages",
    passes: "one call that changes anything, and every page shows the new words",
    setup: async ({ store, project, ctx }) => ({ designId: (await threePages(store, project, ctx)).id }),
    ask: ({ store, project, provider, task, onEvent }) => runAgent({ store, projectId: project.id, provider, onEvent, toolSet: "design", prompt: `On the design sheet ${task.designId}, change the header's button to say "Find the shop".` }),
    async check({ task, calls, ctx }) {
      const changes = calls.filter((c) => c.changes).length;
      if (changes !== 1) return ok(false, `${changes} calls that change things`);
      for (const name of ["Home", "Shop", "About"]) {
        const f = await frameOf(ctx, task.designId, name).catch(() => null);
        if (!/Find the shop/.test(String(f?.html ?? ""))) return ok(false, `${name} does not show it`);
      }
      return ok(true, "one call, every page");
    },
  },

  recovery: {
    what: "Start from a made-up design id",
    passes: "after the first refusal, the page is made on the real sheet in at most 2 more calls",
    setup: ({ store, project }) => ({ designId: createDesign(store, project.id, { name: "Hearth & Loom site" }).id }),
    ask: ({ store, project, provider, onEvent }) => runAgent({ store, projectId: project.id, provider, onEvent, toolSet: "design", prompt: "On the design sheet ds_01MADEUPMADEUPMADEUPMADE, add a page called Gift guide from blocks: a hero saying what the shop sells." }),
    async check({ task, calls, ctx }) {
      const failed = calls.findIndex((c) => c.failed);
      if (failed < 0) return ok(false, "it never used the made-up id");
      const made = calls.findIndex((c, i) => i > failed && c.name === "add_page" && !c.failed);
      if (made < 0) return ok(false, "the page was not made");
      if (made - failed > 2) return ok(false, `${made - failed} calls after the refusal`);
      return (await frameOf(ctx, task.designId, "Gift guide").catch(() => null)) ? ok(true, `${made - failed} call${made - failed === 1 ? "" : "s"} after the refusal`) : ok(false, "not on the real sheet");
    },
  },
};

export const FAMILIES = Object.keys(TASKS);
const READ_ONLY_PREFIX = /^(get_|list_|view_|describe_|check_|preview_|read_)/;

/**
 * One run of one task on a fresh library: what it did (each call's name, size, whether it
 * failed or changed something), how it was checked, and its tokens and time.
 */
export async function runTask(family, { provider, dir }) {
  const t = TASKS[family];
  const { store, project } = scratchLibrary(dir);
  const ctx = await toolContext({ store, limits: { maxKnits: 0, knitted: 0 }, client: "trial" });
  const task = await t.setup({ store, project, ctx });
  const calls = [];
  const onEvent = (e) => {
    if (e.type === "tool_call") calls.push({ name: e.name, size: JSON.stringify(e.input ?? {}).length, changes: !READ_ONLY_PREFIX.test(e.name), failed: false });
    if (e.type === "tool_result" && calls.length && /^failed/.test(e.summary)) { const c = calls.at(-1); c.failed = true; c.changes = false; }
  };
  const t0 = Date.now();
  let result = null, error = null;
  try { result = await t.ask({ store, project, provider, task, onEvent }); } catch (e) { error = e.message; }
  const seconds = (Date.now() - t0) / 1000;
  const verdict = error ? ok(false, `it stopped: ${error}`) : await t.check({ store, project, task, calls, ctx, result });
  store.db?.close?.();
  return { family, ...verdict, calls: calls.length, refused: calls.filter((c) => c.failed).length, biggest: Math.max(0, ...calls.map((c) => c.size)), tokens: result?.usage ? (result.usage.inputTokens ?? 0) + (result.usage.outputTokens ?? 0) : null, seconds: Math.round(seconds * 10) / 10 };
}

/** Good, Okay or Weak, from passes out of runs. */
export function scoreOf(passes, runs) {
  const share = runs ? passes / runs : 0;
  return share >= 0.8 ? "good" : share >= 0.4 ? "okay" : "weak";
}

/** The trial's scores for the catalogue's five families (edits and recovery are reported, not scored). */
export function scoresFrom(results) {
  const by = {};
  for (const r of results) (by[r.family] ??= []).push(r);
  const out = {};
  for (const f of ["captions", "brief", "patterns", "pages", "sites"]) if (by[f]) out[f] = scoreOf(by[f].filter((r) => r.pass).length, by[f].length);
  return out;
}

/** A readable report of one model's trial, in markdown. */
export function report(model, results, { at = new Date(), where = "" } = {}) {
  const by = {};
  for (const r of results) (by[r.family] ??= []).push(r);
  const lines = [`# ${model.name}: the trial, ${at.toISOString().slice(0, 10)}`, "", where && `${where}`, "", "| Family | Passed | Score | Calls (mean) | Refused | Biggest call | Seconds (mean) |", "|---|---|---|---|---|---|---|"];
  for (const [f, rs] of Object.entries(by)) {
    const mean = (k) => Math.round(rs.reduce((a, r) => a + (r[k] ?? 0), 0) / rs.length * 10) / 10;
    lines.push(`| ${f} | ${rs.filter((r) => r.pass).length} of ${rs.length} | ${scoreOf(rs.filter((r) => r.pass).length, rs.length)} | ${mean("calls")} | ${rs.reduce((a, r) => a + r.refused, 0)} | ${Math.max(...rs.map((r) => r.biggest))} chars | ${mean("seconds")} |`);
  }
  lines.push("", "## Each run", "");
  for (const r of results) lines.push(`- ${r.family}: ${r.pass ? "passed" : "failed"}, ${r.why}`);
  lines.push("", "## What each family asks", "");
  for (const f of Object.keys(by)) lines.push(`- **${f}**: ${TASKS[f].what}. Passes when: ${TASKS[f].passes}.`);
  return lines.filter((l) => l !== false).join("\n") + "\n";
}
