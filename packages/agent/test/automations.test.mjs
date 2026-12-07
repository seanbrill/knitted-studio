// An automation's run (phase 8): what it asks the agent, where what it made goes (Review, a
// folder, or out on the post plan, with the knits that need the person kept back and why), a
// Brief brought up to date applied or waiting, failures that turn it off, and the agent held to
// the run's tools, its project and its limits. The agent and the Brief's sync are stood in for
// where the test is of the run around them; a scripted model stands in for the rest.

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  briefsWaiting, createAutomation, getAutomation, getBrief, getChat, getKnit, insertKnit, listRuns, openStore, saveAccount, setAutomationEnabled, setKnitPost, setPostPlan, setProfile, unitKey,
} from "@knitted/core/node";
import { postsPrompt, postsTools, runAgent, runAutomation } from "../src/index.mjs";

const PROFILE = "# Hearth & Loom\n- A small knitwear shop in Bristol.\n- Scarves from £38.\n- Ships to the UK.";
const setup = () => {
  const store = openStore(join(mkdtempSync(join(tmpdir(), "knitted-auto-run-")), "k.db"));
  const p = store.createProject({ name: "Hearth & Loom", starter: "blank" });
  setProfile(store, p.id, PROFILE, { actor: "model" });
  return { store, p };
};
let n = 0;
/** A knit as the engine makes one: `files` formats of one unit, its words as knitted in its report. */
function knit(store, projectId, { name = "Scarf", files = 1, words = [] } = {}) {
  const unit = unitKey(`pt_${name}`, name, "Post", 1080, 1350, null);
  return Array.from({ length: files }, (_, i) => insertKnit(store, { projectId, patternId: `pt_${name}`, patternName: name, jobId: null, batchId: null, label: `${name} · Post`, file: `d/${name}-${n++}.${i ? "jpg" : "png"}`, kind: "image", format: i ? "jpg" : "png", width: 1080, height: 1350, bytes: 10, durationMs: null, hash: `h${n}`, report: { words }, unit, look: "one" }).id);
}
/** The agent's job, stood in for: `make` knits what it would have, as one knit job. */
const agentMaking = (make, seen = []) => (store, args) => {
  seen.push(args);
  const job = store.createJob("agent", null, { prompt: args.prompt });
  const kj = store.createJob("knit", null, {});
  store.updateJob(kj.id, { status: "done", result: { knitIds: make(store) } });
  store.updateJob(job.id, { status: "done", result: { knitJobs: [kj.id], stopped: null } });
  return store.getJob(job.id);
};
/** A model here that answers the claims check: what it can't back, by the words. */
const claimsModel = (unbacked) => ({
  kind: "openai", id: "local:stand-in", name: "Stand-in", free: true, small: true, sees: false, context: 32768, maxTokens: 4096,
  async ask({ messages }) {
    const asked = messages[0].content;
    const claims = unbacked.filter((q) => asked.includes(q)).map((quote) => ({ quote, verdict: "missing", brief: "", why: "The Brief does not say so.", fix: null }));
    return { content: [{ type: "text", text: JSON.stringify({ claims }) }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 10 } };
  },
});

test("what the agent is asked: the count, the patterns, the topics in turn, the rules, and the tools for posts only", () => {
  const { store, p } = setup();
  const pat = store.createPattern(p.id, { name: "Winter scarf" });
  const a = createAutomation(store, p.id, { name: "Weekly posts", plan: { count: 2, patterns: { from: "chosen", ids: [pat.id] }, about: { from: "topics", topics: ["Scarves", "Hats", "Gifts"] }, extras: { text: true, music: true } } });
  const words = postsPrompt(store, a, { topics: ["Hats", "Gifts"] });
  assert.match(words, /^This is "Weekly posts", an automation the person set up for this project\. It runs on its own: they are not here to answer, so do not ask them anything/);
  assert.match(words, /- 2 posts: knit each with knit_pattern, as stills\. Fill a pattern's slots through knit_pattern's rows, one row a post; never change the patterns themselves\./);
  assert.match(words, new RegExp(`- Use only these patterns: Winter scarf \\(${pat.id}\\)\\.`));
  assert.match(words, /- What each is about, one each, in this order: "Hats", "Gifts"\./);
  assert.match(words, /run check_claims on the pattern's words/);
  assert.match(words, /set_knit_post: its caption and hashtags, and a track from the project's music/);
  assert.match(words, /- Use only pictures already in Yarn\.\n- At most 12 files in all\.\n\nWhen you are done/);
  const tools = postsTools(a.plan).split(",");
  for (const t of ["knit_pattern", "set_knit_post", "check_claims", "list_patterns"]) assert.ok(tools.includes(t), t);
  for (const t of ["delete_pattern", "fill_slots", "update_stitch", "propose_swatch", "create_project", "search_stock", "generate_image"]) assert.ok(!tools.includes(t), t);
  assert.ok(postsTools({ ...a.plan, stock: true }).includes("search_stock"));
});

test("a run makes posts: one chat, the agent held to its tools and project, and each knit waits in Review, marked as the run's", async () => {
  const { store, p } = setup();
  const a = createAutomation(store, p.id, { name: "Weekly posts", plan: { count: 2 } });
  const seen = [];
  let made;
  const end = await runAutomation(store, a.id, { startAgentJob: agentMaking((s) => (made = [...knit(s, p.id, { name: "Scarf", files: 2 }), ...knit(s, p.id, { name: "Hat" })]), seen) });
  assert.deepEqual([end.run.state, end.run.summary, end.paused], ["done", "2 posts made, waiting in Review", false]);
  assert.deepEqual(end.run.knitIds, made);
  const args = seen[0];
  assert.deepEqual([args.fixedTools, args.onlyProject, args.knitCap, args.chatId, args.toolSet], [true, p.id, 12, end.run.chatId, postsTools(a.plan)]);
  assert.equal(getChat(store, end.run.chatId).title.startsWith("Weekly posts, "), true);
  for (const id of made) assert.deepEqual([getKnit(store, id).review, getKnit(store, id).automationId, getKnit(store, id).runId], ["waiting", a.id, end.run.id]);
});

test("posting on their own: a knit with words the claims check backs is scheduled; one with no words, or a claim it can't back, waits in Review with why", async () => {
  const { store, p } = setup();
  const x = saveAccount(store, { platform: "x", externalId: "1", name: "Hearth", handle: "hearth", avatar: null, scopes: [], expiresAt: null });
  setPostPlan(store, p.id, { accounts: [x.id], approve: "post" });
  const a = createAutomation(store, p.id, { name: "Daily", model: { use: "local" }, output: { to: "post" }, plan: { count: 3 } });
  const ids = {};
  const end = await runAutomation(store, a.id, {
    localProvider: async () => claimsModel(["Free delivery"]),
    startAgentJob: agentMaking((s) => {
      [ids.good] = knit(s, p.id, { name: "Good", words: [{ slot: "headline", text: "Scarves from £38" }] });
      setKnitPost(s, ids.good, { caption: "Warm scarves for winter." });
      [ids.bare] = knit(s, p.id, { name: "Bare" });
      [ids.claim] = knit(s, p.id, { name: "Claim", words: [{ slot: "headline", text: "Free delivery" }] });
      setKnitPost(s, ids.claim, { caption: "Order today." });
      return [ids.good, ids.bare, ids.claim];
    }),
  });
  assert.equal(end.run.summary, "3 posts made, 1 scheduled, 2 waiting in Review");
  assert.deepEqual([getKnit(store, ids.good).review, getKnit(store, ids.good).approvedTo], ["approved", "post"]);
  assert.deepEqual([getKnit(store, ids.bare).review, getKnit(store, ids.bare).reviewNote], ["waiting", "It has no post text."]);
  assert.deepEqual([getKnit(store, ids.claim).review, getKnit(store, ids.claim).reviewNote], ["waiting", "The claims check can't back \"Free delivery\"."]);
  assert.ok(end.run.notes.includes("Claim · Post waits in Review: The claims check can't back \"Free delivery\"."));
});

test("filed in a folder: approved, nothing posted", async () => {
  const { store, p } = setup();
  const a = createAutomation(store, p.id, { name: "Weekly", output: { to: "folder", folder: "Weekly posts" } });
  let id;
  const end = await runAutomation(store, a.id, { now: new Date("2026-12-07T09:00:00Z"), startAgentJob: agentMaking((s) => ([id] = knit(s, p.id), [id])) });
  assert.equal(end.run.summary, "1 post made, in Automations/Weekly posts/2026-12-07");
  assert.deepEqual([getKnit(store, id).folder, getKnit(store, id).review, getKnit(store, id).approvedTo], ["Automations/Weekly posts/2026-12-07", "approved", "keep"]);
});

test("the Brief from the website: a change waits in Review when it asks first, is applied with its run named when not, and nothing new is said so", async () => {
  const { store, p } = setup();
  const sync = (profile) => (s, o) => {
    const job = s.createJob("sync", o.projectId, {});
    Promise.resolve(o.onProfile(profile, { kind: "site", url: "https://hearth.example" })).then(() => s.updateJob(job.id, { status: "done", result: {} }));
    return s.getJob(job.id);
  };
  const canada = PROFILE.replace("- Ships to the UK.", "- Ships to the UK and Canada.");
  const ask = createAutomation(store, p.id, { name: "Keep the Brief", does: { brief: true, posts: false } });
  const r1 = await runAutomation(store, ask.id, { startSync: sync(canada) });
  assert.deepEqual([r1.run.state, r1.run.summary, r1.run.brief.state], ["done", "A change to the Brief waits in Review", "waiting"]);
  assert.equal(getBrief(store, p.id).profile, PROFILE, "not applied");
  assert.deepEqual(briefsWaiting(store, p.id).map((r) => r.id), [r1.run.id]);

  const apply = createAutomation(store, p.id, { name: "Brief, applied", does: { brief: true, posts: false }, output: { brief: "apply" } });
  const r2 = await runAutomation(store, apply.id, { startSync: sync(canada) });
  assert.equal(r2.run.summary, "The Brief brought up to date (1 line added, 1 taken out)");
  const b = getBrief(store, p.id);
  assert.deepEqual([b.profile, b.canUndo, b.source.url, b.source.automation?.runId], [canada, true, "https://hearth.example", r2.run.id]);
  const r3 = await runAutomation(store, apply.id, { startSync: sync(canada) });
  assert.equal(r3.run.summary, "The Brief had nothing new");
});

test("a run that fails says why, and two in a row turn the automation off", async () => {
  const { store, p } = setup();
  const a = createAutomation(store, p.id, { name: "Local only", model: { use: "local" } });
  setAutomationEnabled(store, a.id, true);
  const r1 = await runAutomation(store, a.id, { localProvider: async () => null });
  assert.deepEqual([r1.run.state, r1.paused], ["failed", false]);
  assert.match(r1.run.summary, /There is no model on this computer to run it on/);
  const r2 = await runAutomation(store, a.id, { localProvider: async () => { throw new Error("It ran out of memory."); } });
  assert.deepEqual([r2.run.state, r2.paused, getAutomation(store, a.id).enabled], ["failed", true, false]);
  assert.match(r2.run.summary, /could not start: It ran out of memory\./);
  assert.deepEqual(listRuns(store, a.id).map((r) => r.state), ["failed", "failed"]);
});

test("the agent on a run: a tool outside the set, or another project, is refused; its own limit stops it between steps", async () => {
  const { store, p } = setup();
  const other = store.createProject({ name: "Elsewhere", starter: "blank" });
  const pat = store.createPattern(other.id, { name: "Theirs" });
  const script = [
    { name: "delete_pattern", input: { patternId: pat.id } },
    { name: "list_patterns", input: { projectId: other.id } },
    { name: "describe_pattern", input: { patternId: pat.id } },
    { name: "list_patterns", input: { projectId: p.id } },
  ];
  const answers = [];
  const model = (free) => ({
    kind: "openai", id: "local:stand-in", name: "Stand-in", free, small: true, sees: false, context: 32768, maxTokens: 4096,
    async ask({ messages }) {
      const last = messages.at(-1);
      if (Array.isArray(last.content)) for (const r of last.content) if (r.type === "tool_result") answers.push([r.is_error ?? false, String(r.content).slice(0, 80)]);
      const next = script[answers.length];
      return next ? { content: [{ type: "tool_use", id: `t${answers.length}`, ...next }], stop_reason: "tool_use", usage: {} } : { content: [{ type: "text", text: "Done." }], stop_reason: "end_turn", usage: {} };
    },
  });
  const r = await runAgent({ store, projectId: p.id, prompt: "Make posts.", provider: model(true), toolSet: postsTools({ stock: false, generate: false }), fixedTools: true, onlyProject: p.id });
  assert.deepEqual(answers.map((x) => x[0]), [true, true, true, false]);
  assert.match(answers[0][1], /^delete_pattern is not one of this task's tools\. They are /);
  assert.equal(answers[1][1], "That is another project's: this task works in its own project only.");
  assert.equal(answers[2][1], "That is another project's: this task works in its own project only.");
  assert.deepEqual(r.knitJobs, []);

  // A model that costs: the run's own limit stops it after the first step.
  answers.length = 0;
  const stopped = await runAgent({ store, projectId: p.id, prompt: "Make posts.", provider: model(false), toolSet: postsTools({}), fixedTools: true, onlyProject: p.id, budget: () => "It reached this automation's limit of $1 a run." });
  assert.equal(stopped.stopped, "limit");
  assert.equal(answers.length, 0, "nothing was answered after the limit");
});
