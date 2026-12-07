// A model that speaks OpenAI's chat completions: llama.cpp's server running a model on this
// computer, or a server the person runs (LM Studio, Ollama). Streamed, with native tool calls.
//
// Chats stay stored as they are, as Anthropic messages, so a chat can go on with Claude after a
// model here, and back. This converts both ways:
//  - tool_use becomes tool_calls, and tool_result a "tool" message;
//  - pictures become image_url data URLs for a model that sees, and words for one that doesn't
//    (a tool's picture comes with a caption in words);
//  - thinking blocks are left out: they belong to the model that wrote them.
// What comes back is read into an Anthropic message, so the agent's loop is the same for both.
// Arguments that are not JSON are said beside the message (`badArgs`), not in it, so the
// message stays one Claude would take.

import { AgentError, TOO_LONG } from "../errors.mjs";

const ID_OK = /^[a-zA-Z0-9_-]{1,64}$/;

const imagePart = (b) => ({ type: "image_url", image_url: { url: b.source?.type === "base64" ? `data:${b.source.media_type};base64,${b.source.data}` : b.source?.url } });
const NO_EYES = "(A picture: this model cannot see pictures, so go by the words with it.)";

/**
 * A conversation as Anthropic messages, as OpenAI chat messages: the instructions first.
 * @param {string} system
 * @param {any[]} messages
 * @param {{ sees?: boolean }} [o]
 */
export function toOpenAI(system, messages, { sees = false } = {}) {
  const out = system ? [{ role: "system", content: system }] : [];
  for (const m of messages) {
    if (m.role === "assistant") {
      const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content ?? [];
      const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n\n").trim();
      const calls = blocks.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
      if (!text && !calls.length) continue;
      out.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    if (typeof m.content === "string") { out.push({ role: "user", content: m.content }); continue; }
    const pics = [], parts = [];
    for (const b of m.content ?? []) {
      if (b.type === "tool_result") {
        const inner = typeof b.content === "string" ? [{ type: "text", text: b.content }] : b.content ?? [];
        const words = [];
        for (const x of inner) {
          if (x.type === "text") words.push(x.text);
          else if (x.type === "image") { if (sees) { pics.push(x); words.push("(Its picture is in the message after the tools' answers.)"); } else words.push(NO_EYES); }
        }
        out.push({ role: "tool", tool_call_id: b.tool_use_id, content: `${b.is_error ? "Error: " : ""}${words.join("\n") || "(nothing)"}` });
      } else if (b.type === "text") parts.push({ type: "text", text: b.text });
      else if (b.type === "image") parts.push(sees ? imagePart(b) : { type: "text", text: "(A picture was attached: this model cannot see pictures.)" });
    }
    // Tools answer in words only: their pictures follow, together, for a model that sees.
    if (pics.length) out.push({ role: "user", content: [{ type: "text", text: "The pictures from the tools' answers, in order:" }, ...pics.map(imagePart)] });
    if (parts.length) out.push({ role: "user", content: parts.every((p) => p.type === "text") ? parts.map((p) => p.text).join("\n\n") : parts });
  }
  return out;
}

const asOpenAI = new WeakMap();
/** The tools as OpenAI takes them, made once for each list. */
export function toOpenAITools(tools) {
  let t = asOpenAI.get(tools);
  if (!t) { t = tools.map((x) => ({ type: "function", function: { name: x.name, description: x.description, parameters: x.inputSchema } })); asOpenAI.set(tools, t); }
  return t;
}

/** Thinking a model writes into its answer instead of beside it, taken out. */
function splitThink(text) {
  const notes = [];
  const rest = text.replace(/<think>([\s\S]*?)(<\/think>|$)/g, (_, t) => { if (t.trim()) notes.push(t.trim()); return ""; });
  return { text: rest.trim(), notes };
}

/**
 * An answer, read as it is written: its words, its thinking (reasoning_content) and its tool
 * calls in pieces. `onDelta` is called as the words or the thinking grow, with all of it so far.
 */
export async function readChat(res, { onDelta } = {}) {
  let text = "", reasoning = "", finish = null, usage = null, model = null, timings = null;
  const calls = [];
  const take = (j) => {
    if (j.error) throw new AgentError(`The model stopped part way: ${j.error.message ?? j.error}`, /context|too long|exceed/i.test(String(j.error.message ?? "")) ? "too_long" : "request");
    if (j.model) model = j.model;
    if (j.usage) usage = j.usage;
    if (j.timings) timings = j.timings;
    for (const c of j.choices ?? []) {
      const d = c.delta ?? c.message ?? {};
      if (d.reasoning_content) { reasoning += d.reasoning_content; onDelta?.({ index: 0, type: "thinking", text: reasoning }); }
      if (d.content) { text += d.content; onDelta?.({ index: 1, type: "text", text: splitThink(text).text }); }
      for (const t of d.tool_calls ?? []) {
        const i = typeof t.index === "number" ? t.index : calls.length;
        const call = (calls[i] ??= { id: "", name: "", args: "" });
        if (t.id) call.id = t.id;
        if (t.function?.name) call.name ||= t.function.name;
        if (t.function?.arguments != null) call.args += typeof t.function.arguments === "string" ? t.function.arguments : JSON.stringify(t.function.arguments);
      }
      if (c.finish_reason) finish = c.finish_reason;
    }
  };
  if (!/text\/event-stream/i.test(res.headers.get("content-type") ?? "")) take(await res.json());
  else {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "", over = false;
    while (!over) {
      const { value, done } = await reader.read();
      buf += done ? dec.decode() : dec.decode(value, { stream: true });
      buf = buf.replace(/\r\n?/g, "\n");
      let at;
      while ((at = buf.indexOf("\n\n")) >= 0) {
        const raw = buf.slice(0, at); buf = buf.slice(at + 2);
        const data = raw.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
        if (!data) continue;
        if (data.trim() === "[DONE]") { over = true; break; }
        let j;
        try { j = JSON.parse(data); } catch { continue; }
        take(j);
      }
      if (done) break;
    }
  }
  return { text, reasoning, calls: calls.filter(Boolean), finish, usage, model, timings };
}

/**
 * What came back, as an Anthropic message. Tool calls get ids Claude would take, and
 * arguments that are not a JSON object are not run: the model is told to call again.
 */
export function toAnthropic(r, { model } = {}) {
  const { text, notes } = splitThink(r.text);
  if (r.reasoning?.trim()) notes.unshift(r.reasoning.trim());
  const content = text ? [{ type: "text", text }] : [];
  const badArgs = {};
  const used = new Set();
  let n = 0;
  for (const c of r.calls) {
    let id = ID_OK.test(c.id) && !used.has(c.id) ? c.id : "";
    while (!id || used.has(id)) id = `toolu_local_${Date.now().toString(36)}_${n++}`;
    used.add(id);
    let input = {};
    const s = c.args.trim();
    if (s) {
      try {
        input = JSON.parse(s);
        if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("not an object");
      } catch { input = {}; badArgs[id] = `Not run: what you sent was not JSON. Call ${c.name || "the tool"} again with its arguments as a JSON object.`; }
    }
    content.push({ type: "tool_use", id, name: c.name || "unnamed", input });
  }
  const stop_reason = r.finish === "length" ? "max_tokens" : r.calls.length ? "tool_use" : "end_turn";
  return {
    model: model ?? r.model, content, stop_reason, notes, badArgs,
    usage: { input_tokens: r.usage?.prompt_tokens ?? r.timings?.prompt_n ?? 0, output_tokens: r.usage?.completion_tokens ?? r.timings?.predicted_n ?? 0 },
    timings: r.timings ?? null,
  };
}

/**
 * A model at an OpenAI-compatible address. `endpoint()` gives the address (ending in /v1) and the
 * model's name there, and may start it first (the runtime on this computer). `context` is how
 * much it reads at once; a reply is at most a quarter of it, and 16,384 tokens. `thinking` off
 * for a model under 3B, which can end a reply with only thinking.
 * @param {{ id: string, name: string, endpoint: () => Promise<{ baseUrl: string, model: string }>, apiKey?: string, fetchImpl?: typeof fetch, sees?: boolean, context?: number, thinking?: boolean, small?: boolean, where?: string, prepare?: (o: { onEvent: (e: object) => void, signal?: AbortSignal }) => Promise<void> }} o
 */
export function openaiProvider({ id, name, endpoint, apiKey, fetchImpl = fetch, sees = false, context = 32_768, thinking = true, small = true, where = "this computer", prepare }) {
  const maxTokens = Math.min(16_384, Math.floor(context / 4));
  return {
    kind: "openai", id, name, free: true, small, sees, context, maxTokens, prepare,
    /**
     * One answer. `schema`: the reply is held to this JSON schema by the server (llama.cpp
     * turns it into a grammar). `thinking`: false for a short task, whatever the model.
     */
    async ask({ system, messages, tools, signal, onDelta, temperature, maxTokens: cap, schema, thinking: think = thinking }) {
      const at = await endpoint();
      const body = {
        model: at.model, messages: toOpenAI(system, messages, { sees }), stream: true, stream_options: { include_usage: true },
        max_tokens: cap ?? maxTokens, ...(tools?.length ? { tools: toOpenAITools(tools), tool_choice: "auto" } : {}),
        // Qwen's numbers for each way of working; a server that has no use for one leaves it.
        ...(think ? { temperature: temperature ?? 0.6, top_p: 0.95 } : { temperature: temperature ?? 0.7, top_p: 0.8 }), top_k: 20,
        chat_template_kwargs: { enable_thinking: think },
        ...(schema ? { response_format: { type: "json_schema", json_schema: { name: "answer", schema, strict: true } } } : {}),
      };
      let res;
      try {
        res = await fetchImpl(`${at.baseUrl.replace(/\/+$/, "")}/chat/completions`, { method: "POST", signal, body: JSON.stringify(body), headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) } });
      } catch (e) {
        if (e?.name === "AbortError") throw new AgentError("Stopped.", "cancelled");
        throw new AgentError(`The model on ${where} is not answering. ${where === "this computer" ? "Open Settings, Your model, to start it again." : "Check that its server is running."}`, "network");
      }
      if (!res.ok) {
        let m = ""; try { const t = await res.text(); m = (() => { try { return JSON.parse(t)?.error?.message ?? t; } catch { return t; } })(); } catch { /* no body */ }
        if (/context|too long|exceed/i.test(m) || res.status === 413) throw new AgentError(TOO_LONG, "too_long");
        if (res.status === 503) throw new AgentError("The model is still starting. Try again in a moment.", "server");
        throw new AgentError(`The model on ${where} could not answer: ${String(m).slice(0, 300) || res.status}`, "request");
      }
      try {
        return toAnthropic(await readChat(res, { onDelta }), { model: id });
      } catch (e) {
        if (e?.name === "AbortError") throw new AgentError("Stopped.", "cancelled");
        if (e instanceof AgentError) throw e;
        throw new AgentError(`The connection to the model on ${where} dropped part way through the answer. Try again.`, "network");
      }
    },
  };
}
