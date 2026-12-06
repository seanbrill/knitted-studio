// What a tool needs to run: the store, the engine (loaded when first needed, so
// listing projects does not pull in a renderer), per-session limits, and which model
// is calling, so the studio can say who is at work.

import { agentBegin, agentEnd, agentState, getStore } from "@knitted/core/node";
import { TOOLS, toolByName, READ_ONLY } from "./tools.mjs";
import { describeCall, endOf } from "./activity.mjs";
import { notFoundForModel, resolveArgs } from "./resolve.mjs";

let engineMod;
/** The slice of the engine tools use. Loaded lazily and cached. */
export async function loadEngine(store) {
  engineMod ??= await import("@knitted/engine");
  return { ...engineMod, activeVoice: () => engineMod.activeVoice(store) };
}

/**
 * `session`: the connection the calls come in on (an MCP session), so two models of one name are
 * told apart in the studio ("Claude Code 2") and Follow can keep to one of them.
 * @param {{ store?: import("@knitted/core/node").Store, limits?: { maxKnits?: number, knitted?: number }, client?: string, session?: string, tools?: { name: string }[] | null }} [o]
 */
export async function toolContext({ store = getStore(), limits, client, session, tools } = {}) {
  return { store, engine: await loadEngine(store), limits, client, ...(session ? { session } : {}), ...(tools ? { tools: tools.map((t) => t.name) } : {}) };
}

// What an MCP client calls itself in initialize, as a person would say it.
const KNOWN = { "claude-code": "Claude Code", "claude-ai": "Claude", "claude desktop": "Claude", cursor: "Cursor", "cursor-vscode": "Cursor", vscode: "VS Code", "visual studio code": "VS Code", windsurf: "Windsurf", zed: "Zed" };
/** The name the studio shows for a model, from the clientInfo.name it gave when it connected. */
export function clientLabel(name) {
  const n = String(name ?? "").trim();
  if (!n) return "A model";
  return KNOWN[n.toLowerCase()] ?? n.slice(0, 40);
}

function missing(schema, args) {
  return (schema.required ?? []).filter((k) => args?.[k] === undefined || args?.[k] === null || args?.[k] === "");
}

const PAUSED = "The person paused you in the studio, so nothing can be changed right now. Tell them what you were about to do, and wait until they press Resume. Reading, checking and previewing still work.";

// The studio shows every call while it runs and how it ended (packages/core/src/agent.ts).
// Showing it must never be why a call fails, so a write that cannot be made is let go.
const quietly = (f) => { try { return f(); } catch { return null; } };

// The same call refused the same way, again and again, is a model going round in circles. The
// third time, its answer says so and where to look, so a small model is turned before it
// spends the whole conversation on it. Kept per connection, in memory.
const lastRefusal = new Map();
const AGAIN = 3;
function remembered(ctx, name, args, e) {
  const msg = String(e?.message ?? e);
  if (msg === PAUSED) return e;
  const who = ctx.session ?? ctx.client ?? "a model";
  const sig = `${name}\0${JSON.stringify(args ?? {})}\0${msg}`;
  const was = lastRefusal.get(who);
  const n = was?.sig === sig ? was.n + 1 : 1;
  lastRefusal.set(who, { sig, n });
  if (lastRefusal.size > 200) lastRefusal.delete(lastRefusal.keys().next().value);
  if (n < AGAIN) return e;
  return Object.assign(new Error(`${msg}\n\nThis is the ${n === AGAIN ? "third" : `${n}th`} time this same call was refused the same way, so sending it again will not change the answer. Do what the message above says, read get_guide for this kind of task, or tell the person what is in the way.`), { kind: e?.kind });
}

/** Run one tool. Throws a plain-language Error for anything the caller got wrong. */
export async function runTool(name, args, ctx) {
  try {
    const out = await runOne(name, args, ctx);
    lastRefusal.delete(ctx.session ?? ctx.client ?? "a model");
    return out;
  } catch (e) {
    throw remembered(ctx, name, args, e);
  }
}

async function runOne(name, args, ctx) {
  const tool = toolByName[name];
  if (!tool) throw new Error(`There is no tool called "${name}". The tools are: ${TOOLS.map((t) => t.name).join(", ")}.`);
  const { store } = ctx;
  // Names made ids, and an id that is not there answered with what is, before anything runs. A
  // call that names nothing that exists is still shown in the studio, as failed, with that answer.
  let problem = null;
  try { args = resolveArgs(tool.inputSchema, args ?? {}, { store, session: ctx.session }); }
  catch (e) { if (e?.kind !== "not_found") throw e; problem = e; args = args ?? {}; }
  const gone = problem ? [] : missing(tool.inputSchema, args);
  if (gone.length) throw new Error(`${name} needs ${gone.join(", ")}.`);
  const edits = !READ_ONLY.has(name);
  const { summary, where } = quietly(() => describeCall(name, args, store)) ?? { summary: name.replace(/_/g, " "), where: {} };
  const id = quietly(() => agentBegin(store, { client: ctx.client ?? "A model", tool: name, summary, edits, where: problem ? {} : where, ...(ctx.session ? { session: ctx.session } : {}) }));
  if (problem) {
    if (id) quietly(() => agentEnd(store, id, { state: "failed", note: problem.message }));
    throw problem;
  }
  // Paused, a model may still look, and may still stop a job it started.
  if (edits && name !== "cancel_job" && quietly(() => agentState(store).paused)) {
    if (id) quietly(() => agentEnd(store, id, { state: "refused", note: "Paused in the studio." }));
    throw new Error(PAUSED);
  }
  try {
    const out = await tool.handler(args, ctx);
    if (id) quietly(() => agentEnd(store, id, endOf(name, args, out, store)));
    return out;
  } catch (e) {
    const said = notFoundForModel(e, args);
    if (id) quietly(() => agentEnd(store, id, { state: "failed", note: String(said?.message ?? said) }));
    throw said;
  }
}

export { TOOLS };
export { toolsFor, TOOL_SETS } from "./tools.mjs";
// A call in words, for a run's steps in the studio: "Filling headline on Story".
export { describeCall };
