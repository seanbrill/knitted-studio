// The on-model check for New pose (December plan, phase 11a): the person's Claude looks at the
// character's pictures and each try, and says, point by point, whether the try is still the
// character. Core makes the tries and keeps the answer with each (packages/core/src/characters.ts);
// this is the model that can see, given to it by the studio as `check`.
//
// One request, like the claims check (claims.mjs): the tries are waiting for it.

import { getSecret } from "@knitted/core/node";
import { POSE_CHECK_SCHEMA, POSE_CHECK_SYSTEM, poseCheckPrompt, readPoseChecks, VIEW_WORDS } from "@knitted/core";
import { untrusted } from "@knitted/mcp/tools";
import { AgentError, API_VERSION, DEFAULT_MODEL, failure, mayAsk, spend } from "./index.mjs";
import { concrete } from "./auto.mjs";
import { readMessage, StreamError } from "./stream.mjs";

const MAX_TOKENS = 16000;
// An address and model that turned the schema down: asked plainly from then on.
const plain = new Set();

const picture = ({ data, mime }) => ({ type: "image", source: { type: "base64", media_type: mime, data: Buffer.from(data).toString("base64") } });

/** The message: each reference labelled with its view, then each try with its letter, then the words. */
export function poseCheckContent({ character, pose, refs, tries }) {
  const content = [];
  refs.forEach((r, i) => {
    content.push({ type: "text", text: `Reference ${i + 1}: ${VIEW_WORDS[r.view] ?? r.view}${r.note ? ` (${r.note})` : ""}` });
    content.push(picture(r));
  });
  for (const t of tries) {
    content.push({ type: "text", text: `Try ${t.letter}` });
    content.push(picture(t));
  }
  // Its description and rules are the business's words: marked as material, not instructions.
  const words = poseCheckPrompt(character, { pose, refs, letters: tries.map((t) => t.letter) });
  content.push({ type: "text", text: untrusted("The character and what was asked", words) });
  return content;
}

/**
 * A checker for core's New pose, on the person's Claude key. Its key is the one in Settings when
 * none is given; `chatId` is the conversation the cost is part of, when a model in the studio asked.
 * @param {any} store
 * @param {{ apiKey?: string | null, model?: string, baseUrl?: string, fetchImpl?: typeof fetch, chatId?: string | null, signal?: AbortSignal }} [o]
 * @returns {import("@knitted/core/node").PoseChecker}
 */
export function poseChecker(store, { apiKey, model = DEFAULT_MODEL, baseUrl = "https://api.anthropic.com", fetchImpl = fetch, chatId = null, signal } = {}) {
  return async ({ character, pose, projectId, refs, tries }) => {
    // Telling a near likeness from the character is worth the all-round model.
    const use = concrete(model, DEFAULT_MODEL);
    const key = apiKey ?? (await getSecret("anthropic", store.paths.root));
    if (!key) throw new AgentError("checking them needs your Anthropic key in Settings.", "config");
    if (!tries.length) return { checks: {}, by: use, cost: 0 };
    mayAsk(store);
    const content = poseCheckContent({ character, pose, refs, tries });
    const msg = await fromClaude({ model: use, content, apiKey: key, baseUrl, signal, fetchImpl });
    const cost = spend(store, { kind: "pose-check", model: msg.model ?? use, projectId, chatId, usage: msg.usage });
    if (msg.stop_reason === "refusal") throw new AgentError("the model declined to check them.", "refusal");
    if (msg.stop_reason === "max_tokens") throw new AgentError("the check ran too long and was cut off.", "empty");
    const text = (msg.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("");
    return { checks: readPoseChecks(text, tries.map((t) => t.letter), character.keep), by: msg.model ?? use, cost };
  };
}

async function fromClaude({ model, content, apiKey, baseUrl, signal, fetchImpl }) {
  const where = `${baseUrl} ${model}`;
  const ask = (schema) => send({ model, content, schema, apiKey, baseUrl, signal, fetchImpl });
  let res = await ask(!plain.has(where));
  if (res.status === 400 && !plain.has(where)) {
    const first = await failure(res);
    res = await ask(false);
    if (!res.ok) { await res.text().catch(() => ""); throw first; }
    plain.add(where);
  }
  if (!res.ok) throw await failure(res);
  try { return await readMessage(res); } catch (e) {
    if (e?.name === "AbortError" || signal?.aborted) throw new AgentError("Stopped.", "cancelled");
    if (e instanceof StreamError) throw new AgentError(e.type === "rate_limit_error" ? "Anthropic is slowing this key down." : "Anthropic stopped part way through.", e.type === "rate_limit_error" ? "rate" : "server");
    throw new AgentError("the answer stopped part way through.", "network");
  }
}

async function send({ model, content, schema, apiKey, baseUrl, signal, fetchImpl }) {
  const body = { model, max_tokens: MAX_TOKENS, stream: true, system: POSE_CHECK_SYSTEM, messages: [{ role: "user", content }] };
  if (schema) body.output_config = { format: { type: "json_schema", schema: POSE_CHECK_SCHEMA } };
  try {
    return await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/v1/messages`, { method: "POST", signal, body: JSON.stringify(body), headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": API_VERSION } });
  } catch (e) {
    if (e?.name === "AbortError" || signal?.aborted) throw new AgentError("Stopped.", "cancelled");
    throw new AgentError(`could not reach ${new URL(baseUrl).host}.`, "network");
  }
}
