// How fast a model is on this computer, measured, not guessed: one short real reply, timed.
// llama-server reports its own timings with each reply; when a server doesn't, the reply's
// tokens over the time it took stand in, which counts reading the prompt too and so is lower.

/** Words are about three quarters of a token in English. */
const WORDS_PER_TOKEN = 0.75;

/** A short real reply from a running model, timed. `baseUrl` ends in /v1. */
export async function measureSpeed(baseUrl, { fetchImpl = fetch, signal, maxTokens = 200 } = {}) {
  const t0 = Date.now();
  const res = await fetchImpl(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      messages: [{ role: "user", content: "In four sentences, tell a small knitwear shop's customers about its new autumn scarves." }],
      max_tokens: maxTokens, temperature: 0.7, stream: false,
      // Qwen3.5 thinks first unless told not to; the speed is of the reply.
      chat_template_kwargs: { enable_thinking: false },
    }),
    signal: signal ?? AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`The model answered ${res.status} to the speed test.`);
  const j = await res.json();
  const seconds = (Date.now() - t0) / 1000;
  const tokens = j.timings?.predicted_n ?? j.usage?.completion_tokens ?? 0;
  const tps = j.timings?.predicted_per_second ?? (seconds > 0 ? tokens / seconds : 0);
  if (!tokens || !tps) throw new Error("The model said nothing to the speed test, so it could not be timed.");
  return {
    tokensPerSecond: Math.round(tps * 10) / 10,
    wordsPerSecond: Math.max(1, Math.round(tps * WORDS_PER_TOKEN)),
    readsPerSecond: j.timings?.prompt_per_second ? Math.round(j.timings.prompt_per_second) : null,
    tokens, seconds: Math.round(seconds * 10) / 10,
    text: String(j.choices?.[0]?.message?.content ?? "").trim(),
  };
}

const about = (s) => (s < 1.5 ? "about a second" : s < 50 ? `about ${Math.round(s)} seconds` : s < 100 ? "a minute or two" : s < 300 ? `about ${Math.round(s / 60)} minutes` : "several minutes");

/**
 * What a speed means for work in knitted, in a line: a caption is about 130 words written,
 * a page from blocks about 2,500 (its tool calls and reading their answers).
 */
export function describeSpeed(wordsPerSecond) {
  const w = Math.max(1, wordsPerSecond);
  return `About ${w} word${w === 1 ? "" : "s"} a second here: a caption in ${about(130 / w)}, a page in ${about(2500 / w)}.`;
}
