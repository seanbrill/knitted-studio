// A stand-in for llama.cpp's server in tests: it takes the same arguments, answers /health
// after a moment, counts tokens in /metrics, and answers chat completions with a fixed reply.
// FAKE_LLAMA=crash prints a few lines and exits before it is ready.

import { createServer } from "node:http";

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const port = Number(arg("--port"));
if (process.env.FAKE_LLAMA === "crash") {
  console.error("llama_model_load: loading model from fake.gguf");
  console.error("llama_model_load: error loading model: unknown model architecture");
  process.exit(1);
}
const started = Date.now();
let tokens = 0;
createServer((req, res) => {
  if (req.url === "/health") { res.statusCode = Date.now() - started > 150 ? 200 : 503; return res.end("{}"); }
  if (req.url === "/metrics") { res.setHeader("content-type", "text/plain"); return res.end(`llamacpp:prompt_tokens_total ${tokens}\nllamacpp:tokens_predicted_total ${tokens}\nllamacpp:requests_processing 0\n`); }
  if (req.url === "/v1/chat/completions") { tokens += 10; res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Hello." } }], usage: { completion_tokens: 136 }, timings: { predicted_n: 136, predicted_per_second: 45.6, prompt_per_second: 812.3 }, args: process.argv.slice(2) })); }
  res.statusCode = 404; res.end();
}).listen(port, "127.0.0.1", () => console.log(`main: server is listening on http://127.0.0.1:${port}`));
