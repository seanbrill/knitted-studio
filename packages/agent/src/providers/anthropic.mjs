// Claude, through the Anthropic Messages API: the request, posting it, reading the streamed
// answer, and what goes wrong, in words. The agent's loop (../index.mjs) asks a provider for
// one answer at a time and reads it as an Anthropic message, whichever provider it is.

import { readMessage, StreamError } from "../stream.mjs";
import { AgentError, TOO_LONG } from "../errors.mjs";

export const API_VERSION = "2023-06-01";
// These models always think, and the thinking counts toward this, so it leaves room for both.
const MAX_TOKENS = 16000;

// What each model is asked for beyond a plain request, each a beta Anthropic documents for
// that model, turned on by its header:
//  - drop_block. A model's thinking is bound to the conversation it was written in. Should
//    the history change under it (an update to knitted that rewords a tool), the model
//    goes on without that thinking instead of the request failing.
//  - updates. The notes a model writes between tool calls come back as text, to show
//    while it works. Without it they come back empty.
//  - fallbacks. A request a safety check declines is run again on the model Anthropic
//    recommends for it. Only on Anthropic's own API, and Haiku has none.
const FEATURES = {
  "claude-opus-5-5": { updates: true, fallbacks: true },
  "claude-sonnet-5-5": { updates: true, fallbacks: true },
  "claude-fable-5-1": { updates: true, fallbacks: true },
  "claude-haiku-5-5": { updates: false, fallbacks: false },
};
// A model at an address (a proxy, say) that turned the betas down: asked plainly from then on.
const plain = new Set();

// The tools as the API takes them, made once for each list.
const asApi = new WeakMap();
const toApiTools = (tools) => {
  let t = asApi.get(tools);
  if (!t) { t = tools.map((x) => ({ name: x.name, description: x.description, input_schema: x.inputSchema })); asApi.set(tools, t); }
  return t;
};

/** One request, as the bytes to send. The instructions and tools are the same every time, so the cache and the model's thinking hold. */
function request({ model, system, messages, tools }, baseUrl, extras) {
  const f = extras ? FEATURES[model] : undefined;
  const betas = [];
  // Cached in two places: the instructions and tools, which never change, and the whole conversation so far.
  // Streamed, so what the model writes can be shown as it writes it (stream.mjs).
  const body = { model, max_tokens: MAX_TOKENS, stream: true, cache_control: { type: "ephemeral" }, system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }], tools: toApiTools(tools), messages };
  if (f) {
    betas.push("thinking-binding-controls-2026-08-01");
    body.thinking = { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } };
    if (f.updates) { betas.push("thinking-display-updates-2026-08-18"); body.thinking.display = "updates"; }
    if (f.fallbacks && new URL(baseUrl).host === "api.anthropic.com") { betas.push("server-side-fallback-2026-07-01"); body.fallbacks = "default"; }
  }
  return { json: JSON.stringify(body), betas };
}

async function post(fetchImpl, baseUrl, apiKey, { json, betas }, signal) {
  try {
    return await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/v1/messages`, { method: "POST", signal, body: json, headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": API_VERSION, ...(betas.length ? { "anthropic-beta": betas.join(",") } : {}) } });
  } catch (e) {
    if (e?.name === "AbortError") throw new AgentError("Stopped.", "cancelled");
    throw new AgentError(`Could not reach ${new URL(baseUrl).host}. Check your connection.`, "network");
  }
}

/** An answer that is not an answer, as the person reads it. */
export async function failure(res) {
  if (res.status === 401 || res.status === 403) return new AgentError("That key was rejected. Check it at console.anthropic.com.", "auth");
  if (res.status === 429) return new AgentError("Anthropic is slowing this key down. Wait a minute and try again.", "rate");
  if (res.status === 413) return new AgentError(TOO_LONG, "too_long");
  if (res.status === 529 || res.status >= 500) return new AgentError("Anthropic is having trouble right now. Try again in a moment.", "server");
  let m = ""; try { m = (await res.json())?.error?.message ?? ""; } catch { /* no body */ }
  return new AgentError(`The model could not be reached: ${m || res.status}`, "request");
}

/** The answer, read as it is written. What goes wrong part way is said as it would be before it began. */
async function answer(res, baseUrl, onDelta) {
  try {
    return await readMessage(res, { onDelta });
  } catch (e) {
    if (e?.name === "AbortError") throw new AgentError("Stopped.", "cancelled");
    if (e instanceof StreamError) {
      if (e.type === "overloaded_error" || e.type === "api_error") throw new AgentError("Anthropic is having trouble right now. Try again in a moment.", "server");
      if (e.type === "rate_limit_error") throw new AgentError("Anthropic is slowing this key down. Wait a minute and try again.", "rate");
      throw new AgentError(`The model could not be reached: ${e.message}`, "request");
    }
    if (e instanceof SyntaxError) throw e;
    throw new AgentError(`The connection to ${new URL(baseUrl).host} dropped part way through the answer. Try again.`, "network");
  }
}

/**
 * Claude on the person's key. `ask` gives one answer as an Anthropic message: content,
 * stop_reason and usage.
 */
export function anthropicProvider({ apiKey, baseUrl = "https://api.anthropic.com", fetchImpl = fetch } = {}) {
  return {
    kind: "anthropic",
    free: false,
    small: false,
    async ask({ model, system, messages, tools, signal, onDelta }) {
      const where = `${baseUrl} ${model}`;
      const ask = { model, system, messages, tools };
      const req = request(ask, baseUrl, !plain.has(where));
      // One request may carry 32 MB at most, and a chat goes whole every time.
      if (req.json.length > 30_000_000) throw new AgentError(TOO_LONG, "too_long");
      const res = await post(fetchImpl, baseUrl, apiKey, req, signal);
      if (res.status === 400 && req.betas.length) {
        // Turned down, perhaps for a beta. Asked plainly, and if that is answered, plainly from now on.
        const first = await failure(res);
        const again = await post(fetchImpl, baseUrl, apiKey, request(ask, baseUrl, false), signal);
        if (!again.ok) { await again.text().catch(() => ""); throw first; }
        plain.add(where);
        return answer(again, baseUrl, onDelta);
      }
      if (!res.ok) throw await failure(res);
      return answer(res, baseUrl, onDelta);
    },
  };
}
