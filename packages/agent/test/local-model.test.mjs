// knitted's own agent on a model that speaks OpenAI's chat completions (llama.cpp's server on
// this computer), against a scripted fake: the conversion both ways, a streamed answer with tool
// calls in pieces, and each guard a small model gets.

import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "@knitted/core/node";
import { openaiProvider, runAgent } from "../src/index.mjs";
import { toAnthropic, toOpenAI, readChat } from "../src/providers/openai-compatible.mjs";
import { CIRCLES, NUDGE, createRepeats, fitTo, lenient } from "../src/guards.mjs";
import { priceOf } from "../src/prices.mjs";

const store = openStore(join(mkdtempSync(join(tmpdir(), "knitted-local-agent-")), "k.db"));
const project = store.createProject({ name: "Local", starter: "social" });
const story = () => store.listPatterns(project.id)[0];
const slotText = (slot) => story().stitches.find((s) => s.slot === slot).content;

/** A streamed chat completion: words in pieces, then each tool call's arguments in pieces. */
function sse({ text = "", reasoning = "", calls = [], finish, usage = { prompt_tokens: 900, completion_tokens: 40 } }) {
  const chunks = [];
  if (reasoning) for (const piece of reasoning.match(/.{1,7}/gs)) chunks.push({ choices: [{ index: 0, delta: { reasoning_content: piece } }] });
  if (text) for (const piece of text.match(/.{1,5}/gs)) chunks.push({ choices: [{ index: 0, delta: { content: piece } }] });
  calls.forEach((c, i) => {
    chunks.push({ choices: [{ index: 0, delta: { tool_calls: [{ index: i, id: c.id ?? `call_${i}`, type: "function", function: { name: c.name, arguments: "" } }] } }] });
    const args = typeof c.args === "string" ? c.args : JSON.stringify(c.args);
    for (const piece of args.match(/.{1,6}/gs) ?? []) chunks.push({ choices: [{ index: 0, delta: { tool_calls: [{ index: i, function: { arguments: piece } }] } }] });
  });
  chunks.push({ choices: [{ index: 0, delta: {}, finish_reason: finish ?? (calls.length ? "tool_calls" : "stop") }] });
  chunks.push({ choices: [], usage });
  return chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
}

const servers = [];
after(() => { for (const s of servers) s.close(); });

/** A fake /v1/chat/completions that plays back `script`, one answer per request, and records what it was sent. */
function fake(script) {
  const seen = [];
  const server = createServer(async (req, res) => {
    let b = ""; for await (const c of req) b += c;
    seen.push(JSON.parse(b));
    const next = typeof script === "function" ? script(seen.length, seen) : script[Math.min(seen.length - 1, script.length - 1)];
    res.setHeader("content-type", "text/event-stream");
    res.end(sse(next));
  });
  servers.push(server);
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ baseUrl: `http://127.0.0.1:${server.address().port}/v1`, seen, close: () => server.close() })));
}
const local = (f, o = {}) => openaiProvider({ id: "local:qwen3.5-4b", name: "Qwen3.5 4B", endpoint: async () => ({ baseUrl: f.baseUrl, model: "qwen" }), context: 32768, ...o });

test("a conversation goes to OpenAI's shape and back: tool calls, tool answers, pictures for a model that sees, words for one that doesn't, no thinking", () => {
  const png = { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } };
  const history = [
    { role: "user", content: "Make the headline about spring" },
    { role: "assistant", content: [{ type: "thinking", thinking: "Claude's own", signature: "sig" }, { type: "text", text: "Looking first." }, { type: "tool_use", id: "toolu_1", name: "preview_pattern", input: { patternId: "p1" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: [png, { type: "text", text: "A story, the headline at the top." }] }] },
    { role: "assistant", content: [{ type: "tool_use", id: "toolu_2", name: "fill_slots", input: { slots: { headline: "Spring" } } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_2", is_error: true, content: "locked" }] },
  ];
  const sees = toOpenAI("Rules", history, { sees: true });
  assert.deepEqual(sees.map((m) => m.role), ["system", "user", "assistant", "tool", "user", "assistant", "tool"]);
  assert.deepEqual(sees[2], { role: "assistant", content: "Looking first.", tool_calls: [{ id: "toolu_1", type: "function", function: { name: "preview_pattern", arguments: '{"patternId":"p1"}' } }] }, "thinking is left out");
  assert.match(sees[3].content, /A story, the headline at the top\./);
  assert.deepEqual(sees[4].content[1], { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }, "the picture follows the tools' answers");
  assert.deepEqual([sees[5].content, sees[6].content], [null, "Error: locked"]);
  const blind = toOpenAI("Rules", history, { sees: false });
  assert.equal(blind.length, 6, "no picture message for a model that cannot see");
  assert.match(blind[3].content, /this model cannot see pictures, so go by the words with it\.\)\nA story, the headline at the top\./);

  // Back: ids Claude would take, words and thinking apart, arguments that are not JSON said beside it.
  const m = toAnthropic({ text: "<think>hmm</think>Done.", reasoning: "", calls: [{ id: "call 1!", name: "fill_slots", args: '{"slots":{"headline":"Hi"}}' }, { id: "x", name: "check_pattern", args: "{patternId: p1" }], finish: "tool_calls", usage: { prompt_tokens: 10, completion_tokens: 5 } }, { model: "local:q" });
  assert.deepEqual(m.content.map((b) => b.type), ["text", "tool_use", "tool_use"]);
  assert.equal(m.content[0].text, "Done.");
  assert.deepEqual(m.notes, ["hmm"]);
  assert.match(m.content[1].id, /^[a-zA-Z0-9_-]+$/);
  assert.equal(m.badArgs[m.content[2].id], "Not run: what you sent was not JSON. Call check_pattern again with its arguments as a JSON object.");
  assert.deepEqual([m.stop_reason, m.usage, m.model], ["tool_use", { input_tokens: 10, output_tokens: 5 }, "local:q"]);
  assert.equal(toAnthropic({ text: "", calls: [{ id: "a", name: "x", args: "{}" }], finish: "length" }).stop_reason, "max_tokens", "a call cut off at the reply limit is said as cut off");
});

test("a streamed answer is read with its thinking, words and tool calls in pieces", async () => {
  const body = sse({ reasoning: "First I look.", text: "On it.", calls: [{ name: "describe_pattern", args: { patternId: "p1" } }, { name: "get_brief", args: { projectId: "j1" } }] });
  const seen = [];
  const r = await readChat(new Response(body, { headers: { "content-type": "text/event-stream" } }), { onDelta: (d) => seen.push(d) });
  assert.deepEqual([r.reasoning, r.text, r.finish], ["First I look.", "On it.", "tool_calls"]);
  assert.deepEqual(r.calls.map((c) => [c.name, JSON.parse(c.args)]), [["describe_pattern", { patternId: "p1" }], ["get_brief", { projectId: "j1" }]]);
  assert.deepEqual(seen.at(-1), { index: 1, type: "text", text: "On it." }, "each delta carries all of it so far");
  assert.ok(seen.some((d) => d.type === "thinking" && d.text === "First I look."));
  assert.deepEqual(r.usage, { prompt_tokens: 900, completion_tokens: 40 });
});

test("on a model on this computer the agent fills a slot with one task's tools and short instructions, free, and lenient about a number sent as words", async () => {
  const p = story();
  const f = await fake([
    { calls: [{ name: "fill_slots", args: { projectId: project.id, patternId: p.id, slots: { headline: "Autumn scarves" } } }] },
    { calls: [{ name: "get_guide", args: { topic: "copywriting", page: "1" } }] },
    { text: "I wrote the headline." },
  ]);
  const events = [];
  const r = await runAgent({ store, projectId: project.id, patternId: p.id, prompt: "Headline about autumn scarves", provider: local(f), onEvent: (e) => events.push(e), now: new Date("2026-12-07T10:00:00Z") });
  assert.equal(slotText("headline"), "Autumn scarves");
  assert.equal(r.text, "I wrote the headline.");
  assert.deepEqual([r.model, r.window, r.usage.cost], ["local:qwen3.5-4b", 32768, 0]);
  assert.deepEqual(events[0], { type: "model", model: "local:qwen3.5-4b", name: "Qwen3.5 4B" });
  const first = f.seen[0];
  assert.deepEqual(first.tools.map((t) => t.function.name).sort(), ["check_claims", "check_pattern", "describe_pattern", "fill_slots", "get_brand_guidelines", "get_brief", "get_guide", "knit_pattern", "list_yarn", "preview_pattern", "set_knit_post", "update_stitch"], "the patterns set, whole");
  assert.match(first.messages[0].content, /^You are the model inside knitted\.studio\./);
  assert.match(first.messages[0].content, /Today is Monday 7 December 2026\. This conversation is about the project "Local"/);
  assert.match(first.messages[0].content, /Others you can call by name, and they will be given to you then: .*list_designs/);
  assert.deepEqual([first.chat_template_kwargs, first.max_tokens, first.stream], [{ enable_thinking: true }, 8192, true]);
  assert.equal(priceOf("local:qwen3.5-4b").input, 0);
});

test("a tool outside its set is given to it to call again; one that does not exist is named as such", async () => {
  const p = story();
  const f = await fake([
    { calls: [{ name: "list_designs", args: { projectId: project.id } }, { name: "make_magic", args: {} }] },
    { text: "Done." },
  ]);
  await runAgent({ store, projectId: project.id, patternId: p.id, prompt: "x", provider: local(f) });
  const answers = f.seen[1].messages.filter((m) => m.role === "tool").map((m) => m.content);
  assert.match(answers[0], /^Error: list_designs was not among your tools, so it is given to you now\. Call it again/);
  assert.match(answers[1], /^Error: There is no tool called make_magic\. Your tools are /);
  assert.ok(f.seen[1].tools.some((t) => t.function.name === "list_designs"), "and the next request has it");
});

test("an empty reply gets one nudge, and a second ends the turn", async () => {
  const f = await fake([{ text: "" }, { reasoning: "thinking only" }]);
  const events = [];
  const r = await runAgent({ store, projectId: project.id, prompt: "hello?", provider: local(f), onEvent: (e) => events.push(e) });
  assert.equal(f.seen[1].messages.at(-1).content, NUDGE);
  assert.equal(r.stopped, "empty");
  assert.ok(events.some((e) => e.type === "stopped" && /answered with nothing twice/.test(e.why)));
  assert.ok(events.some((e) => e.type === "note" && e.text === "thinking only"), "its thinking is still shown");
  const g = await fake([{ text: "" }, { text: "Hello! What shall we make?" }]);
  assert.equal((await runAgent({ store, projectId: project.id, prompt: "hello?", provider: local(g) })).text, "Hello! What shall we make?");
});

test("the same call again: not run right after it failed, marked when the answer is the same, and a third time in a row ends the turn", async () => {
  const p = story();
  const same = { name: "describe_pattern", args: { patternId: p.id } };
  const f = await fake([{ calls: [same] }, { calls: [same] }, { calls: [same] }, { text: "never" }]);
  const events = [];
  const r = await runAgent({ store, projectId: project.id, patternId: p.id, prompt: "x", provider: local(f), onEvent: (e) => events.push(e) });
  assert.match(f.seen[2].messages.at(-1).content, /^\(The same answer as the last time you made this call: nothing has changed since\.\)/);
  assert.equal(r.stopped, "circles");
  assert.ok(events.some((e) => e.type === "stopped" && e.why === CIRCLES));
  assert.equal(f.seen.length, 3, "the third is not run, and nothing more is asked");

  const bad = { name: "describe_pattern", args: { patternId: "nope" } };
  const g = await fake([{ calls: [bad] }, { calls: [bad] }, { text: "I could not find it." }]);
  await runAgent({ store, projectId: project.id, prompt: "x", provider: local(g) });
  assert.match(g.seen[2].messages.at(-1).content, /^Error: Not run: you made this same call just before, and it failed: /);

  const rep = createRepeats();
  const a = rep.check("t", { b: 1, a: 2 }); rep.done(a, true, "x");
  const b = rep.check("u", {}); rep.done(b, true, "x");
  assert.equal(rep.check("t", { a: 2, b: 1 }).streak, 1, "only in a row: another call in between starts again");
});

test("a tool call cut off at the reply limit is not run, and it goes on in smaller steps", async () => {
  const p = story();
  const f = await fake([{ calls: [{ name: "fill_slots", args: '{"projectId":"x","slots":{"headline":"Half' }], finish: "length" }, { text: "Smaller steps then." }]);
  const r = await runAgent({ store, projectId: project.id, patternId: p.id, prompt: "x", provider: local(f) });
  assert.match(f.seen[1].messages.at(-1).content, /^Error: Not run: your reply was cut off/);
  assert.equal(r.text, "Smaller steps then.");
});

test("a small model gets 40 rounds at most", async () => {
  let n = 0;
  const f = await fake(() => ({ calls: [{ name: "get_guide", args: { topic: ["start", "designing", "copywriting"][n++ % 3] } }] }));
  const r = await runAgent({ store, projectId: project.id, prompt: "loop", provider: local(f), maxTurns: 5 });
  assert.equal(r.turns, 40);
  assert.equal(r.stopped, "max_turns");
});

test("arguments are read leniently: numbers and flags sent as words, an object sent as JSON in a string", () => {
  const schema = { type: "object", properties: { n: { type: "integer" }, on: { type: "boolean" }, slots: { type: "object" }, list: { type: "array", items: { type: "object", properties: { at: { type: "number" } } } }, name: { type: "string" } } };
  assert.deepEqual(lenient({ n: "40", on: "TRUE", slots: '{"headline":"Hi"}', list: [{ at: "1.5" }], name: "40" }, schema), { n: 40, on: true, slots: { headline: "Hi" }, list: [{ at: 1.5 }], name: "40" });
  assert.deepEqual(lenient({ n: "forty" }, schema), { n: "forty" }, "what can't be read is left for the tool to refuse");
});

test("past what it can read, what came before is summed up; then older tool answers are left out, keeping the last two", async () => {
  const long = "x".repeat(4000);
  const before = [{ role: "user", content: `old ${long}` }, { role: "assistant", content: [{ type: "text", text: "old answer" }] }];
  const answers = (n) => Array.from({ length: n }, (_, i) => [
    { role: "assistant", content: [{ type: "tool_use", id: `t${i}`, name: "get_guide", input: {} }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: `t${i}`, content: long }] },
  ]).flat();
  const messages = [...before, { role: "user", content: "now this" }, ...answers(4)];
  let asked = 0;
  const notes = async (older) => { asked++; assert.equal(older.length, 2); return "notes: project j1"; };
  const fits = await fitTo(messages, { start: 2, budget: 1e6, notes });
  assert.deepEqual([fits.did, asked], [null, 0], "when it fits, it is sent as it is");
  const summed = await fitTo(messages, { start: 2, budget: 17_500, notes });
  assert.equal(summed.did, "summed");
  assert.match(summed.messages[0].content, /^\(Notes on the conversation before this message, summed up to fit:\nnotes: project j1\)\n\nnow this$/);
  const both = await fitTo(messages, { start: 2, budget: 9000, notes });
  assert.equal(both.did, "summed and shortened");
  const kept = both.messages.filter((m) => Array.isArray(m.content) && m.content[0].type === "tool_result").map((m) => m.content[0].content === long);
  assert.deepEqual(kept, [false, false, true, true]);
  assert.ok(messages[4].content[0].content === long && messages[2].content === "now this", "the chat as kept is not changed: only what is sent");

  // In the loop: the notes are written by the model itself, at temperature 0.2, with no tools.
  const f = await fake((n, seen) => (seen.at(-1).tools ? { text: "Done." } : { text: "notes from the model" }));
  const history = [{ role: "user", content: `before ${"y".repeat(60_000)}` }, { role: "assistant", content: [{ type: "text", text: "ok" }] }];
  const events = [];
  await runAgent({ store, projectId: project.id, prompt: "go on", provider: local(f, { context: 16384 }), history, onEvent: (e) => events.push(e) });
  const sum = f.seen.find((b) => !b.tools);
  assert.deepEqual([sum.temperature, sum.max_tokens], [0.2, 900]);
  assert.match(f.seen.at(-1).messages[1].content, /^\(Notes on the conversation before this message, summed up to fit:\nnotes from the model\)/);
  assert.ok(events.some((e) => e.type === "note" && /summed up, so the conversation fits/.test(e.text)));
  assert.match(history[0].content, /^before y/, "the chat keeps all of it, for a larger model later");
});

test("a chat can go on with Claude after a model here: what the model here wrote is a conversation Claude takes", async () => {
  const p = story();
  const f = await fake([{ calls: [{ id: "weird id!", name: "describe_pattern", args: { patternId: p.id } }] }, { text: "Here it is." }]);
  const history = [];
  await runAgent({ store, projectId: project.id, patternId: p.id, prompt: "show me", provider: local(f), history });
  const blocks = history.filter((m) => m.role === "assistant").flatMap((m) => m.content);
  assert.ok(blocks.every((b) => ["text", "tool_use"].includes(b.type)), "no thinking without a signature");
  assert.ok(blocks.filter((b) => b.type === "tool_use").every((b) => /^[a-zA-Z0-9_-]+$/.test(b.id) && Object.keys(b).sort().join() === "id,input,name,type"), "ids Claude takes, and nothing Claude does not");
  const results = history.filter((m) => m.role === "user" && Array.isArray(m.content)).flatMap((m) => m.content);
  assert.deepEqual(results.map((r) => r.tool_use_id), blocks.filter((b) => b.type === "tool_use").map((b) => b.id), "every call answered by its id");
});

test("a model under 3B is asked without thinking; a model here that is not running says how to start it", async () => {
  const f = await fake([{ text: "Hi." }]);
  await runAgent({ store, projectId: project.id, prompt: "hi", provider: local(f, { thinking: false }) });
  assert.deepEqual([f.seen[0].chat_template_kwargs, f.seen[0].temperature], [{ enable_thinking: false }, 0.7]);
  const gone = openaiProvider({ id: "local:x", name: "X", endpoint: async () => ({ baseUrl: "http://127.0.0.1:1/v1", model: "x" }) });
  await assert.rejects(runAgent({ store, projectId: project.id, prompt: "hi", provider: gone }), /The model on this computer is not answering\. Open Settings, Your model, to start it again\./);
});
