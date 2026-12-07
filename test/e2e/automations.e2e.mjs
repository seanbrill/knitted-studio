// Automations in the running studio (phase 8a): made through the API saved off, said in a
// sentence, turned on from the next time its schedule gives, run now by the scheduler, which ends
// the run saying why when there is no model to run it on; and one a model drafts over MCP is saved
// off, for the person to turn on.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { startStudio } from "./harness.mjs";

let studio, projectId;
const j = async (method, path, body) => {
  const res = await fetch(studio.url + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

before(async () => {
  studio = await startStudio();
  projectId = (await j("POST", "/api/projects", { name: "Hearth & Loom" })).body.id;
});
after(async () => { await studio?.stop(); });

test("made off, turned on from its next time, run now, and a run with no model says why", async () => {
  const made = await j("POST", `/api/projects/${projectId}/automations`, { name: "Weekly posts", schedule: { every: "week", days: [1], time: "09:00", tz: "Europe/London" } });
  assert.equal(made.status, 201);
  assert.deepEqual([made.body.enabled, made.body.nextRunAt, made.body.by], [false, null, "human"]);
  const bad = await j("POST", `/api/projects/${projectId}/automations`, { name: "Never", schedule: { every: "week", days: [] } });
  assert.deepEqual([bad.status, bad.body.error?.message ?? bad.body.message], [400, "Choose at least one day of the week."]);

  const list = (await j("GET", `/api/projects/${projectId}/automations`)).body;
  assert.equal(list[0].says, "Every Monday at 09:00, makes 3 posts from your Brief with Claude, and puts them in Review.");
  const on = (await j("PATCH", `/api/automations/${made.body.id}`, { on: true })).body;
  assert.equal(on.enabled, true);
  assert.equal(new Date(on.nextRunAt).getUTCDay(), 1, "a Monday");

  // No key and no model here: the run fails at once, and says what to do.
  assert.equal((await j("POST", `/api/automations/${made.body.id}/run`)).status, 202);
  let run;
  for (let i = 0; i < 60 && !(run = (await j("GET", `/api/automations/${made.body.id}`)).body.runs.find((r) => r.state !== "running")); i++) await new Promise((r) => setTimeout(r, 500));
  assert.equal(run?.state, "failed");
  assert.match(run.summary, /Anthropic key/);
  assert.ok(run.chatId, "a conversation to read");
  const after = (await j("GET", `/api/automations/${made.body.id}`)).body;
  assert.deepEqual([after.enabled, after.failures, after.nextRunAt], [true, 1, on.nextRunAt], "Run now leaves the schedule as it was");
});

test("a model drafts one over MCP: saved off, and only the person turns it on", async () => {
  const mcp = (await j("GET", "/api/agent/mcp")).body.path;
  const call = async (name, args) => {
    const r = await fetch(studio.url + mcp, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    const t = await r.text();
    const m = JSON.parse(t.startsWith("{") ? t : t.split("\n").find((l) => l.startsWith("data:")).slice(5));
    return JSON.parse(m.result.content[0].text);
  };
  const d = await call("draft_automation", { projectId, name: "Brief, kept fresh", does: { brief: true, posts: false }, schedule: { every: "month", date: 1, time: "08:00", tz: "UTC" } });
  assert.deepEqual([d.on, d.does], [false, "On the 1st of each month at 08:00, reads your website again and puts any change to the Brief in Review for you to approve, with Claude."]);
  const listed = await call("list_automations", { projectId });
  const mine = listed.automations.find((a) => a.id === d.id);
  assert.deepEqual([mine.on, mine.drafted], [false, "by a model, for the person to check"]);
  const last = await call("get_automation_run", { automationId: listed.automations.find((a) => a.name === "Weekly posts").id });
  assert.equal(last.state, "failed");
});
