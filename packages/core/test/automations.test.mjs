// Automations (phase 8): what one is, checked; when it runs next, on its own clock, across a
// change of the clocks and after a run knitted was closed for; the words that say what it does;
// and the store: saved off, turned on by the person only, runs counted, the limits, the pause
// after failures, and a Brief brought up to date applied or waiting in Review.

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  attachKnits, briefsWaiting, createAutomation, decideBrief, deleteAutomation, dueAutomations, finishRun, getAutomation, getBrief, getKnit, insertKnit,
  listAutomations, listRuns, markForReview, monthSpend, openStore, postRuns, recoverRuns, reviewKnits, setAutomationEnabled, setProfile, startRun, undoReview, unitKey, updateAutomation, updateRun,
} from "../src/node.ts";
import { briefDiff, cleanAutomation, describeAutomation, describeSchedule, holdBackReasons, nextRun, topicsFor, zoned } from "../src/index.ts";

const setup = () => { const store = openStore(join(mkdtempSync(join(tmpdir(), "knitted-auto-")), "k.db")); return { store, p: store.createProject({ name: "Hearth & Loom", starter: "blank" }) }; };
const sched = (o) => ({ every: "day", days: [], date: 1, time: "09:00", tz: "Europe/London", from: "", ...o });

test("when it runs next: on its own clock, the same time of day across a change of the clocks", () => {
  // London's clocks go forward on 29 March 2026 and back on 25 October.
  assert.equal(nextRun(sched({}), new Date("2026-03-28T10:00:00Z")), "2026-03-29T08:00:00.000Z", "09:00 in summer time");
  assert.equal(nextRun(sched({}), new Date("2026-10-24T10:00:00Z")), "2026-10-25T09:00:00.000Z", "09:00 in winter time");
  // An hour the clocks skip runs an hour on; one they show twice, the first time.
  assert.equal(new Date(zoned(2026, 3, 29, 1, 30, "Europe/London")).toISOString(), "2026-03-29T01:30:00.000Z");
  assert.equal(new Date(zoned(2026, 10, 25, 1, 30, "Europe/London")).toISOString(), "2026-10-25T00:30:00.000Z");
  assert.equal(nextRun(sched({ every: "weekdays", tz: "America/New_York" }), new Date("2026-12-04T15:00:00Z")), "2026-12-07T14:00:00.000Z", "Friday after 09:00 is Monday");
  assert.equal(nextRun(sched({ every: "week", days: [1, 4] }), new Date("2026-12-08T12:00:00Z")), "2026-12-10T09:00:00.000Z");
  assert.equal(nextRun(sched({ every: "2weeks", days: [1], from: "2026-12-07" }), new Date("2026-12-07T10:00:00Z")), "2026-12-21T09:00:00.000Z", "the Monday after next");
  assert.equal(nextRun(sched({ every: "month", date: 31 }), new Date("2027-02-01T00:00:00Z")), "2027-02-28T09:00:00.000Z", "the last day of a short month");
  assert.equal(nextRun(sched({}), new Date("2026-12-07T09:00:00Z")), "2026-12-08T09:00:00.000Z", "not the minute it is");
  assert.equal(nextRun(sched({ tz: "Asia/Tokyo" }), new Date("2026-12-07T00:00:00Z")), "2026-12-08T00:00:00.000Z");
});

test("what one is, checked, and said in a sentence", () => {
  const a = cleanAutomation({ name: " Weekly posts ", schedule: { every: "week", days: [1, 4], tz: "Europe/London", time: "9:00" }, model: { use: "local" } });
  assert.deepEqual([a.name, a.schedule.time, a.plan.count, a.output.to, a.limits.pauseAfter], ["Weekly posts", "09:00", 3, "review", 2]);
  assert.equal(describeSchedule(a.schedule), "Every Monday and Thursday at 09:00");
  assert.equal(describeSchedule({ ...a.schedule, every: "month", date: 31 }), "On the 31st (or the last day) of each month at 09:00");
  assert.equal(describeAutomation(a, { localName: "Qwen3.5 4B" }), "Every Monday and Thursday at 09:00, makes 3 posts from your Brief with Qwen3.5 4B on this computer, and puts them in Review.");
  assert.equal(describeAutomation({ ...a, does: { brief: true, posts: false }, output: { ...a.output, brief: "apply" }, model: { use: "claude", model: "auto" } }), "Every Monday and Thursday at 09:00, reads your website again and brings the Brief up to date, telling you what changed, with Claude.");
  for (const [change, why] of [
    [{ name: "" }, /Give the automation a name/],
    [{ name: "x", does: { posts: false } }, /Choose what it does/],
    [{ name: "x", schedule: { every: "week", days: [] } }, /at least one day/],
    [{ name: "x", schedule: { tz: "Mars/Base" } }, /not a time zone this computer knows/],
    [{ name: "x", schedule: { every: "2weeks", days: [1], from: "" } }, /a day in a week it runs/],
    [{ name: "x", plan: { sizes: ["Poster"] } }, /Poster: the sizes are Story, Post, Square, Landscape/],
    [{ name: "x", plan: { about: { from: "topics", topics: [] } } }, /at least one topic/],
    [{ name: "x", output: { to: "post" }, plan: { extras: { text: false } } }, /need their text/],
    [{ name: "x", limits: { spendRun: -1 } }, /dollars, from 0/],
  ]) assert.throws(() => cleanAutomation(change), why);
});

test("what a run makes: topics in turn, what is new in the Brief, and why a knit waits in Review instead of going out", () => {
  assert.deepEqual([topicsFor(["a", "b", "c"], 0, 2), topicsFor(["a", "b", "c"], 1, 2), topicsFor([], 3, 2)], [["a", "b"], ["c", "a"], []]);
  assert.deepEqual(briefDiff("# Hearth\n- Ships to the UK.\n- Scarves\n", "# Hearth\n- Ships to the UK and Canada.\n- Scarves\n\n"), { added: ["- Ships to the UK and Canada."], removed: ["- Ships to the UK."] });
  assert.deepEqual(holdBackReasons({ caption: "Warm scarves", unbacked: [], accounts: [{ name: "Instagram", status: "ok" }] }), []);
  assert.deepEqual(holdBackReasons({ caption: " ", unbacked: ["Free delivery", "Since 1990"], accounts: [{ name: "Threads", status: "reconnect" }] }), ["It has no post text.", "The claims check can't back 2 things in it.", "Threads needs connecting again."]);
  assert.deepEqual(holdBackReasons({ caption: "x", unbacked: [], accounts: [], claimsFailed: "No key." }), ["Its claims could not be checked: No key."]);
});

test("kept: drafted off, turned on by the person from the next time, due, run, and a model changes only its own draft while it is off", () => {
  const { store, p } = setup();
  const now = new Date("2026-12-07T08:00:00Z");
  const a = createAutomation(store, p.id, { name: "Weekly posts", schedule: { every: "week", days: [1], tz: "Europe/London" } }, { by: "model", now });
  assert.deepEqual([a.enabled, a.by, a.nextRunAt], [false, "model", null]);
  const b = updateAutomation(store, a.id, { plan: { count: 2 } }, { by: "model" });
  assert.equal(b.plan.count, 2);
  const on = setAutomationEnabled(store, a.id, true, { now });
  assert.equal(on.nextRunAt, "2026-12-07T09:00:00.000Z", "Monday 09:00 in London");
  assert.throws(() => updateAutomation(store, a.id, { plan: { count: 5 } }, { by: "model" }), /Only the person changes/);
  assert.deepEqual(dueAutomations(store, now), []);
  assert.deepEqual(dueAutomations(store, new Date("2026-12-07T09:00:00Z")).map((x) => x.id), [a.id]);

  // Missed for a week while knitted was closed: one run, and the next from now.
  const late = new Date("2026-12-15T10:00:00Z");
  const r = startRun(store, a.id, { now: late, late: true });
  assert.deepEqual([r.state, r.late], ["running", true]);
  assert.equal(getAutomation(store, a.id).nextRunAt, "2026-12-21T09:00:00.000Z");
  assert.deepEqual(dueAutomations(store, late), []);
  // Run now leaves the schedule as it was.
  startRun(store, a.id, { now: late, manual: true });
  assert.equal(getAutomation(store, a.id).nextRunAt, "2026-12-21T09:00:00.000Z");
  assert.equal(recoverRuns(store), 2, "knitted closed on both");
  assert.deepEqual(listRuns(store, a.id).map((x) => x.state), ["interrupted", "interrupted"]);

  deleteAutomation(store, a.id);
  assert.deepEqual(listAutomations(store, p.id), []);
});

test("runs: what they made and cost, the month's spend, and two failures in a row turn it off", () => {
  const { store, p } = setup();
  const a = createAutomation(store, p.id, { name: "Daily", schedule: { every: "day", tz: "UTC" } });
  setAutomationEnabled(store, a.id, true, { now: new Date("2026-12-01T00:00:00Z") });
  const unit = unitKey("pt_x", "Hook", "Post", 1080, 1350, null);
  const k = insertKnit(store, { projectId: p.id, patternId: "pt_x", patternName: "Hook", jobId: null, batchId: null, label: "Hook · Post", file: "d/x.png", kind: "image", format: "png", width: 1080, height: 1350, bytes: 10, durationMs: null, hash: "h", report: {}, unit });

  const r1 = startRun(store, a.id, { now: new Date("2026-12-02T00:00:00Z") });
  attachKnits(store, r1.id, [k.id]);
  markForReview(store, [k.id], { automationId: a.id, runId: r1.id, note: "It has no post text." });
  assert.deepEqual([getKnit(store, k.id).automationId, getKnit(store, k.id).runId, getKnit(store, k.id).review, getKnit(store, k.id).reviewNote], [a.id, r1.id, "waiting", "It has no post text."]);
  // Kept by the person, the note goes; undone, it comes back.
  const kept = reviewKnits(store, [k.id], "keep");
  assert.equal(getKnit(store, k.id).reviewNote, null);
  undoReview(store, kept.was);
  assert.deepEqual([getKnit(store, k.id).review, getKnit(store, k.id).reviewNote], ["waiting", "It has no post text."]);
  finishRun(store, r1.id, { state: "done", summary: "1 post made, waiting in Review", knitIds: [k.id], cost: 0.42 });
  assert.equal(postRuns(store, a.id), 1);
  assert.equal(monthSpend(store, a.id, new Date("2026-12-20T00:00:00Z")), 0.42);
  assert.equal(monthSpend(store, a.id, new Date("2027-01-02T00:00:00Z")), 0, "a new month");

  const f1 = finishRun(store, startRun(store, a.id).id, { state: "failed", summary: "No key." });
  assert.deepEqual([f1.paused, getAutomation(store, a.id).enabled, getAutomation(store, a.id).failures], [false, true, 1]);
  const f2 = finishRun(store, startRun(store, a.id).id, { state: "failed", summary: "No key." });
  assert.deepEqual([f2.paused, getAutomation(store, a.id).enabled, getAutomation(store, a.id).nextRunAt], [true, false, null]);
  // On again, the count starts over.
  assert.equal(setAutomationEnabled(store, a.id, true).failures, 0);
});

test("a Brief brought up to date waits in Review until the person applies it, with Undo, or lets it go", () => {
  const { store, p } = setup();
  setProfile(store, p.id, "# Hearth & Loom\n- Ships to the UK.", { actor: "model" });
  const a = createAutomation(store, p.id, { name: "Keep the Brief", does: { brief: true, posts: false } });
  const r = startRun(store, a.id);
  updateRun(store, r.id, { brief: { before: "# Hearth & Loom\n- Ships to the UK.", after: "# Hearth & Loom\n- Ships to the UK and Canada.", state: "waiting", at: "2026-12-07T09:00:00.000Z" } });
  assert.deepEqual(briefsWaiting(store, p.id).map((x) => x.id), [r.id]);
  const { brief } = decideBrief(store, r.id, "apply");
  assert.equal(brief.profile, "# Hearth & Loom\n- Ships to the UK and Canada.");
  assert.deepEqual([brief.canUndo, brief.source.automation?.name], [true, "Keep the Brief"]);
  assert.deepEqual(briefsWaiting(store), []);
  assert.throws(() => decideBrief(store, r.id, "discard"), /not waiting any more/);
  assert.equal(getBrief(store, p.id).profile.includes("Canada"), true);
});
