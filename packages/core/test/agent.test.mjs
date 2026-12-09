// What a model is doing, kept where every window and both MCP doors can read it. A call
// starts and ends, the person can pause it, and a call whose process died does not read
// as working forever.

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentBegin, agentEnd, agentRev, agentState, openStore, setAgentPaused } from "../src/node.ts";

const file = () => join(mkdtempSync(join(tmpdir(), "knitted-agent-")), "k.db");
const call = (summary = "Filling headline on Story") => ({ client: "Claude Code", tool: "fill_slots", summary, edits: true, where: { projectId: "pj", patternId: "pt", stitchIds: ["a"] } });

test("a call is working until it says how it ended, and what it made is added to where it worked", () => {
  const store = openStore(file());
  const rev = agentRev(store);
  const id = agentBegin(store, call());
  assert.equal(agentRev(store), rev + 1, "a start is news for the change stream");
  let [c] = agentState(store).calls;
  assert.equal(c.state, "running");
  assert.equal(c.summary, "Filling headline on Story");
  assert.equal(c.endedAt, undefined);
  agentEnd(store, id, { state: "refused", note: "x".repeat(500), where: { stitchIds: ["a", "b"] } });
  [c] = agentState(store).calls;
  assert.equal(c.state, "refused");
  assert.equal(c.note.length, 300, "a long reason is cut, not dropped");
  assert.deepEqual(c.where, { projectId: "pj", patternId: "pt", stitchIds: ["a", "b"] });
  assert.ok(Date.parse(c.endedAt) >= Date.parse(c.startedAt));
  assert.equal(agentRev(store), rev + 2);
});

test("watching a model is not a change to the library, so open windows do not refetch for it", () => {
  const store = openStore(file());
  const rev = store.rev();
  agentEnd(store, agentBegin(store, call()), { state: "done" });
  setAgentPaused(store, true);
  assert.equal(store.rev(), rev);
});

test("only the newest calls are kept", () => {
  const store = openStore(file());
  for (let i = 0; i < 40; i++) agentBegin(store, call(`call ${i}`));
  const { calls } = agentState(store);
  assert.equal(calls.length, 30);
  assert.equal(calls[0].summary, "call 10");
  assert.equal(calls.at(-1).summary, "call 39");
});

test("a pause is kept in the library, so the stdio server's own process sees it too", () => {
  const f = file();
  const studio = openStore(f), stdio = openStore(f);
  assert.equal(agentState(stdio).paused, false);
  assert.equal(setAgentPaused(studio, true).paused, true);
  assert.equal(agentState(stdio).paused, true);
  setAgentPaused(studio, false);
  assert.equal(agentState(stdio).paused, false);
});

test("a call whose process stopped without ending it reads as failed, not as working forever", () => {
  const store = openStore(file());
  agentBegin(store, call());
  const [c] = agentState(store).calls;
  const long = new Date(Date.now() - 16 * 60_000).toISOString();
  store.db.prepare("update meta set value = ? where key = 'agent.calls'").run(JSON.stringify([{ ...c, startedAt: long }]));
  const [d] = agentState(store).calls;
  assert.equal(d.state, "failed");
  assert.match(d.note, /stopped without saying how it went/);
});

test("a model that has not named itself goes by the project it works in, never by its app, each in a colour of its own", () => {
  const store = openStore(file());
  const cafe = store.createProject({ name: "Corner Cafe" }).id, shop = store.createProject({ name: "Bike Shop" }).id;
  const at = (projectId) => ({ ...call(), where: { projectId } });
  // Before it works anywhere, it is a model; its first project names it, and its colour stays.
  agentBegin(store, { ...call(), tool: "list_projects", where: {}, session: "a" });
  agentEnd(store, agentBegin(store, { ...at(cafe), session: "a" }), { state: "done" });
  agentEnd(store, agentBegin(store, { ...at(shop), session: "b" }), { state: "done" });
  agentBegin(store, { ...at(cafe), client: "Cursor", session: "c" });
  const { calls, sessions } = agentState(store);
  assert.deepEqual(calls.map((c) => c.client), ["A model", "Corner Cafe work", "Bike Shop work", "Corner Cafe work 2"]);
  assert.ok(!calls.some((c) => /Claude Code|Cursor/.test(c.client)), "never its app's name");
  assert.deepEqual(calls.map((c) => c.color), [0, 0, 1, 2]);
  assert.deepEqual(calls.map((c) => c.session), ["a", "a", "b", "c"]);
  assert.equal(sessions.length, 3);
  // It keeps its name and colour as it goes on, in another project too.
  agentBegin(store, { ...at(shop), session: "a" });
  assert.equal(agentState(store).calls.at(-1).client, "Corner Cafe work");
  assert.equal(agentState(store).calls.at(-1).color, 0);
  // A call with no session is named as it says, as before.
  agentBegin(store, call());
  assert.equal(agentState(store).calls.at(-1).client, "Claude Code");
  assert.equal(agentState(store).calls.at(-1).session, undefined);
});

test("a session remembers the last place it worked or looked, past its last calls, for Follow to go to", () => {
  const store = openStore(file());
  const read = { client: "Claude Code", tool: "get_design", summary: "Reading Website", edits: false, where: { projectId: "pj", designId: "ds", frameIds: ["f4"] }, session: "a" };
  agentEnd(store, agentBegin(store, read), { state: "done" });
  // A call with no place (listing projects) does not take its last place away.
  agentEnd(store, agentBegin(store, { ...read, tool: "list_projects", summary: "Listing projects", where: {} }), { state: "done" });
  for (let i = 0; i < 40; i++) agentEnd(store, agentBegin(store, { ...call(`other ${i}`), session: "b" }), { state: "done" });
  const a = agentState(store).sessions.find((x) => x.id === "a");
  assert.equal(a.last.tool, "get_design");
  assert.deepEqual(a.last.where.frameIds, ["f4"]);
  assert.ok(!agentState(store).calls.some((c) => c.session === "a"), "its calls are gone, its place is not");
  // What a call made is added to its place when it ends; a call that failed leaves the place it had.
  const id = agentBegin(store, { ...read, tool: "set_design_frame", summary: "Designing", edits: true, where: { projectId: "pj", designId: "ds" } });
  agentEnd(store, id, { state: "done", where: { frameIds: ["f9"] } });
  assert.deepEqual(agentState(store).sessions.find((x) => x.id === "a").last.where.frameIds, ["f9"]);
  agentEnd(store, agentBegin(store, { ...read, where: { projectId: "pj2" } }), { state: "failed" });
  assert.equal(agentState(store).sessions.find((x) => x.id === "a").last.where.projectId, "pj2", "where it went to look still counts");
});
