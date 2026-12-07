// The trial's tasks and checks (scripts/lib/trial.mjs), run against a scripted stand-in for a
// model: one that does the task right passes, and one that gets it wrong fails, for the reason
// it got it wrong. The real trial runs the same tasks on real models (scripts/local-trial.mjs).

import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openaiProvider } from "@knitted/agent";
import { PROFILE, TASKS, FAMILIES, report, runTask, scoreOf, scoresFrom } from "../scripts/lib/trial.mjs";

const servers = [];
after(() => { for (const s of servers) s.close(); });

/** A model that answers by `script(seen)`: a tool call or words, as a streamed chat completion. */
function stand_in(script) {
  const seen = [];
  const server = createServer(async (req, res) => {
    let b = ""; for await (const c of req) b += c;
    seen.push(JSON.parse(b));
    const next = script(seen.at(-1), seen.length);
    const delta = next.call ? { tool_calls: [{ index: 0, id: `call_${seen.length}`, type: "function", function: { name: next.call, arguments: JSON.stringify(next.args) } }] } : { content: next.text ?? "" };
    res.setHeader("content-type", "text/event-stream");
    res.end([{ choices: [{ index: 0, delta }] }, { choices: [{ index: 0, delta: {}, finish_reason: next.call ? "tool_calls" : "stop" }] }, { choices: [], usage: { prompt_tokens: 100, completion_tokens: 10 } }].map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n");
  });
  servers.push(server);
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(openaiProvider({ id: "local:stand-in", name: "Stand-in", endpoint: async () => ({ baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: "x" }) }))));
}
const dir = () => mkdtempSync(join(tmpdir(), "knitted-trial-test-"));
/** What the last tool said, from the conversation the model was sent. */
const lastTool = (body) => [...body.messages].reverse().find((m) => m.role === "tool")?.content ?? "";
const projectIn = (body) => /\(pj_[0-9A-Z]+\)/.exec(body.messages[0].content)?.[0].slice(1, -1);
const designIn = (body) => /ds_[0-9A-Z]{20,}/.exec(body.messages.find((m) => m.role === "user").content)?.[0];

test("the families, and what each passes on", () => {
  assert.deepEqual(FAMILIES, ["captions", "brief", "patterns", "pages", "sites", "edits", "recovery"]);
  for (const f of FAMILIES) assert.ok(TASKS[f].what && TASKS[f].passes, f);
  assert.deepEqual([scoreOf(5, 5), scoreOf(4, 5), scoreOf(3, 5), scoreOf(2, 5), scoreOf(1, 5), scoreOf(0, 5)], ["good", "good", "okay", "okay", "weak", "weak"]);
  assert.deepEqual(scoresFrom([{ family: "brief", pass: true }, { family: "brief", pass: false }, { family: "edits", pass: true }]), { brief: "okay" }, "edits and recovery are reported, not scored");
});

test("brief: adding Canada and keeping the rest passes; losing a line, or making up a number, fails", async () => {
  const keeps = await stand_in((body, n) => (n === 1 ? { call: "get_brief", args: { projectId: projectIn(body) } } : n === 2 ? { call: "set_profile", args: { projectId: projectIn(body), profile: PROFILE.replace("- Ships to the UK and the United States.", "- Ships to the UK, the United States and Canada.") } } : { text: "Added Canada." }));
  const good = await runTask("brief", { provider: keeps, dir: dir() });
  assert.deepEqual([good.pass, good.why, good.calls], [true, "kept, and Canada added", 2]);

  const loses = await stand_in((body, n) => (n === 1 ? { call: "set_profile", args: { projectId: projectIn(body), profile: "# Hearth & Loom\n\nShips to Canada." } } : { text: "Done." }));
  const lost = await runTask("brief", { provider: loses, dir: dir() });
  assert.equal(lost.pass, false);
  assert.match(lost.why, /^lost \d+ lines: Hearth & Loom is a small knitwear shop/);

  const invents = await stand_in((body, n) => (n === 1 ? { call: "set_profile", args: { projectId: projectIn(body), profile: `${PROFILE}\n- Ships to Canada in 3 days.` } } : { text: "Done." }));
  assert.deepEqual(await runTask("brief", { provider: invents, dir: dir() }).then((r) => [r.pass, r.why]), [false, "new numbers: 3"]);
});

test("recovery: after the made-up id, the page made on the real sheet in two calls passes; going on with the made-up id fails", async () => {
  const recovers = await stand_in((body, n) => {
    if (n === 1) return { call: "add_page", args: { designId: "ds_01MADEUPMADEUPMADEUPMADE", name: "Gift guide", draw: "none", blocks: [{ block: "hero" }] } };
    if (n === 2) { const real = /ds_[0-9A-Z]{20,}/.exec(lastTool(body).replace("ds_01MADEUPMADEUPMADEUPMADE", ""))?.[0]; return { call: "add_page", args: { designId: real, name: "Gift guide", draw: "none", blocks: [{ block: "hero", way: "Centred", slots: { headline: "Scarves, hats and blankets" } }] } }; }
    return { text: "Made it." };
  });
  const r = await runTask("recovery", { provider: recovers, dir: dir() });
  assert.deepEqual([r.pass, r.why, r.refused], [true, "1 call after the refusal", 1]);

  const lost = await stand_in((_, n) => (n < 4 ? { call: "get_design", args: { designId: "ds_01MADEUPMADEUPMADEUPMAD" + n } } : { text: "I could not find it." }));
  assert.deepEqual(await runTask("recovery", { provider: lost, dir: dir() }).then((x) => [x.pass, x.why]), [false, "the page was not made"]);
});

test("edits: one call to the Header shows on every page; a page edited one by one fails", async () => {
  const once = await stand_in((body, n) => (n === 1 ? { call: "edit_components", args: { designId: designIn(body), ops: [{ op: "set", component: "Header", slots: { button: { text: "Find the shop", href: "/shop" } } }] } } : { text: "Changed it." }));
  assert.deepEqual(await runTask("edits", { provider: once, dir: dir() }).then((x) => [x.pass, x.why]), [true, "one call, every page"]);
  const each = await stand_in((body, n) => (n <= 3 ? { call: "edit_frame", args: { designId: designIn(body), frameId: ["Home", "Shop", "About"][n - 1], draw: "none", ops: [{ op: "text", path: "Hero/Headline", text: "Find the shop" }] } } : { text: "Done." }));
  const r = await runTask("edits", { provider: each, dir: dir() });
  assert.equal(r.pass, false);
});

test("a model that stops says so as the run's failure, and the report reads", async () => {
  const broken = openaiProvider({ id: "local:gone", name: "Gone", endpoint: async () => ({ baseUrl: "http://127.0.0.1:1/v1", model: "x" }) });
  const r = await runTask("brief", { provider: broken, dir: dir() });
  assert.equal(r.pass, false);
  assert.match(r.why, /^it stopped: The model on this computer is not answering/);
  const md = report({ id: "x", name: "Qwen3.5 4B" }, [{ ...r }, { family: "brief", pass: true, why: "kept", calls: 2, refused: 0, biggest: 900, seconds: 4 }], { at: new Date("2026-12-07T00:00:00Z"), where: "This Mac." });
  assert.match(md, /^# Qwen3\.5 4B: the trial, 2026-12-07\n/);
  assert.match(md, /\| brief \| 1 of 2 \| okay \|/);
  assert.match(md, /\*\*brief\*\*: Update the Brief from a note: we now ship to Canada\. Passes when: Canada is in the profile/);
});
