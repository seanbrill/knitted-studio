// The Trash and Review for knits. Deleting moves to the Trash, and nothing goes for good but
// from the Trash, by the person or after the days they set. Review is where knits made for the
// person wait: each is trashed, kept, or posted at the next free time of the post plan, and
// every move can be undone.

import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  chooseKnit, countKnits, emptyOldTrash, emptyTrash, getKnit, getPost, getPostPlan, insertKnit, knitPath, listKnits, listReview, listTrash,
  markForReview, openStore, postPlanSlots, restoreKnits, reviewCounts, reviewKnits, saveAccount, setKnitPost, setPostPlan, setTrashDays,
  trashDays, trashKnitFiles, undoReview, unitKey, unseenKnits, createPost,
} from "../src/node.ts";
import { cleanPostPlan, nextFreeTimes, planSlots, DEFAULT_POST_PLAN } from "../src/index.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "knitted-review-"));
const setup = () => { const store = openStore(join(tmp(), "k.db")); return { store, p: store.createProject({ name: "Review", starter: "blank" }) }; };

/** A file of a knit: `look` is its version, `format` and `scale` which file of it. */
function file(store, projectId, { look, format = "png", scale = 1, name = "Hook", kind = "image", bytes = 1000 }) {
  const unit = unitKey(`pt_${name}`, name, "Post", 1080, 1350, null);
  const k = insertKnit(store, { projectId, patternId: `pt_${name}`, patternName: name, jobId: null, batchId: null, label: `${name} · Post`, file: `day/${name}-${look}-${format}-${scale}.${format}`, kind, format, width: 1080 * scale, height: 1350 * scale, bytes: bytes * scale, durationMs: kind === "video" ? 8000 : null, hash: `${name}-${look}-${format}-${scale}`, report: {}, unit, look, scale });
  mkdirSync(join(store.paths.outDir(projectId), "day"), { recursive: true });
  writeFileSync(knitPath(store, k), "x");
  return k;
}
const shown = (store, p) => listKnits(store, p.id).map((k) => k.id);

test("deleting moves to the Trash: the file stays, Knits shows the next version, and restore puts it back", () => {
  const { store, p } = setup();
  const v1 = file(store, p.id, { look: "one" });
  const v2 = file(store, p.id, { look: "two" });
  const v2jpg = file(store, p.id, { look: "two", format: "jpg" });
  assert.deepEqual(shown(store, p), [v2.id]);

  const a = trashKnitFiles(store, v2.id, "file");
  assert.deepEqual([a.trashed, a.bytes, a.ids], [1, 1000, [v2.id]]);
  assert.deepEqual(shown(store, p), [v2jpg.id], "the version's other format is shown");
  assert.ok(existsSync(knitPath(store, v2)), "the file is still on disk");

  trashKnitFiles(store, v2jpg.id, "version");
  assert.deepEqual(shown(store, p), [v1.id], "the version before it is shown");
  const trash = listTrash(store, p.id);
  assert.deepEqual(trash.items.map((i) => [i.what, i.ids, i.formats, i.versionNo]), [["version", [v2jpg.id], ["JPG"], 2], ["format", [v2.id], ["PNG"], 2]]);
  assert.equal(trash.bytes, 2000);
  assert.deepEqual(listKnits(store, p.id, { trash: true }).map((k) => k.id).sort(), [v2.id, v2jpg.id].sort());
  assert.equal(countKnits(store, p.id, { every: true }), 1, "a listing of every file leaves the Trash out");

  assert.equal(restoreKnits(store, trash.items[0].ids), 1);
  assert.deepEqual(shown(store, p), [v2jpg.id], "the version comes back as the current one");
  restoreKnits(store, [v2.id]);
  assert.deepEqual(shown(store, p), [v2.id], "and its first format is shown again");
  assert.equal(listTrash(store, p.id).items.length, 0);
});

test("a whole knit in the Trash leaves Knits; knitting it again brings it back", () => {
  const { store, p } = setup();
  const v1 = file(store, p.id, { look: "one" });
  file(store, p.id, { look: "two" });
  const other = file(store, p.id, { look: "a", name: "Pricing" });
  const unseen = unseenKnits(store, p.id);
  trashKnitFiles(store, v1.id, "all");
  assert.deepEqual(shown(store, p), [other.id]);
  assert.equal(unseenKnits(store, p.id), unseen - 1);
  const [item] = listTrash(store, p.id).items;
  assert.deepEqual([item.what, item.ids.length, item.label], ["knit", 2, "Hook · Post"]);
  chooseKnit(store, v1.id);
  assert.equal(getKnit(store, v1.id).trashedAt, null);
  assert.ok(shown(store, p).includes(v1.id), "the file knitted again is shown");
});

test("emptying the Trash deletes for good, but not a file another knit shares, nor a knit a scheduled post is of", async () => {
  const { store, p } = setup();
  const a = file(store, p.id, { look: "one" });
  const b = file(store, p.id, { look: "one", name: "Twin" });
  // Knitted again the same day with the same inputs: another row, the same file.
  const twin = insertKnit(store, { ...b, file: a.file, unit: a.unit, look: "one-again" });
  const c = file(store, p.id, { look: "c", name: "Held" });
  const x = saveAccount(store, { platform: "x", externalId: "1", name: "Knit", handle: "knit", avatar: null, scopes: [], expiresAt: null });
  createPost(store, { projectId: p.id, accountId: x.id, knitIds: [c.id], caption: "Soon.", at: new Date(Date.now() + 86_400_000).toISOString() });
  trashKnitFiles(store, a.id, "file");
  trashKnitFiles(store, c.id, "all");
  const r = await emptyTrash(store, { projectId: p.id });
  assert.deepEqual([r.deleted, r.kept], [1, 1]);
  assert.throws(() => getKnit(store, a.id), /not here any more/);
  assert.ok(existsSync(knitPath(store, twin)), "the shared file stays for the row that names it");
  assert.ok(existsSync(knitPath(store, c)), "the held knit's file stays");
  assert.equal(getKnit(store, c.id).trashedAt != null, true);
});

test("the Trash empties itself after the days set in Settings, or never", async () => {
  const { store, p } = setup();
  const old = file(store, p.id, { look: "old" });
  const young = file(store, p.id, { look: "young", name: "Young" });
  trashKnitFiles(store, old.id, "all");
  trashKnitFiles(store, young.id, "all");
  store.db.prepare("update knits set trashed_at = ? where id = ?").run(new Date(Date.now() - 40 * 86_400_000).toISOString(), old.id);
  assert.equal(trashDays(store), 30);
  setTrashDays(store, 0);
  assert.equal((await emptyOldTrash(store)).deleted, 0, "Never keeps everything");
  setTrashDays(store, 30);
  assert.equal((await emptyOldTrash(store)).deleted, 1);
  assert.ok(!existsSync(knitPath(store, old)));
  assert.ok(existsSync(knitPath(store, young)));
  assert.throws(() => setTrashDays(store, 5), /7, 30 or 90 days, or 0/);
});

test("Review: knits wait, are kept or trashed, and each move is undone", () => {
  const { store, p } = setup();
  const a = file(store, p.id, { look: "a", name: "A" });
  const a2 = file(store, p.id, { look: "a", name: "A", format: "jpg" });
  const b = file(store, p.id, { look: "b", name: "B" });
  const c = file(store, p.id, { look: "c", name: "C" });
  markForReview(store, [a.id, b.id, c.id], { automationId: "au_1", runId: "run_1" });
  assert.deepEqual(listReview(store, p.id).map((k) => k.id), [a.id, b.id, c.id], "the first made first");
  assert.deepEqual(reviewCounts(store), { [p.id]: 3 });
  assert.deepEqual([getKnit(store, a2.id).review, getKnit(store, a2.id).automationId], ["waiting", "au_1"], "a review is of the whole knit");

  const kept = reviewKnits(store, [a.id], "keep");
  assert.deepEqual([getKnit(store, a.id).review, getKnit(store, a.id).approvedTo], ["approved", "keep"]);
  const trashed = reviewKnits(store, [b.id], "trash");
  assert.ok(getKnit(store, b.id).trashedAt);
  assert.deepEqual(listReview(store, p.id).map((k) => k.id), [c.id]);
  assert.deepEqual(listKnits(store, p.id, { review: "approved" }).map((k) => k.id), [a.id]);

  undoReview(store, trashed.was);
  assert.deepEqual([getKnit(store, b.id).trashedAt, getKnit(store, b.id).review], [null, "waiting"]);
  undoReview(store, kept.was);
  assert.deepEqual([getKnit(store, a.id).review, getKnit(store, a.id).approvedTo, getKnit(store, a2.id).review], ["waiting", null, "waiting"]);
  assert.deepEqual(reviewCounts(store), { [p.id]: 3 });
  assert.throws(() => reviewKnits(store, [a.id], "delete"), /"trash", "keep", "post" or "waiting"/);
});

test("approved to post: scheduled at the plan's next free times, to the accounts that can take it; undo cancels the post", () => {
  const { store, p } = setup();
  const x = saveAccount(store, { platform: "x", externalId: "1", name: "Knit", handle: "knit", avatar: null, scopes: [], expiresAt: null });
  const yt = saveAccount(store, { platform: "youtube", externalId: "2", name: "Knit", handle: "knit", avatar: null, scopes: [], expiresAt: null });
  const a = file(store, p.id, { look: "a", name: "A" });
  const b = file(store, p.id, { look: "b", name: "B" });
  markForReview(store, [a.id, b.id]);

  assert.equal(reviewKnits(store, [a.id], "post").refused[0].why, "Pick where approved posts go first: the post plan has no accounts.");
  assert.throws(() => setPostPlan(store, p.id, { approve: "post" }), /no accounts/);
  const plan = setPostPlan(store, p.id, { accounts: [x.id, yt.id], times: ["17:00", "9:00"], approve: "post" });
  assert.deepEqual([plan.times, getPostPlan(store, p.id).approve], [["09:00", "17:00"], "post"]);

  assert.match(reviewKnits(store, [a.id], "post").refused[0].why, /has no post text yet, so it waits in Review/);
  assert.equal(getKnit(store, a.id).review, "waiting");
  setKnitPost(store, a.id, { caption: "Ship a site from your terminal.", hashtags: ["ship"] });
  setKnitPost(store, b.id, { caption: "Log in once." });

  const now = new Date();
  const [first, second] = nextFreeTimes(plan, [], now, 2);
  const r = reviewKnits(store, [a.id, b.id], "post", { now });
  assert.equal(r.refused.length, 0);
  assert.deepEqual(r.posts.map((x2) => [x2.accountId, x2.scheduledAt, x2.status, x2.caption]), [[x.id, first, "scheduled", "Ship a site from your terminal.\n\n#ship"], [x.id, second, "scheduled", "Log in once."]]);
  assert.equal(r.notes.length, 2, "a picture is not sent to YouTube");
  assert.match(r.notes[0], /A · Post: not to YouTube\./);
  assert.deepEqual([getKnit(store, a.id).review, getKnit(store, a.id).approvedTo], ["approved", "post"]);
  // The plan's times now show the first two taken.
  const slots = postPlanSlots(store, p.id, { now, free: 1 });
  assert.deepEqual(slots.filter((s) => s.at === first || s.at === second).map((s) => [s.free, s.takenBy]), [[false, "A · Post"], [false, "B · Post"]]);
  assert.ok(slots.at(-1).free && slots.at(-1).at > second, "the next free time is after them");

  undoReview(store, [r.was[1]]);
  assert.equal(getPost(store, r.posts[1].id).status, "cancelled");
  assert.equal(getKnit(store, b.id).review, "waiting");
});

test("the post plan's next free times: times of day, one a day per account, weekdays, taken times, spaced", () => {
  // Thursday 10 December 2026, 10:00 where knitted runs.
  const thu = new Date(2026, 11, 10, 10, 0);
  const local = (d, h) => new Date(2026, 11, d, h, 0).toISOString();
  const plan = cleanPostPlan({ accounts: ["a", "b"], times: ["09:00", "17:00"] });
  assert.deepEqual(nextFreeTimes(plan, [], thu, 3), [local(10, 17), local(11, 9), local(12, 9)], "one a day: Friday's 17:00 is taken by Friday's 9:00");
  assert.deepEqual(nextFreeTimes({ ...plan, perDay: 2 }, [], thu, 3), [local(10, 17), local(11, 9), local(11, 17)]);
  assert.deepEqual(nextFreeTimes({ ...plan, perDay: 2, weekdays: true }, [], new Date(2026, 11, 11, 18, 0), 1), [local(14, 9)], "Friday evening: Monday morning");
  const taken = [{ accountId: "b", at: local(10, 17), label: "Launch week 2" }, { accountId: "zz", at: local(11, 9) }];
  const slots = planSlots(plan, taken, thu, 2);
  assert.deepEqual(slots.map((s) => [s.at, s.free, s.takenBy]), [[local(10, 17), false, "Launch week 2"], [local(11, 9), true, undefined], [local(12, 9), true, undefined]], "another account's post takes no time of these");
  const spaced = cleanPostPlan({ accounts: ["a"], when: "spaced", everyDays: 2, from: "9:30" });
  const fri = { accountId: "a", at: new Date(2026, 11, 11, 9, 30).toISOString() };
  assert.deepEqual(nextFreeTimes(spaced, [fri], thu, 2), [new Date(2026, 11, 13, 9, 30).toISOString(), new Date(2026, 11, 15, 9, 30).toISOString()], "two days from Friday's, then two days on");
  assert.deepEqual(nextFreeTimes(DEFAULT_POST_PLAN, [], thu, 1), [], "no accounts, no times");
  assert.throws(() => cleanPostPlan({ times: ["25:00"] }), /not a time of day/);
  assert.throws(() => cleanPostPlan({ times: [] }), /between one and eight/);
});
