// Tabs and labels on a design sheet: a sheet is a workbook of tabs, each a board of its own, and
// labels (Title, Note, Callout, Status) are placed on a tab or attached to a frame or a section,
// drawn in label styles designed once on the sheet.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { applyDesignOps, asksForReview, calloutLine, designStartOps, designStartSheet, labelLook, labelSize, layoutDesign, layoutLabels, nextStatus, reviewStops, sheetOf, withLabels, BUILTIN_LABEL_STYLES, DesignProblem, RAIL } from "../src/index.ts";
import { changeDesign, createDesign, getDesign, getDesignMeta, openStore, undoDesign } from "../src/node.ts";

const NOW = "2026-12-06T12:00:00.000Z";
const home = { id: "f1", name: "Home", width: 1440, html: "<h1>Home</h1>", css: "", updatedAt: NOW };
const sheet = (extra = {}) => sheetOf({ name: "Site", sections: [{ id: "s1", name: "Pages", frames: [structuredClone(home)] }], ...extra });

test("a sheet kept before tabs reads as one tab, Sheet 1, with the four label styles", () => {
  const d = sheet();
  assert.deepEqual(d.tabs, [{ id: "t1", name: "Sheet 1" }]);
  assert.equal(d.sections[0].tab, "t1");
  assert.deepEqual(d.labels, []);
  assert.deepEqual(d.labelStyles.map((s) => s.id), ["title", "note", "callout", "status"]);
  // A section on a tab that is not there goes to the first.
  assert.equal(sheetOf({ name: "S", tabs: [{ id: "t2", name: "A" }], sections: [{ id: "s1", name: "P", tab: "t9", frames: [] }] }).sections[0].tab, "t2");
});

test("a sheet from the brand starts with a Foundations tab and a Pages tab, its pages marked Draft", () => {
  const o = { brand: "Northwind", hasLogo: false, now: NOW };
  const s = designStartSheet("brand", o);
  assert.deepEqual(s.tabs.map((t) => t.name), ["Foundations", "Pages"]);
  assert.deepEqual(s.sections.map((x) => [x.name, x.tab]), [["Foundations", "t1"], ["Components", "t1"], ["Pages", "t2"]]);
  const made = applyDesignOps({ name: "S", ...s }, designStartOps("brand", o), "human", NOW);
  assert.deepEqual(made.labels.filter((l) => l.style === "status").map((l) => [l.tab, made.sections.flatMap((x) => x.frames).find((f) => f.id === l.on.frame).name, l.status]), [["t2", "Home", "Draft"], ["t2", "Home, mobile", "Draft"]]);
  assert.equal(s.labels.find((l) => l.style === "title").text, "Northwind website");
  assert.deepEqual(designStartSheet("blank", { brand: "B", hasLogo: false, now: NOW }).tabs, [{ id: "t1", name: "Pages" }]);
});

test("tabs are added, renamed, coloured, moved, copied and deleted; the last one stays", () => {
  const r = applyDesignOps(sheet(), [
    { op: "addTab", name: "Checkout", color: "green" },
    { op: "addTab", name: "Marketing", at: 0 },
    { op: "updateTab", tab: "checkout", name: "Cart and pay", color: null },
    { op: "moveTab", tab: "t3", to: 2 },
    { op: "addSection", name: "Cart", tab: "Cart and pay" },
  ], "human", NOW);
  assert.deepEqual(r.tabs.map((t) => t.name), ["Sheet 1", "Cart and pay", "Marketing"]);
  assert.equal(r.tabs[1].color, undefined);
  assert.deepEqual(r.made.tabs, ["t2", "t3"]);
  assert.equal(r.sections.find((s) => s.name === "Cart").tab, "t2");
  assert.throws(() => applyDesignOps(r, [{ op: "updateTab", tab: "t2", color: "pink" }], "human"), /colour is one of/);
  assert.throws(() => applyDesignOps(r, [{ op: "removeTab", tab: "Nowhere" }], "human"), /no tab "Nowhere".*Sheet 1 \(t1\)/);
  // Deleting a tab takes its sections and labels with it.
  const labelled = applyDesignOps(r, [{ op: "addLabel", text: "Shop", style: "title", section: "Cart" }], "human", NOW);
  const gone = applyDesignOps(labelled, [{ op: "removeTab", tab: "t2" }], "human", NOW);
  assert.deepEqual(gone.tabs.map((t) => t.id), ["t1", "t3"]);
  assert.equal(gone.sections.some((s) => s.name === "Cart"), false);
  assert.deepEqual(gone.labels, []);
  const one = sheet();
  assert.throws(() => applyDesignOps(one, [{ op: "removeTab", tab: "t1" }], "human"), (e) => e instanceof DesignProblem && /only tab/.test(e.message));
});

test("a tab copied has new ids throughout, its labels on the copies", () => {
  const base = applyDesignOps(sheet(), [
    { op: "addLabel", style: "status", frame: "Home", status: "In review" },
    { op: "addLabel", text: "Hero photo to come", frame: "f1" },
    { op: "addLabel", text: "The site", style: "title", x: 0, y: -600 },
  ], "human", NOW);
  const r = applyDesignOps(base, [{ op: "duplicateTab", tab: "Sheet 1" }], "model", NOW);
  assert.deepEqual(r.tabs.map((t) => t.name), ["Sheet 1", "Sheet 1 copy"]);
  const copy = r.sections.find((s) => s.tab === "t2");
  assert.notEqual(copy.id, "s1");
  assert.notEqual(copy.frames[0].id, "f1");
  const on = r.labels.filter((l) => l.tab === "t2");
  assert.equal(on.length, 3);
  assert.deepEqual(on.filter((l) => l.on).map((l) => l.on.frame), [copy.frames[0].id, copy.frames[0].id]);
  assert.ok(on.every((l) => !base.labels.some((b) => b.id === l.id)), "every label is new");
  assert.deepEqual(r.made.copies, [{ section: "s1", to: copy.id, frames: { f1: copy.frames[0].id } }]);
});

test("a section moved to another tab stands in its column there, and its labels go with it", () => {
  const base = applyDesignOps(sheet(), [{ op: "addTab", name: "Later" }, { op: "placeSection", section: "s1", x: 400, y: 400 }, { op: "addLabel", text: "Check prices", style: "callout", frame: "f1" }], "human", NOW);
  const r = applyDesignOps(base, [{ op: "moveSection", section: "Pages", tab: "Later" }], "human", NOW);
  assert.equal(r.sections[0].tab, "t2");
  assert.equal(r.sections[0].x, undefined);
  assert.equal(r.labels[0].tab, "t2");
  // And a frame moved to a section on another tab takes its labels too.
  const two = applyDesignOps(base, [{ op: "addSection", name: "Elsewhere", tab: "t2" }, { op: "moveFrame", frameId: "f1", section: "Elsewhere" }], "human", NOW);
  assert.equal(two.labels[0].tab, "t2");
  assert.throws(() => applyDesignOps(base, [{ op: "moveSection", section: "s1" }], "human"), /Say where the section goes/);
});

test("labels: placed on a tab or attached, one status a frame, and they go with what they are on", () => {
  const r = applyDesignOps(sheet(), [
    { op: "addLabel", text: "Launch pages", style: "Title" },
    { op: "addLabel", text: "Prices from the Brief", style: "callout", on: { frame: "Home" } },
    { op: "addLabel", style: "status", frame: "f1" },
  ], "model", NOW);
  assert.deepEqual(r.made.labels, ["l1", "l2", "l3"]);
  const [title, callout, status] = r.labels;
  assert.equal(title.on, undefined);
  assert.ok(title.y < 0, "above what is on the tab");
  assert.deepEqual([callout.on, callout.x, callout.y], [{ frame: "f1" }, 1440 + 120, 0]);
  assert.deepEqual([status.status, status.text, status.by], ["Draft", "", "model"]);
  // Another status on the same frame is the same label, moved on.
  const again = applyDesignOps(r, [{ op: "addLabel", status: "approved", frame: "Home" }], "model", NOW);
  assert.equal(again.labels.length, 3);
  assert.equal(again.labels[2].status, "Approved");
  assert.deepEqual(again.made.labels, ["l3"]);
  assert.throws(() => applyDesignOps(r, [{ op: "setLabel", label: "l3", status: "Done" }], "human"), /"Done" is not one of Status's statuses: Draft, In review, Approved/);
  assert.throws(() => applyDesignOps(r, [{ op: "setLabel", label: "l1", status: "Draft" }], "human"), /a title, not a status/);
  assert.throws(() => applyDesignOps(r, [{ op: "addLabel", text: "x", frame: "f9" }], "human"), /no frame "f9"/);
  assert.throws(() => applyDesignOps(r, [{ op: "removeLabel", label: "l9" }], "human"), /no label "l9".*l1 "Launch pages"/);
  // A label is found by its words too, where only one says them.
  assert.equal(applyDesignOps(r, [{ op: "removeLabel", label: "launch pages" }], "human").labels.length, 2);
  // Gone with its frame, back with Undo (the sheet before).
  const gone = applyDesignOps(r, [{ op: "removeFrame", frameId: "f1" }], "human", NOW);
  assert.deepEqual(gone.labels.map((l) => l.id), ["l1"]);
});

test("review, one at a time: the chips that ask for it, in the order a reader meets them, tab by tab", () => {
  assert.deepEqual(["In review", "Waiting on you", "Needs feedback", "Draft", "Approved", "Being built", undefined].map(asksForReview), [true, true, true, false, false, false, false]);
  const d = sheetOf({ name: "Site", tabs: [{ id: "t1", name: "Plan" }, { id: "t2", name: "Pages" }],
    sections: [
      { id: "s2", name: "Shop", tab: "t2", frames: [{ ...home, id: "f3", name: "Cart" }] },
      { id: "s1", name: "Home", tab: "t1", frames: [structuredClone(home), { ...home, id: "f2", name: "About" }] },
    ] });
  const r = applyDesignOps(d, [
    { op: "addLabel", style: "status", status: "In review", frame: "f3" },
    { op: "addLabel", style: "status", status: "In review", frame: "f2" },
    { op: "addLabel", style: "status", status: "Approved", frame: "f1" },
    { op: "addLabel", style: "status", status: "In review", section: "s1" },
    { op: "addLabel", text: "A note on Home", frame: "f1" },
    { op: "addLabelStyle", name: "Plan", kind: "status", statuses: [{ name: "Waiting on you", color: "orange" }, { name: "Approved", color: "green" }] },
    { op: "addLabel", style: "Plan", frame: "f1" },
  ], "human", NOW);
  const stops = reviewStops(r);
  // Plan's tab first, its section's own chip before its frames'; Home's Approved chip and the note are not stops.
  assert.deepEqual(stops.map((s) => [s.name, s.in ?? null, s.tab, s.status]), [["Home", null, "t1", "In review"], ["Home", "Home", "t1", "Waiting on you"], ["About", "Home", "t1", "In review"], ["Cart", "Shop", "t2", "In review"]]);
  const plan = r.labelStyles.find((s) => s.name === "Plan");
  assert.deepEqual([nextStatus(plan, "Waiting on you"), nextStatus(plan, "Approved"), nextStatus(BUILTIN_LABEL_STYLES[3], "In review"), nextStatus(BUILTIN_LABEL_STYLES[0], undefined)], ["Approved", "Waiting on you", "Approved", null]);
  // Approved, a stop is no longer one.
  const after = applyDesignOps(r, [{ op: "setLabel", label: stops[2].label, status: "Approved" }], "human", NOW);
  assert.deepEqual(reviewStops(after).map((s) => s.name), ["Home", "Home", "Cart"]);
});

test("a label let go stays where it was drawn; attached again, it goes beside its new frame", () => {
  const base = applyDesignOps(sheet(), [{ op: "setFrame", section: "s1", name: "About", width: 390, html: "<h1>About</h1>" }, { op: "addLabel", text: "Note", frame: "f1", x: 100, y: 50 }], "human", NOW);
  const lay = layoutDesign(base.sections);
  const f1 = lay.sections[0].frames[0];
  const free = applyDesignOps(base, [{ op: "setLabel", label: "l1", on: null }], "human", NOW).labels[0];
  assert.deepEqual([free.on, free.x, free.y], [undefined, f1.x + 100, f1.y + 50]);
  const moved = applyDesignOps(base, [{ op: "setLabel", label: "l1", frame: "About" }], "human", NOW).labels[0];
  assert.deepEqual([moved.on, moved.x, moved.y], [{ frame: "f2" }, 390 + 120, 0]);
  const t2 = applyDesignOps(base, [{ op: "addTab", name: "Two" }], "human", NOW);
  assert.throws(() => applyDesignOps(t2, [{ op: "setLabel", label: "l1", tab: "Two" }], "human"), /attached/);
});

test("callouts added to one frame go one under another, not on top of each other", () => {
  const long = "Right approves, and the switch at the top says what that does: Post it schedules the knit, Keep it marks it approved where it is.";
  const r = applyDesignOps(sheet(), [
    { op: "addLabel", text: long, style: "callout", frame: "f1" },
    { op: "addLabel", text: "Two", style: "callout", frame: "f1" },
    { op: "addLabel", style: "status", frame: "f1" },
    { op: "addLabel", text: "Three", style: "note", frame: "f1" },
  ], "model", NOW);
  const [a, b, , c] = r.labels;
  assert.deepEqual([a.x, a.y], [1440 + 120, 0]);
  assert.equal(b.x, a.x);
  assert.ok(b.y >= labelSize(a, BUILTIN_LABEL_STYLES[2]).h + 40, `the second under the first (${b.y})`);
  assert.ok(c.y > b.y, "the third under the second; the status chip takes no room there");
  // One the person moved away is not in the way; one moved under the others pushes the next lower.
  const moved = applyDesignOps(r, [{ op: "setLabel", label: a.id, x: -500, y: 0 }, { op: "addLabel", text: "Four", style: "callout", frame: "f1" }], "human", NOW);
  assert.ok(moved.labels.at(-1).y > c.y);
});

test("label styles: made, changed with every label in them, and deleted back to the built-in", () => {
  const r = applyDesignOps(sheet(), [
    { op: "addLabelStyle", name: "Needs copy", kind: "note", fill: "orange", shape: "pill", icon: "pen" },
    { op: "addLabel", text: "Words to come", style: "Needs copy", frame: "f1" },
    { op: "addLabel", style: "status", frame: "f1", status: "In review" },
  ], "human", NOW);
  assert.deepEqual(r.made.labelStyles, ["ls1"]);
  assert.throws(() => applyDesignOps(r, [{ op: "addLabelStyle", name: "needs copy", kind: "note" }], "human"), /called needs copy already/);
  assert.throws(() => applyDesignOps(r, [{ op: "addLabelStyle", name: "X", kind: "sticker" }], "human"), /kind is one of title, note, callout, status/);
  // A status renamed takes its labels with it; one taken away sends them to the first.
  const renamed = applyDesignOps(r, [{ op: "setLabelStyle", labelStyle: "Status", statuses: [{ name: "Draft", color: "grey" }, { name: "Checking", color: "blue", was: "In review" }, { name: "Approved", color: "green" }] }], "human", NOW);
  assert.equal(renamed.labels[1].status, "Checking");
  const cut = applyDesignOps(renamed, [{ op: "setLabelStyle", labelStyle: "status", statuses: [{ name: "Draft", color: "grey" }] }], "human", NOW);
  assert.equal(cut.labels[1].status, "Draft");
  assert.throws(() => applyDesignOps(r, [{ op: "setLabelStyle", labelStyle: "note", statuses: [] }], "human"), /only a status style has statuses/);
  const gone = applyDesignOps(r, [{ op: "removeLabelStyle", labelStyle: "Needs copy" }], "human", NOW);
  assert.equal(gone.labels[0].style, "note");
  assert.equal(gone.labelStyles.length, 4);
  assert.throws(() => applyDesignOps(r, [{ op: "removeLabelStyle", labelStyle: "Callout" }], "human"), /four styles every sheet has/);
});

test("a label is drawn from its style: change the style, and how each of its labels looks changes", () => {
  const status = BUILTIN_LABEL_STYLES.find((s) => s.id === "status");
  assert.equal(labelLook(status, "Approved").fill, "#0f7a4a");
  assert.equal(labelLook(status, "Draft").fill, "#e3ddd4");
  assert.equal(labelLook(status, "Draft").radius, 999);
  const r = applyDesignOps(sheet(), [{ op: "setLabelStyle", labelStyle: "note", fill: "blue", size: "xl", shape: "card" }], "human", NOW);
  const note = r.labelStyles.find((s) => s.id === "note");
  const before = labelLook(BUILTIN_LABEL_STYLES.find((s) => s.id === "note"));
  const after = labelLook(note);
  assert.notEqual(after.fill, before.fill);
  assert.equal(after.ink, "#ffffff");
  assert.ok(after.font > before.font);
  assert.equal(after.shape, "card");
});

test("labels are laid out with the board: an attached one moves with its frame, a status is a chip, and the board's box takes them in", () => {
  const base = applyDesignOps(sheet(), [{ op: "addLabel", text: "Look here", style: "callout", frame: "f1" }, { op: "addLabel", style: "status", frame: "f1" }, { op: "addLabel", text: "Far away", style: "note", x: -5000, y: -5000 }], "human", NOW);
  const lay = layoutDesign(base.sections);
  const laid = layoutLabels(base.labels, base.labelStyles, lay);
  const f1 = lay.sections[0].frames[0], s1 = lay.sections[0];
  assert.deepEqual([laid[0].x, laid[0].y], [s1.x + s1.w + RAIL.gap, f1.y], "a callout on a frame stands in its section's margin, level with it");
  assert.deepEqual(laid[0].to, { x: f1.x, y: f1.y, w: f1.w, h: f1.h }, "a callout points at its frame");
  assert.deepEqual(laid[1].chip, { frame: "f1" });
  const moved = layoutLabels(base.labels, base.labelStyles, layoutDesign(applyDesignOps(base, [{ op: "placeSection", section: "s1", x: 4000, y: 4000 }], "human").sections));
  assert.equal(moved[0].x - laid[0].x, 4000 - lay.sections[0].x);
  const box = withLabels(lay, laid);
  assert.equal(box.x, -5000);
  assert.ok(box.x + box.w >= laid[0].x + laid[0].w);
});

test("callouts stand in their section's margins: never over a frame, a section or each other, and the sections make room", () => {
  const fr = (id, width) => ({ id, name: id, width, height: 900, html: "<p>x</p>", css: "", updatedAt: NOW });
  const d = sheetOf({ name: "Site", sections: [
    { id: "s1", name: "Phase 5", x: 0, y: 0, frames: [fr("f1", 400), fr("f2", 400), fr("f3", 400)] },
    { id: "s2", name: "Beside", x: 1680, y: 0, frames: [fr("f4", 400)] },
    { id: "s3", name: "Under", x: 0, y: 1300, frames: [fr("f5", 400)] },
  ] });
  const words = "A callout that says what to look at in the frame, over a few lines of words.";
  const ops = [
    ...["f1", "f1", "f2", "f2", "f3", "f3", "f3", "f3"].map((frame, i) => ({ op: "addLabel", style: "callout", frame, text: `${i + 1}. ${words}` })),
    { op: "addLabel", style: "callout", section: "s1", text: "The section" },
    { op: "addLabel", style: "callout", frame: "f4", text: "Next door", point: { x: 200, y: 450 } },
    { op: "addLabel", style: "note", text: "Loose", x: -3000, y: 0 },
  ];
  const r = applyDesignOps(d, ops, "human", NOW);
  const callouts = { labels: r.labels, styles: r.labelStyles };
  const lay = layoutDesign(r.sections, undefined, { callouts });
  const laid = layoutLabels(r.labels, r.labelStyles, lay);
  const sec = Object.fromEntries(lay.sections.map((x) => [x.id, x]));
  const frames = lay.sections.flatMap((x) => x.frames);
  const over = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const outs = laid.filter((L) => L.side);
  assert.equal(outs.length, 10, "every attached callout is in a margin");
  for (const L of outs) {
    for (const s of lay.sections) assert.ok(!over(L, s), `${L.id} is not over the section ${s.id}`);
    for (const f of frames) assert.ok(!over(L, f), `${L.id} is not over the frame ${f.id}`);
    for (const M of outs) if (M !== L) assert.ok(!over(L, M), `${L.id} is not over ${M.id}`);
  }
  const of = (frame) => outs.filter((L) => r.labels.find((l) => l.id === L.id).on.frame === frame);
  assert.ok(of("f1").every((L) => L.side === "left" && L.x + L.w <= sec.s1.x - RAIL.gap + 1), "the first frame's go on the left");
  assert.ok(of("f3").every((L) => L.side === "right" && L.x >= sec.s1.x + sec.s1.w + RAIL.gap - 1), "the last frame's on the right");
  const right = outs.filter((L) => L.side === "right" && L.x < sec.s2.x).sort((a, b) => a.y - b.y);
  assert.ok(right.length >= 5 && right.every((L, i) => i === 0 || L.y >= right[i - 1].y + right[i - 1].h + RAIL.between), "a margin's callouts stack down it");
  // The section beside moved along for the margins between them, and the one under went under them.
  assert.ok(sec.s2.x - sec.s2.rails.left >= sec.s1.x + sec.s1.w + sec.s1.rails.right, "the section beside makes room");
  assert.ok(sec.s1.rails.h > sec.s1.h, "the margin here is taller than its section");
  assert.ok(sec.s3.y >= sec.s1.y + sec.s1.rails.h, "the section under stands under the callouts");
  assert.ok(lay.x <= Math.min(...outs.map((L) => L.x)) && lay.x + lay.w >= Math.max(...outs.map((L) => L.x + L.w)), "the board takes the margins in");
  // Lines: across the margin to the frame's side, or to the spot, with a dot.
  const f3 = frames.find((f) => f.id === "f3"), a = of("f3")[0];
  const line = calloutLine(a);
  assert.equal(line.from.x, a.x);
  assert.equal(line.to.x, f3.x + f3.w);
  assert.ok(line.to.y >= f3.y && line.to.y <= f3.y + f3.h && !line.dot);
  const f4 = frames.find((f) => f.id === "f4"), p = outs.find((L) => L.point);
  assert.deepEqual(p.point, { x: f4.x + 200, y: f4.y + 450 });
  assert.deepEqual(calloutLine(p).to, p.point);
  assert.equal(calloutLine(p).dot, true);
  assert.ok(Math.abs(p.y + Math.min(p.h / 2, 36) - p.point.y) <= 1, "a callout pointing at a spot stands level with it");
  // Loose labels are where they were put.
  assert.deepEqual([laid.at(-1).x, laid.at(-1).y], [-3000, 0]);
  // Without the margins asked for, the sections stand where they were put.
  assert.equal(layoutDesign(r.sections).sections.find((x) => x.id === "s2").x, 1680);
});

test("a callout points at a spot in its frame: only a callout on a frame, and a new frame drops it", () => {
  const r = applyDesignOps(sheet(), [{ op: "addLabel", style: "callout", frame: "f1", text: "Here", point: { x: 10, y: 20 } }], "human", NOW);
  assert.deepEqual(r.labels[0].point, { x: 10, y: 20 });
  assert.throws(() => applyDesignOps(sheet(), [{ op: "addLabel", style: "note", frame: "f1", point: { x: 1, y: 1 } }], "human", NOW), /Only a Callout on a frame points at a spot/);
  assert.throws(() => applyDesignOps(sheet(), [{ op: "addLabel", style: "callout", section: "s1", point: { x: 1, y: 1 } }], "human", NOW), /Only a Callout on a frame/);
  assert.throws(() => applyDesignOps(r, [{ op: "setLabel", label: "l1", point: { x: -1, y: 2 } }], "human", NOW), /0 or more each/);
  assert.deepEqual(applyDesignOps(r, [{ op: "setLabel", label: "l1", point: { x: 5, y: 6 } }], "human", NOW).labels[0].point, { x: 5, y: 6 });
  assert.equal(applyDesignOps(r, [{ op: "setLabel", label: "l1", point: null }], "human", NOW).labels[0].point, undefined);
  assert.equal(applyDesignOps(r, [{ op: "setLabel", label: "l1", section: "s1" }], "human", NOW).labels[0].point, undefined, "on the section now: no spot");
  assert.equal(applyDesignOps(r, [{ op: "setLabel", label: "l1", style: "note" }], "human", NOW).labels[0].point, undefined, "a note points at nothing");
  // Let go, it stays where it was drawn: in the margin.
  const lay = layoutDesign(r.sections, undefined, { callouts: { labels: r.labels, styles: r.labelStyles } });
  const was = layoutLabels(r.labels, r.labelStyles, lay)[0];
  const free = applyDesignOps(r, [{ op: "setLabel", label: "l1", on: null }], "human", NOW).labels[0];
  assert.deepEqual([free.x, free.y, free.on, free.point], [was.x, was.y, undefined, undefined]);
});

const dir = mkdtempSync(join(tmpdir(), "knitted-tabs-"));
const store = openStore(join(dir, "k.db"));
after(() => { store.db.close?.(); rmSync(dir, { recursive: true, force: true }); });
const p = store.createProject({ name: "Tabs" });

test("the store keeps tabs and labels, Undo brings them back, and the board's sheet has them", () => {
  const d = createDesign(store, p.id, { name: "Site" });
  assert.deepEqual(d.tabs.map((t) => t.name), ["Foundations", "Pages"]);
  const r = changeDesign(store, d.id, [{ op: "addTab", name: "Checkout" }, { op: "addLabel", text: "Ship it", style: "note", tab: "Checkout", x: 0, y: 0 }]);
  assert.equal(r.tabs.length, 3);
  assert.equal(getDesign(store, d.id).labels.at(-1).text, "Ship it");
  assert.equal(getDesignMeta(store, d.id).labels.length, 4);
  const back = undoDesign(store, d.id);
  assert.deepEqual(back.tabs, d.tabs);
  assert.deepEqual(back.labels, d.labels);
});

test("a section copied from another sheet brings its labels, in this sheet's styles", () => {
  const from = createDesign(store, p.id, { name: "Draft site" });
  changeDesign(store, from.id, [{ op: "addLabelStyle", name: "Needs copy", kind: "note", fill: "orange" }, { op: "addLabel", text: "Words to come", style: "Needs copy", frame: "f7" }]);
  const to = createDesign(store, p.id, { name: "Real site", start: "blank" });
  const r = changeDesign(store, to.id, [{ op: "copySection", section: "Pages", from: from.id }]);
  const copy = r.sections.find((s) => s.id === r.made.sections[0]);
  const labels = r.labels.filter((l) => l.on?.frame && copy.frames.some((f) => f.id === l.on.frame));
  assert.deepEqual(labels.map((l) => [l.style, l.status ?? l.text]).sort(), [["note", "Words to come"], ["status", "Draft"], ["status", "Draft"]]);
  // A title on the section comes too.
  assert.ok(r.labels.some((l) => l.on?.section === copy.id && l.style === "title"));
});
