// Pages made of layers: short forms made whole, paths, every edit and its mistakes, the code
// knitted writes from them (with the rules for a tablet and a phone), the checks, and a page's
// phone version kept in step with it on the sheet.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import {
  addPlace, applyDesignOps, checkLayers, compileLayers, editLayers, findLayer, inlineText, layerById, makeLayer, moveOp, newPage, outlineLayers, pathsOf, propsOn, sheetOf, tokensCss,
  DesignProblem, FALLBACK_SWATCH, LAYER_ICONS, LayerProblem,
} from "../src/index.ts";
import { changeDesign, createDesign, getDesign, getDesignMeta, getFrameCode, openStore, undoDesign } from "../src/node.ts";

const NOW = "2026-12-06T12:00:00.000Z";
const hero = () => newPage([
  { stack: "row", tag: "header", name: "Header", width: "page", justify: "between", align: "center", children: [{ image: "yarn:logo", alt: "Cosmic Comics", width: 140 }, { button: "Shop now", href: "/shop" }] },
  { stack: "column", name: "Hero", width: "page", pad: [9, 0], gap: 5, fill: "primary/8", children: [
    { text: "New this week", style: "eyebrow" }, { text: "Comics from beyond", style: "display" }, { text: "Hand-picked **every** Tuesday.", style: "lead" },
    { stack: "row", gap: 3, children: [{ button: "Browse", icon: "arrow-right" }, { button: "About", variant: "secondary" }] },
  ] },
  { stack: "row", name: "Split", gap: 8, children: [{ text: "Why us", style: "h2" }, { image: "yarn:logo", alt: "A shelf of comics", ratio: "4:3" }] },
  { grid: 3, name: "Cards", gap: 6, children: [{ text: "One", style: "h3" }, { text: "Two", style: "h3" }, { text: "Three", style: "h3" }] },
]);

test("short forms are made whole: the type from the key, names from what they hold, unique where they sit, and ids", () => {
  const page = hero();
  assert.equal(page.type, "stack");
  assert.equal(page.dir, "column");
  const h = findLayer(page, "Hero/Headline").layer;
  assert.deepEqual([h.type, h.style, h.text], ["text", "display", "Comics from beyond"]);
  assert.equal(findLayer(page, "Header/Logo").layer.type, "image");
  assert.equal(findLayer(page, "Header/Shop now").layer.href, "/shop");
  assert.equal(findLayer(page, "Hero/Row/Browse").layer.icon, "arrow-right");
  // Names repeat with a number; ids are unique in the page.
  assert.deepEqual(findLayer(page, "Cards").layer.children.map((c) => c.name), ["Heading", "Heading 2", "Heading 3"]);
  const ids = [...pathsOf(page).keys()];
  assert.equal(new Set(ids).size, ids.length);
  // By id too.
  assert.equal(findLayer(page, `#${h.id}`).path, "Hero/Headline");
  // A whole layer works as well as a short one.
  const whole = makeLayer({ type: "text", text: "Hi", style: "h2", name: "Greeting" }, { id: () => "z" });
  assert.deepEqual([whole.type, whole.name, whole.id], ["text", "Greeting", "z"]);
});

test("a mistake says what is wrong and what it may be", () => {
  const id = () => "x";
  assert.throws(() => makeLayer({ text: "Hi", style: "huge" }, { id }), (e) => e instanceof LayerProblem && /"style" is "huge", and it is the brand's type style: display, h1/.test(e.message));
  assert.throws(() => makeLayer({ stack: "row", gap: 13 }, { id }), /"gap" is 13, and it is the space between its layers, a step of the scale/);
  assert.throws(() => makeLayer({ image: "https://example.com/a.png", alt: "x" }, { id }), /yarn:<id> or yarn:logo/);
  assert.throws(() => makeLayer({ text: "Hi", children: [] }, { id }), /a text cannot hold layers; put them in a stack/);
  assert.throws(() => makeLayer({ text: "Hi", colour: "primary" }, { id }), /a text has no "colour". It has text, style, color/);
  assert.throws(() => makeLayer({ wat: 1 }, { id }), /a short form: \{"text": \.\.\.\}/);
  const page = hero();
  assert.throws(() => findLayer(page, "Hero/Title"), /No layer "Title" in "Hero". There: "Eyebrow", "Headline", "Lead", "Row"/);
  assert.throws(() => findLayer(page, "Nope"), /No layer "Nope" at the top of the page. There: "Header", "Hero", "Split", "Cards"/);
  assert.throws(() => findLayer(page, "Hero/Headline/Deeper"), /"Hero\/Headline" is a text: it holds no layers/);
});

test("every edit, all or none: add, set, text, move, remove, wrap, duplicate and rename", () => {
  const page = hero();
  const r = editLayers(page, [
    { op: "add", in: "Hero", at: 0, layer: { icon: "sparkles", color: "accent" } },
    { op: "set", path: "Cards", cols: 4, gap: 7 },
    { op: "text", path: "Hero/Headline", text: "Comics, from beyond" },
    { op: "move", path: "Split/Heading", in: "Hero", at: 1 },
    { op: "remove", path: "Header/Shop now" },
    { op: "wrap", paths: ["Hero/Lead", "Hero/Row"], in: { dir: "column", gap: 3, name: "Pitch" } },
    { op: "duplicate", path: "Cards/Heading", name: "Four" },
    { op: "rename", path: "Hero/Headline", name: "Big words" },
  ]);
  assert.equal(page.children[1].children[0].name, "Eyebrow", "the page given is left as it was");
  const p = r.root;
  assert.equal(findLayer(p, "Hero/Icon sparkles").index, 0);
  assert.equal(findLayer(p, "Cards").layer.cols, 4);
  assert.equal(findLayer(p, "Hero/Big words").layer.text, "Comics, from beyond");
  assert.equal(findLayer(p, "Hero/Heading").index, 1);
  assert.deepEqual(findLayer(p, "Header").layer.children.map((c) => c.name), ["Logo"]);
  assert.deepEqual(findLayer(p, "Hero/Pitch").layer.children.map((c) => c.name), ["Lead", "Row"]);
  assert.deepEqual(findLayer(p, "Cards").layer.children.map((c) => c.name), ["Heading", "Four", "Heading 2", "Heading 3"]);
  assert.ok(r.changed.includes("Cards") && r.changed.includes("Hero/Big words"));
  assert.deepEqual(r.made, ["Hero/Icon sparkles", "Hero/Pitch", "Cards/Four"]);
  // Taking a property away, and a change for one device.
  const d = editLayers(p, [{ op: "set", path: "Cards", gap: null }, { op: "set", path: "Hero", pad: [6, 0], device: "mobile" }, { op: "set", path: "Hero/Big words", style: "h1", device: "mobile" }]).root;
  assert.equal(findLayer(d, "Cards").layer.gap, undefined);
  assert.deepEqual(findLayer(d, "Hero").layer.at, { mobile: { pad: [6, 0] } });
  // All or none: one bad op leaves the page as it was, and says which.
  assert.throws(() => editLayers(p, [{ op: "text", path: "Hero/Big words", text: "x" }, { op: "set", path: "Cards", cols: 99 }]), /Op 2, "Cards": "cols" is 99, and it is how many columns/);
  assert.equal(findLayer(p, "Hero/Big words").layer.text, "Comics, from beyond");
  assert.throws(() => editLayers(p, [{ op: "move", path: "Hero", in: "Hero/Pitch" }]), /cannot go inside itself/);
  assert.throws(() => editLayers(p, [{ op: "rename", path: "Cards/Four", name: "Heading" }]), /has a "Heading" already/);
  assert.throws(() => editLayers(p, [{ op: "set", path: "Hero", children: [] }]), /add, move and remove layers instead/);
  assert.throws(() => editLayers(p, [{ op: "set", path: "Hero", tag: "nav", device: "mobile" }]), /"tag" cannot change on a phone alone/);
  assert.throws(() => editLayers(p, [{ op: "text", path: "Cards", text: "x" }]), /text changes a text layer or a button/);
  assert.throws(() => editLayers(p, [{ op: "wrap", paths: ["Hero/Heading", "Cards/Four"] }]), /sit in the same stack or grid/);
});

test("the code: one element a layer, its path in data-k, CSS only from the brand's tokens", () => {
  const c = compileLayers(hero());
  assert.match(c.html, /^<div class="k1" data-k="">/);
  assert.match(c.html, /<header class="k\w+" data-k="Header">/);
  assert.match(c.html, /<h1 class="k\w+" data-k="Hero\/Headline">Comics from beyond<\/h1>/);
  assert.match(c.html, /<p class="k\w+" data-k="Hero\/Lead">Hand-picked <strong>every<\/strong> Tuesday\.<\/p>/);
  assert.match(c.html, /<img class="k\w+" data-k="Header\/Logo" src="yarn:logo" alt="Cosmic Comics">/);
  assert.match(c.html, /<a class="k\w+" data-k="Hero\/Row\/Browse" href="#"><span>Browse<\/span><svg /);
  assert.match(c.html, /<h3 class="k\w+" data-k="Cards\/Heading 2">Two<\/h3>/);
  // No colour, font or size is written out: each comes from a token.
  const own = c.css.replace(/@media[^{]+\{/g, "");
  assert.doesNotMatch(own, /#[0-9a-f]{3,6}\b/i);
  assert.match(c.css, /font-size:var\(--text-display\)/);
  assert.match(c.css, /background-color:color-mix\(in srgb,var\(--color-primary\) 8%,var\(--color-background\)\)/);
  assert.match(c.css, /padding:var\(--space-9\) var\(--space-0\)/);
  assert.match(c.css, /padding-inline:max\(var\(--page-side\),calc\(\(100% - var\(--page\)\) \/ 2\)\)/);
  assert.match(c.css, /grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.equal(Object.values(c.paths).filter((x) => x === "Hero/Headline").length, 1);
  // The tokens have the scales: spacing, type (smaller on a phone) and shadows.
  const t = tokensCss(FALLBACK_SWATCH);
  assert.match(t, /--space-9:96px;/);
  assert.match(t, /--text-display:72px;/);
  assert.match(t, /@media \(max-width:600px\)\{:root\{[^}]*--text-display:44px;/);
  assert.match(t, /--shadow-md:/);
  // Words are written safely: only bold, italic and links.
  assert.equal(inlineText("<b>x</b> **y** _z_ [w](/a) [bad](javascript:void)"), "&lt;b&gt;x&lt;/b&gt; <strong>y</strong> <em>z</em> <a href=\"/a\">w</a> <a href=\"#\">bad</a>");
});

test("the rules for a tablet and a phone: rows stack, grids drop columns, big padding steps down, and what a layer says for a device", () => {
  let page = hero();
  page = editLayers(page, [{ op: "set", path: "Hero/Headline", align: "center", device: "mobile" }, { op: "set", path: "Cards", cols: 2, device: "mobile" }]).root;
  const c = compileLayers(page);
  const [, tablet = "", phone = ""] = c.css.split(/@media \(max-width:(?:1024|600)px\)/);
  const cls = (path) => `.k${Object.entries(c.paths).find(([, p]) => p === path)[0]}`;
  const ruleIn = (block, path) => (block.match(new RegExp(`${cls(path).replace(".", "\\.")}\\{([^}]*)\\}`)) ?? [])[1] ?? "";
  // A grid of three is two on a tablet; on a phone it is what the layer says, 2, not 1.
  assert.match(ruleIn(tablet, "Cards"), /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(ruleIn(phone, "Cards"), /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  // A row of a heading and a picture turns into a column on a phone; the header, all small things, wraps instead.
  assert.match(ruleIn(phone, "Split"), /flex-direction:column/);
  assert.doesNotMatch(ruleIn(tablet, "Split"), /flex-direction/);
  assert.match(ruleIn(phone, "Header"), /flex-wrap:wrap/);
  assert.doesNotMatch(ruleIn(phone, "Header"), /flex-direction:column/);
  assert.match(ruleIn(phone, "Hero/Row"), /flex-wrap:wrap/);
  // Padding of 96 steps down two, to 48; a gap of 64 to 32.
  assert.match(ruleIn(phone, "Hero"), /padding:var\(--space-7\) var\(--space-0\)/);
  assert.match(ruleIn(phone, "Split"), /gap:var\(--space-6\)/);
  assert.match(ruleIn(phone, "Hero/Headline"), /text-align:center/);
  assert.doesNotMatch(ruleIn(tablet, "Hero/Headline"), /text-align/);
  // A column that was a row: what was laid along it takes the width.
  assert.match(ruleIn(phone, "Split/Heading"), /align-self:stretch/);
});

test("the checks, by path: contrast on the fill it sits on, alt text, empty words, heading order, small buttons, one primary a view", () => {
  const page = newPage([
    { stack: "column", name: "Band", fill: "primary", children: [{ text: "On brand", style: "h1", color: "primary" }, { text: "", style: "body" }, { button: "Go", size: "sm" }, { button: "Also", size: "md" }] },
    { stack: "column", name: "More", children: [{ text: "Skipped", style: "h4" }, { image: "yarn:logo", alt: "" }, { text: "A second headline", style: "h1" }] },
  ]);
  const said = checkLayers(page, FALLBACK_SWATCH);
  const about = (path) => said.filter((c) => c.path === path).map((c) => c.message).join(" | ");
  assert.match(about("Band/Headline"), /its text \(#[0-9a-f]{6}\) on #[0-9a-f]{6} is 1\.0 to 1, and it needs 3/);
  assert.match(about("Band/Text"), /it has no words/);
  assert.match(about("Band/Go"), /a small button is 36px tall/);
  assert.match(about("Band"), /2 primary buttons in one view/);
  assert.match(about("More/Title"), /a heading of level 4 after level 1: a level is skipped/);
  assert.match(about("More/Logo"), /the picture has no alt text/);
  assert.ok(said.some((c) => /2 headlines at level 1/.test(c.message)));
  // Text on a fill with no colour of its own takes the fill's readable ink: no complaint.
  const fine = checkLayers(newPage([{ stack: "column", fill: "primary", children: [{ text: "Readable", style: "h1" }] }]), FALLBACK_SWATCH);
  assert.deepEqual(fine, []);
});

test("an outline for a model: one line a layer, indented, with what it holds", () => {
  const o = outlineLayers(hero());
  assert.match(o, /^- stack "Header" \(row, header, page\)\n  - image "Logo" \(yarn:logo\)/);
  assert.match(o, /\n  - text "Headline" \(display, "Comics from beyond"\)/);
  assert.match(o, /\n    - button "About" \(secondary, "About"\)/);
  assert.match(o, /\n- grid "Cards" \(3 cols\)/);
  assert.equal(outlineLayers(newPage([])), "(an empty page)");
  assert.ok(Object.keys(LAYER_ICONS).length >= 60);
});

test("on a sheet: a page and its phone version, kept in step; an edit by path; a phone-only change; Undo; and a code frame stays code", () => {
  const sheet = sheetOf({ name: "Site", sections: [{ id: "s1", name: "Pages", frames: [{ id: "f1", name: "About", width: 1440, html: "<h1>About</h1>", css: "", updatedAt: NOW }] }] });
  const a = applyDesignOps(sheet, [{ op: "addPage", section: "Pages", name: "Home", layers: [{ text: "Hello", style: "h1" }] }], "model", NOW);
  const [home, phone] = a.sections[0].frames.slice(1);
  assert.deepEqual([home.name, home.width, phone.name, phone.width, phone.of], ["Home", 1440, "Home, mobile", 390, home.id]);
  assert.match(home.html, /<h1 class="k\w+" data-k="Headline">Hello<\/h1>/);
  assert.equal(phone.html, home.html);
  assert.equal(phone.css, home.css);
  assert.equal(phone.layers, undefined, "the phone version shows Home's layers, and has none of its own");
  // An edit on the phone version changes the page, so both; with device mobile, the phone only (in the page's phone rules).
  const b = applyDesignOps(a, [{ op: "editFrame", frameId: phone.id, ops: [{ op: "text", path: "Headline", text: "Hi there" }] }, { op: "editFrame", frameId: "Home, mobile", device: "mobile", ops: [{ op: "set", path: "Headline", align: "center" }] }], "human", NOW);
  const [h2, p2] = b.sections[0].frames.slice(1);
  assert.match(h2.html, /Hi there/);
  assert.equal(p2.html, h2.html);
  assert.match(h2.css, /@media \(max-width:600px\)\{[^@]*text-align:center/);
  assert.deepEqual(b.made.edits.map((e) => [e.frame, e.changed]), [[home.id, ["Headline"]], [home.id, ["Headline"]]]);
  // Code is changed by path, not sent; asCode turns a page into code of its own.
  assert.throws(() => applyDesignOps(b, [{ op: "setFrame", frameId: home.id, html: "<p>x</p>" }], "model", NOW), /Home is a page made of layers: change it with edit_frame/);
  assert.throws(() => applyDesignOps(b, [{ op: "setFrame", frameId: phone.id, html: "<p>x</p>" }], "model", NOW), /Home, mobile shows Home's page at 390/);
  assert.throws(() => applyDesignOps(b, [{ op: "editFrame", frameId: "About", ops: [{ op: "text", path: "x", text: "y" }] }], "model", NOW), /About is a code frame/);
  assert.throws(() => applyDesignOps(b, [{ op: "editFrame", frameId: home.id, ops: [{ op: "text", path: "Nope", text: "y" }] }], "model", NOW), (e) => e instanceof DesignProblem && /Home: Op 1: No layer "Nope" at the top of the page\. There: "Headline"/.test(e.message));
  const code = applyDesignOps(b, [{ op: "setFrame", frameId: home.id, asCode: true, html: "<p>Code now</p>", css: "p{margin:0}" }], "human", NOW);
  const [h3, p3] = code.sections[0].frames.slice(1);
  assert.equal(h3.layers, undefined);
  assert.equal(p3.html, "<p>Code now</p>", "its phone version shows the code it has now");
  // The page deleted: its phone version keeps that page as its own.
  const gone = applyDesignOps(b, [{ op: "removeFrame", frameId: home.id }], "human", NOW).sections[0].frames.at(-1);
  assert.equal(gone.of, undefined);
  assert.match(compileLayers(gone.layers).html, /Hi there/);
  // A version at another width, and a copy of the section links its copies to each other.
  const v = applyDesignOps(b, [{ op: "addVersion", frameId: home.id, width: 834 }], "human", NOW);
  assert.deepEqual(v.sections[0].frames.slice(1).map((f) => [f.name, f.of ?? null]), [["Home", null], ["Home, tablet", home.id], ["Home, mobile", home.id]]);
  const copied = applyDesignOps(b, [{ op: "copySection", section: "Pages", name: "Pages copy" }], "human", NOW).sections[1].frames;
  assert.equal(copied[2].of, copied[1].id);
});

test("for a person's hands: a layer by id with the layers it is in, what it is on a phone, where Add puts one, and where a drag drops one", () => {
  const page = hero();
  const id = (path) => findLayer(page, path).layer.id;
  const names = (p, path) => findLayer(p, path).layer.children.map((c) => c.name);
  // By id: its path, its place, and the chain from the page down.
  const at = layerById(page, id("Hero/Row/Browse"));
  assert.equal(at.path, "Hero/Row/Browse");
  assert.equal(at.index, 0);
  assert.deepEqual(at.chain.map((l) => l.name), [page.name, "Hero", "Row", "Browse"]);
  assert.equal(layerById(page, "nope"), null);
  // As it is on a device: the page's, then a tablet's, then a phone's.
  const t = editLayers(page, [{ op: "set", path: "Hero/Headline", align: "center", device: "tablet" }, { op: "set", path: "Hero/Headline", style: "h1", device: "mobile" }]).root;
  const h = findLayer(t, "Hero/Headline").layer;
  assert.deepEqual([propsOn(h, null).align, propsOn(h, null).style], [undefined, "display"]);
  assert.deepEqual([propsOn(h, "tablet").align, propsOn(h, "tablet").style], ["center", "display"]);
  assert.deepEqual([propsOn(h, "mobile").align, propsOn(h, "mobile").style], ["center", "h1"]);
  // Add: inside a stack picked, at its end; after a layer that holds none; at the end of the page with none picked.
  assert.deepEqual(addPlace(page, null), { in: `#${page.id}`, parent: page.id });
  assert.deepEqual(addPlace(page, id("Hero")), { in: `#${id("Hero")}`, parent: id("Hero") });
  assert.deepEqual(addPlace(page, id("Hero/Lead")), { in: `#${id("Hero")}`, at: 3, parent: id("Hero"), after: "Lead" });
  const added = editLayers(page, [{ op: "add", ...(({ in: i, at: a }) => ({ in: i, at: a }))(addPlace(page, id("Hero/Lead"))), layer: { text: "New words" } }]);
  assert.deepEqual(names(added.root, "Hero"), ["Eyebrow", "Headline", "Lead", "Text", "Row"]);
  assert.deepEqual(added.made, ["Hero/Text"]);
  // A drag: before, after and inside, in its own stack or another, each op doing what the drop showed.
  const drop = (path, target, where) => moveOp(page, id(path), id(target), where);
  const moved = (op) => editLayers(page, [op]).root;
  assert.deepEqual(names(moved(drop("Hero/Row", "Hero/Eyebrow", "before")), "Hero"), ["Row", "Eyebrow", "Headline", "Lead"]);
  assert.deepEqual(names(moved(drop("Hero/Eyebrow", "Hero/Lead", "after")), "Hero"), ["Headline", "Lead", "Eyebrow", "Row"]);
  assert.deepEqual(names(moved(drop("Hero/Eyebrow", "Hero/Headline", "after")), "Hero"), ["Headline", "Eyebrow", "Lead", "Row"]);
  const across = moved(drop("Split/Heading", "Hero/Lead", "after"));
  assert.deepEqual([names(across, "Hero"), names(across, "Split")], [["Eyebrow", "Headline", "Lead", "Heading", "Row"], ["Logo"]]);
  assert.deepEqual(names(moved(drop("Hero/Eyebrow", "Hero/Row", "inside")), "Hero/Row"), ["Browse", "About", "Eyebrow"]);
  assert.deepEqual(names(moved(drop("Hero/Eyebrow", "Hero", "inside")), "Hero"), ["Headline", "Lead", "Row", "Eyebrow"]);
  // Where it cannot go, or would not move: no op.
  assert.equal(drop("Hero/Eyebrow", "Hero/Eyebrow", "after"), null, "onto itself");
  assert.equal(drop("Hero/Eyebrow", "Hero/Headline", "before"), null, "where it is");
  assert.equal(drop("Hero/Row", "Hero/Lead", "after"), null, "where it is, from the other side");
  assert.equal(drop("Hero/Row", "Hero/Row", "inside"), null, "into itself");
  assert.equal(drop("Hero", "Hero/Row/Browse", "before"), null, "into what is inside it");
  assert.equal(drop("Hero/Eyebrow", "Hero/Lead", "inside"), null, "inside words");
  assert.equal(drop("Hero/Row", "Hero", "inside"), null, "already last there");
  assert.equal(moveOp(page, id("Hero"), page.id, "before"), null, "beside the page");
});

const dir = mkdtempSync(join(tmpdir(), "knitted-layers-"));
const store = openStore(join(dir, "k.db"));
after(() => { store.db.close?.(); rmSync(dir, { recursive: true, force: true }); });
const proj = store.createProject({ name: "Layers" });

test("the store: a page's layers come with its code, not with the board's list, and Undo takes an edit back", () => {
  const d = createDesign(store, proj.id, { name: "Site", start: "blank" });
  const r = changeDesign(store, d.id, [{ op: "addPage", section: d.sections[0].id, name: "Home", layers: [{ text: "Hello", style: "h1" }] }]);
  const home = r.sections[0].frames[0];
  const meta = getDesignMeta(store, d.id).sections[0].frames;
  assert.equal(meta[0].layered, true);
  assert.equal(meta[0].layers, undefined);
  assert.equal(meta[1].of, home.id);
  const code = getFrameCode(store, d.id, [home.id])[home.id];
  assert.equal(code.layers.children[0].text, "Hello");
  changeDesign(store, d.id, [{ op: "editFrame", frameId: home.id, ops: [{ op: "text", path: "Headline", text: "Bye" }] }]);
  assert.match(getDesign(store, d.id).sections[0].frames[1].html, /Bye/);
  const back = undoDesign(store, d.id);
  assert.match(back.sections[0].frames[1].html, /Hello/);
});

test("on a phone: a page-wide section keeps its room at the sides, a row whose other layers are hidden there stays a row, and a logo keeps its size", () => {
  const page = newPage([
    { stack: "column", name: "Features", width: "page", pad: [9, 0], children: [{ text: "Hi", style: "h2" }] },
    { stack: "row", name: "Header", children: [{ image: "yarn:logo", alt: "Brand", width: 132 }, { stack: "row", name: "Links", at: { mobile: { hidden: true } }, children: [{ text: "Shop", style: "label" }, { text: "About", style: "body" }] }, { icon: "menu", hidden: true, at: { mobile: { hidden: false } } }] },
    { stack: "row", name: "Top", children: [{ image: "yarn:logo", alt: "Brand", width: 112, name: "Logo" }, { text: "A sentence that is long enough to be running text.", style: "body" }] },
  ]);
  const c = compileLayers(page);
  const phone = c.css.slice(c.css.indexOf("@media (max-width:600px)"));
  const cls = (path) => Object.entries(c.paths).find(([, p]) => p === path)[0];
  const rule = (path) => phone.match(new RegExp(`\\.k${cls(path)}\\{([^}]*)\\}`))?.[1] ?? "";
  assert.match(rule("Features"), /padding:[^;]+;padding-inline:max\(var\(--page-side\)/, "its sides after its padding");
  assert.doesNotMatch(rule("Header"), /flex-direction:column/, "the header stays a row");
  assert.match(rule("Top"), /flex-direction:column/, "a row of a logo and running text stacks");
  assert.doesNotMatch(rule("Top/Logo"), /width:auto/, "and its logo keeps its width");
});

test("a button's words are the colour readable on it: the rule that makes links take their text's colour weighs less than the button's own", () => {
  const c = compileLayers(newPage([{ button: "Order now" }]));
  assert.match(c.css, /:where\(\[data-k\]\) a\{color:inherit\}/);
  assert.doesNotMatch(c.css, /(^|\})\[data-k\] a\{/);
  assert.match(c.css, /color:var\(--color-on-primary\)/);
});

test("the checks say when a button's words do not read on its fill: a primary neither the text nor the background reads on, and a secondary or ghost on a fill", () => {
  const sw = (primary) => ({ ...FALLBACK_SWATCH, colors: FALLBACK_SWATCH.colors.map((c) => ({ ...c, hex: { primary, text: "#14171c", background: "#f3f4f6" }[c.role] ?? c.hex })) });
  const page = newPage([{ stack: "column", name: "Hero", children: [{ button: "Download for macOS" }] }]);
  // Mothership's violet takes the light background colour for its words, 5.2 to 1: nothing to say.
  assert.deepEqual(checkLayers(page, sw("#5847e0")), []);
  // A mid grey reads with neither: 4.1 to 1 with the lighter.
  const said = checkLayers(page, sw("#767676"));
  assert.equal(said.length, 1);
  assert.equal(said[0].level, "error");
  assert.match(said[0].message, /its words \(#f3f4f6\) on its primary fill \(#767676\) are 4\.1 to 1, and they need 4\.5/);
  const fix = said[0].message.match(/a primary of (#[0-9a-f]{6}) in the Swatch would read/)[1];
  assert.deepEqual(checkLayers(page, sw(fix)), [], "and the primary it suggests reads");
  // On a band of that grey, a secondary button's words take the band's ink, and a ghost lays a tint under them.
  const band = newPage([{ stack: "column", name: "Band", fill: "primary", children: [{ button: "More", variant: "secondary" }, { button: "Less", variant: "ghost" }] }]);
  const about = (path) => checkLayers(band, sw("#767676")).filter((c) => c.path === path).map((c) => c.message).join(" | ");
  assert.match(about("Band/More"), /its words \(#f3f4f6\) on #767676 are 4\.1 to 1/);
  assert.match(about("Band/Less"), /its words \(#f3f4f6\) on #808080 are 3\.6 to 1/);
  assert.deepEqual(checkLayers(band, sw("#5847e0")), [], "on the violet they read");
});
