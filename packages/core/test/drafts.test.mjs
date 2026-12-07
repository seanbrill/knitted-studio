// Draft sheets (December plan, phase 12): made for a proposal, out of the project's Designs until
// committed into a sheet (one change, undone whole) or made a sheet of their own; discarded to the
// Trash, brought back, and deleted for good after the Trash's days. A second call changes nothing.

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeDesign, commitDraft, createDesign, discardDraft, deleteDraftForGood, emptyOldDrafts, getDesign, listDesigns, listDrafts, openStore, restoreDesign, setTrashDays, undoDesign } from "../src/node.ts";

const store = openStore(join(mkdtempSync(join(tmpdir(), "knitted-drafts-")), "k.db"));
const p = store.createProject({ name: "Mothership" });
const html = (h) => ({ html: `<h1>${h}</h1>`, css: "h1{margin:0}" });
/** A draft of two tabs, each a section with frames, as a proposal's agent makes one. */
function draft(label = "Notification center") {
  const d = createDesign(store, p.id, { name: `Draft: ${label}`, start: "blank", draft: { label, owner: "Mothership: mothership/notifications" } }, "model");
  return changeDesign(store, d.id, [
    { op: "updateTab", tab: d.tabs[0].id, name: "Pages" },
    { op: "addSection", name: "Notifications", tab: d.tabs[0].id },
    { op: "setFrame", section: "Notifications", name: "Bell open", ...html("Bell"), width: 1440 },
    { op: "setFrame", section: "Notifications", name: "Cleared", ...html("Cleared"), width: 1440 },
    { op: "addLabel", style: "status", status: "In review", frame: "Bell open" },
    { op: "addTab", name: "Phone" },
    { op: "addSection", name: "On a phone", tab: "Phone" },
    { op: "setFrame", section: "On a phone", name: "Bell, mobile", ...html("Bell"), width: 390 },
  ], "model");
}

test("a draft is not in the project's Designs, but is with drafts, and every change works on it", () => {
  const site = createDesign(store, p.id, { name: "Mothership app", start: "blank" });
  const d = draft();
  assert.equal(d.draft.label, "Notification center");
  assert.equal(d.draft.owner, "Mothership: mothership/notifications");
  assert.deepEqual(listDesigns(store, p.id).map((x) => x.id), [site.id]);
  assert.ok(listDesigns(store, p.id, { drafts: true }).some((x) => x.id === d.id));
  assert.deepEqual(listDrafts(store, p.id).open.map((x) => x.id), [d.id]);
  assert.throws(() => createDesign(store, p.id, { name: "X", draft: { label: " ", owner: "M" } }), /says what it is for/);
});

test("committed into a sheet: each tab becomes a tab there, in one change that Undo takes back whole; a second call says so", () => {
  const site = createDesign(store, p.id, { name: "Website", start: "blank" });
  const before = getDesign(store, site.id);
  const d = draft("Pull requests");
  const r = commitDraft(store, d.id, { into: site.id }, "model");
  const after = getDesign(store, site.id);
  assert.deepEqual(after.tabs.map((t) => t.name), [...before.tabs.map((t) => t.name), "Pages, Pull requests", "Phone"], "a name the sheet has already is told apart");
  const copied = after.sections.filter((s) => !before.sections.some((b) => b.id === s.id));
  assert.deepEqual(copied.map((s) => s.name), ["Notifications", "On a phone"]);
  assert.equal(Object.keys(r.frames).length, 3, "each draft frame is mapped to its copy");
  assert.ok(Object.values(r.frames).every((f) => after.sections.some((s) => s.frames.some((x) => x.id === f))));
  assert.ok(after.labels.some((l) => l.status === "In review" && Object.values(r.frames).includes(l.on?.frame)), "its labels come with it");
  assert.match(r.said, /^Committed into "Website" \(ds_[^)]+\): the frames are f\d+ to f\d+\. Undo/);
  // The draft is gone from the drafts, and a retry changes nothing.
  assert.ok(!listDrafts(store, p.id).open.some((x) => x.id === d.id));
  const again = commitDraft(store, d.id, { into: site.id }, "model");
  assert.match(again.already, /^Already committed into "Website" \(ds_[^)]+\) at \d{4}-\d\d-\d\d \d\d:\d\d; the frames are /);
  assert.equal(getDesign(store, site.id).version, after.version);
  assert.throws(() => discardDraft(store, d.id), /committed draft is the person's work/);
  // Undo on the sheet takes the whole commit back.
  const undone = undoDesign(store, site.id);
  assert.deepEqual(undone.tabs.map((t) => t.name), before.tabs.map((t) => t.name));
  assert.deepEqual(undone.sections.map((s) => s.id), before.sections.map((s) => s.id));
});

test("only the sections named, into a tab named; or into new, a sheet of its own", () => {
  const site = createDesign(store, p.id, { name: "Site", start: "blank" });
  const d = draft("Board");
  const r = commitDraft(store, d.id, { into: site.id, sections: ["On a phone"], tab: site.tabs[0].name });
  const after = getDesign(store, site.id);
  assert.equal(after.tabs.length, 1);
  assert.deepEqual(after.sections.filter((s) => s.tab === site.tabs[0].id).map((s) => s.name), [...site.sections.map((s) => s.name), "On a phone"]);
  assert.equal(Object.keys(r.frames).length, 1);

  const own = draft("Agents");
  const n = commitDraft(store, own.id, { into: "new" });
  assert.equal(n.design.id, own.id);
  assert.ok(listDesigns(store, p.id).some((x) => x.id === own.id), "it is in Designs now");
  assert.match(commitDraft(store, own.id, { into: "new" }).already, /as a sheet of its own/);
  // A sheet never a draft is not committed or discarded this way.
  assert.throws(() => commitDraft(store, site.id, { into: "new" }), /is not a draft/);
  assert.throws(() => discardDraft(store, site.id), /is not a draft/);
});

test("discarded to the Trash: a second call says until when; brought back it is a draft again; old ones go for good", () => {
  const d = draft("Rejected idea");
  const r = discardDraft(store, d.id, "model");
  assert.match(r.said, /^Discarded: "Draft: Rejected idea" is in the Trash until \d{4}-\d\d-\d\d/);
  assert.ok(!listDrafts(store, p.id).open.some((x) => x.id === d.id));
  assert.deepEqual(listDrafts(store, p.id).discarded.map((x) => x.id), [d.id]);
  assert.match(discardDraft(store, d.id).already, /^Already discarded at .*; it is in the Trash until \d{4}-\d\d-\d\d\.$/);
  assert.throws(() => changeDesign(store, d.id, [{ op: "rename", name: "Y" }]), /deleted/);
  assert.throws(() => commitDraft(store, d.id, { into: "new" }), /Already discarded .* Bring it back first/);
  const back = restoreDesign(store, d.id);
  assert.equal(back.deletedAt, null);
  assert.equal(back.draft.discardedAt, undefined);
  assert.deepEqual(listDrafts(store, p.id).open.map((x) => x.id).includes(d.id), true);

  // Past the Trash's days, a discarded draft is deleted for good; Never keeps it.
  discardDraft(store, d.id);
  const later = Date.now() + 31 * 86_400_000;
  setTrashDays(store, 0);
  assert.deepEqual(emptyOldDrafts(store, later), []);
  setTrashDays(store, 30);
  assert.deepEqual(emptyOldDrafts(store, later), [d.id]);
  assert.throws(() => getDesign(store, d.id), /not here any more/);

  const e = draft("Gone now");
  assert.throws(() => deleteDraftForGood(store, e.id), /Only a discarded draft/);
  discardDraft(store, e.id);
  deleteDraftForGood(store, e.id);
  assert.throws(() => getDesign(store, e.id), /not here any more/);
});
