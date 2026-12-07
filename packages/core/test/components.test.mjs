// Components and blocks: a block placed on a page with its slots, lists and ways; the sheet's own
// components (copied from a block, made from a layer, or written as code) and their main frames;
// a change to one reaching every page on every tab in one version; detach, swap and remove; and
// every block drawn with only the brand's tokens.

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  applyDesignOps, blockLines, blocks, checkLayers, compileLayers, componentFinder, detachOwn, editLayers, expandUse, findBlock, findLayer, makeLayer, nextIdFrom, scopeCss, slotsOf,
  DesignProblem, EMPTY_HIDE, FALLBACK_SWATCH,
} from "../src/index.ts";
import { changeDesign, createDesign, getDesign, openStore, undoDesign } from "../src/node.ts";

const NOW = "2026-12-06T10:00:00.000Z";
const find = (ref) => findBlock(ref);
const use = (x) => makeLayer(x, { id: nextIdFrom(undefined), at: "test" });
const frames = (d) => d.sections.flatMap((s) => s.frames);
const frame = (d, name) => frames(d).find((f) => f.name === name);
/** A sheet of two tabs, its pages in a section on each. */
const sheet = () => ({ name: "S", tabs: [{ id: "t1", name: "Site" }, { id: "t2", name: "Shop" }], sections: [{ id: "s1", name: "Pages", tab: "t1", frames: [] }, { id: "s2", name: "Shop pages", tab: "t2", frames: [] }] });
const apply = (d, ops) => applyDesignOps(d, ops, "model", NOW);

test("a block placed on a page: its way, its slots, a list once for each item, and ids of the page's own", () => {
  const u = use({ use: "block:features", way: "3 across", slots: { title: "Why us", items: [{ title: "Fresh", body: "Roasted weekly" }, { title: "Fair", body: "Bought direct" }, "Kind"] } });
  assert.equal(u.name, "Features");
  const ex = expandUse(u, find);
  assert.equal(ex.way, "3 across");
  const items = findLayer(ex.root, "Items");
  assert.equal(items.layer.children.length, 3, "one item for each given");
  assert.deepEqual(items.layer.children.map((c) => c.name), ["Item", "Item 2", "Item 3"]);
  const ids = []; JSON.stringify(ex.root, (k, v) => (k === "id" ? (ids.push(v), v) : v));
  assert.equal(new Set(ids).size, ids.length, "no id twice");
  assert.ok(ids.every((x) => x.startsWith(`${u.id}_`) && /^[0-9a-z_]+$/.test(x)), "each id is the instance's, then the component's");
  const c = compileLayers(use({ type: "stack", dir: "column", name: "Page", children: [{ use: "block:features", slots: { title: "Why us", items: [{ title: "Fresh" }] } }] }), { components: find });
  assert.match(c.html, /Why us/);
  assert.match(c.html, /Fresh/);
  assert.match(c.html, /data-empty="Intro"/, "a slot left empty is drawn as its name");
  assert.ok(c.css.includes("[data-empty]"), "with the dashed style");
  // A string for a list item fills its first words.
  assert.match(compileLayers(use({ type: "stack", dir: "column", name: "P", children: [{ use: "block:faq", slots: { items: ["What is it?"] } }] }), { components: find }).html, /What is it\?/);
});

test("a way that is not there is drawn as the first, and the checks say so; a slot not there is named", () => {
  const page = use({ type: "stack", dir: "column", name: "Page", children: [{ use: "block:hero", way: "Sideways", slots: { headline: "Hi", tagline: "x" } }] });
  const checks = checkLayers(page, FALLBACK_SWATCH, { components: find });
  assert.ok(checks.some((x) => /has no way "Sideways", so it is drawn Centred/.test(x.message)));
  assert.ok(checks.some((x) => /has no slot "tagline"/.test(x.message)));
  assert.ok(checks.some((x) => /"Hero\/Words\/Body": the slot "body" is empty/.test(x.message)), "an empty slot is named by its path");
  const missing = checkLayers(use({ type: "stack", dir: "column", name: "P", children: [{ use: "block:nope" }] }), FALLBACK_SWATCH, { components: find });
  assert.equal(missing[0].level, "error");
});

test("every block's every way is made only of layers and tokens, and draws with nothing missing", () => {
  const all = [...blocks().values()];
  assert.ok(all.length >= 20);
  assert.equal(blockLines().length, all.length);
  for (const b of all) {
    assert.ok(b.ways.length >= 1, b.name);
    assert.ok(slotsOf(b).length >= 1, `${b.name} has slots`);
    for (const w of b.ways) {
      const page = use({ type: "stack", dir: "column", name: "Page", children: [{ use: b.id, way: w.name }] });
      const c = compileLayers(page, { components: find });
      assert.ok(!c.html.includes("data-missing"), `${b.name}, ${w.name}`);
      assert.ok(!/#[0-9a-f]{6}\b/i.test(c.css.replace(/#c8281a/g, "")), `${b.name}, ${w.name} follows the Swatch`);
      assert.ok(!/<script|https?:\/\//i.test(c.html), `${b.name}, ${w.name} loads nothing`);
      const errors = checkLayers(page, FALLBACK_SWATCH, { components: find }).filter((x) => x.level === "error");
      assert.deepEqual(errors, [], `${b.name}, ${w.name}`);
    }
  }
});

test("a code component's CSS is kept to it, and its slots are filled in data-slot, data-slot-src and data-slot-href", () => {
  assert.equal(scopeCss("html,body{margin:0}.a,.b>i{color:red}@media (max-width:600px){.a{x:1}}@keyframes s{to{opacity:1}}", ".kc_c1"),
    ".kc_c1{margin:0}.kc_c1 .a,.kc_c1 .b>i{color:red}@media (max-width:600px){.kc_c1 .a{x:1}}@keyframes s{to{opacity:1}}");
  const def = { id: "c1", name: "Panel", ways: [{ name: "Default", html: '<div class="p"><h2 data-slot="title"></h2><img data-slot-src="photo" src="" alt=""><a data-slot-href="more" href="#">More</a><p data-slot="small"></p></div>', css: ".p{padding:8px}" }] };
  const c = compileLayers(use({ type: "stack", dir: "column", name: "P", children: [{ use: "c1", slots: { title: "Sale", photo: "yarn:logo", more: { href: "/shop" } } }] }), { components: (r) => (r === "c1" ? def : null) });
  assert.match(c.html, /<h2 data-slot="title">Sale<\/h2>/);
  assert.match(c.html, /src="yarn:logo"/);
  assert.match(c.html, /href="\/shop"/);
  assert.match(c.html, /data-empty="small"/);
  assert.match(c.css, /\.kc_c1 \.p\{padding:8px\}/);
});

test("a page's components are drawn from the sheet: copy a block, place it on pages on two tabs, change it once", () => {
  let d = apply(sheet(), [{ op: "copyBlock", block: "header", ways: ["Logo left"] }, { op: "copyBlock", block: "footer", ways: ["Simple"] }]);
  assert.deepEqual(d.components.map((c) => [c.id, c.name, c.from]), [["c1", "Header", "block:header"], ["c2", "Footer", "block:footer"]]);
  const comps = d.sections.find((s) => s.name === "Components");
  assert.ok(comps, "main frames go in a Components section");
  assert.deepEqual(comps.frames.map((f) => [f.name, f.width, f.component]), [["Header, Logo left", 1440, "c1"], ["Footer, Simple", 1440, "c2"]]);
  assert.match(comps.frames[1].html, /data-empty/, "a main frame draws its empty slots by name");

  d = apply(d, [
    { op: "addPage", section: "Pages", name: "Home", blocks: [{ block: "hero", way: "Split", slots: { headline: "Coffee, slowly" } }] },
    { op: "addPage", section: "Shop pages", name: "Shop", blocks: [{ block: "cards" }] },
    { op: "addPage", section: "Shop pages", name: "Bare", blocks: [{ block: "cards" }], header: false },
  ]);
  assert.deepEqual(frame(d, "Home").layers.children.map((l) => [l.name, l.component]), [["Header", "c1"], ["Hero", "block:hero"], ["Footer", "c2"]], "the sheet's Header and Footer come with a page of blocks");
  assert.deepEqual(frame(d, "Bare").layers.children.map((l) => l.component), ["block:cards"], "unless it says not");
  assert.equal(frame(d, "Home, mobile").html, frame(d, "Home").html, "its phone version too");

  const main = frames(d).find((f) => f.component === "c1");
  const was = { home: frame(d, "Home").css, shop: frame(d, "Shop").css };
  d = apply(d, [{ op: "editFrame", frameId: main.id, ops: [{ op: "set", path: "", fill: "primary" }] }]);
  assert.notEqual(frame(d, "Home").css, was.home, "a change to the main frame reaches the page on this tab");
  assert.notEqual(frame(d, "Shop").css, was.shop, "and the one on the other tab, in the same change");
  assert.equal(frame(d, "Home, mobile").css, frame(d, "Home").css);

  assert.throws(() => apply(d, [{ op: "removeComponent", component: "Header" }]), /Header is on 2 pages: Home, Shop/);
  assert.throws(() => apply(d, [{ op: "removeFrame", frameId: main.id }]), /last main frame, and Home, Shop use it/);
  assert.throws(() => apply(d, [{ op: "editFrame", frameId: "Shop", ops: [{ op: "add", layer: { use: "Nav" } }] }]), /places "Nav", and there is no such block or component/);
  assert.throws(() => apply(d, [{ op: "editFrame", frameId: main.id, ops: [{ op: "add", layer: { use: "Header" } }] }]), /Header would place itself/);

  // Renamed, the pages keep it: they place it by id.
  d = apply(d, [{ op: "editFrame", frameId: "Shop", ops: [{ op: "add", layer: { use: "Footer" } }] }]);
  assert.equal(frame(d, "Shop").layers.children.at(-1).component, "c2", "a component placed by name is kept by id");
  d = apply(d, [{ op: "updateComponent", component: "Footer", name: "Site footer" }]);
  assert.ok(frames(d).some((f) => f.name === "Site footer, Simple"), "its main frame is renamed with it");
  assert.ok(!frame(d, "Shop").html.includes("data-missing"));

  // A copy of a main frame is a frame of its own.
  d = apply(d, [{ op: "duplicateFrame", frameId: main.id }]);
  assert.equal(frame(d, "Header, Logo left copy").component, undefined);
});

test("detach makes plain layers; swap places another; make turns a layer into a component and leaves it in its place", () => {
  let d = apply(sheet(), [{ op: "copyBlock", block: "call-to-action" }, { op: "addPage", section: "Pages", name: "Home", phone: false, blocks: [{ block: "hero", slots: { headline: "Hello", body: "Words" } }] }]);
  assert.equal(d.components[0].ways.length, 2, "every way of the block, unless it says");
  // Swap to the sheet's copy by name: kept by id.
  d = apply(d, [{ op: "editFrame", frameId: "Home", ops: [{ op: "swap", path: "Hero", component: "Call to action", way: "Card" }] }]);
  assert.deepEqual([frame(d, "Home").layers.children[0].component, frame(d, "Home").layers.children[0].way], ["c1", "Card"]);
  assert.throws(() => apply(d, [{ op: "editFrame", frameId: "Home", ops: [{ op: "swap", path: "Hero", component: "Nope" }] }]), /no block or component "Nope"/);
  d = apply(d, [{ op: "editFrame", frameId: "Home", ops: [{ op: "swap", path: "Hero", component: "block:hero" }] }]);

  d = apply(d, [{ op: "editFrame", frameId: "Home", ops: [{ op: "detach", path: "Hero" }] }]);
  const plain = frame(d, "Home").layers.children[0];
  assert.equal(plain.type, "stack");
  assert.equal(plain.name, "Hero");
  assert.equal(findLayer(plain, "Words/Headline").layer.text, "Hello", "its slots' words are its own now");
  assert.ok(JSON.stringify(plain).indexOf('"slot"') < 0, "and nothing in it is a slot");
  assert.ok(!frame(d, "Home").html.includes("data-empty"), "an empty slot detached is an empty layer, not a dashed box");

  assert.throws(() => apply(d, [{ op: "makeComponent", frameId: "Home", path: "", name: "X" }]), /not the whole page/);
  d = apply(d, [{ op: "makeComponent", frameId: "Home", path: "Hero", name: "Big hero", slots: ["Words/Headline", "Words/Body"] }]);
  const c = d.components.find((x) => x.name === "Big hero");
  const placed = frame(d, "Home").layers.children[0];
  assert.deepEqual([placed.type, placed.component, placed.name], ["use", c.id, "Hero"]);
  assert.deepEqual(placed.slots, { headline: "Hello", body: "Words" }, "the page keeps its words, as slots");
  assert.match(frame(d, "Home").html, /Hello/);
  const mf = frames(d).find((f) => f.component === c.id);
  assert.equal(findLayer(mf.layers, "Words/Headline").layer.slot, "headline");
  assert.throws(() => apply(d, [{ op: "makeComponent", frameId: "Home", path: "Hero", name: "Again" }]), /component already/);
});

test("a code component: written with slots, changed by find and replace, each find there once", () => {
  let d = apply(sheet(), [{ op: "addComponent", name: "Panel", html: '<div class="p"><h2 data-slot="title"></h2><p class="b">Hi</p></div>', css: ".p{padding:var(--space-6)}.b{color:var(--color-text)}" }]);
  const c = d.components[0];
  assert.equal(frames(d).find((f) => f.component === c.id).width, 1440);
  assert.throws(() => apply(d, [{ op: "addComponent", name: "panel", html: "<p>x</p>" }]), /called panel already|called Panel already/i);
  assert.throws(() => apply(d, [{ op: "updateComponent", component: "Panel", replace: [{ find: "zzz", with: "y" }] }]), /"zzz" is not in Panel's html/);
  assert.throws(() => apply(d, [{ op: "updateComponent", component: "Panel", replace: [{ find: "p", with: "y" }] }]), /3 times, on line 1/);
  assert.throws(() => apply(d, [{ op: "updateComponent", component: "Panel", replace: [{ find: "<p class=\"b\">Hi</p>", with: "<script>x</script>" }] }]), DesignProblem);
  d = apply(d, [{ op: "updateComponent", component: "Panel", replace: [{ find: "Hi", with: "Hello" }, { find: "var(--space-6)", with: "var(--space-8)", in: "css" }] }]);
  d = apply(d, [{ op: "addPage", section: "Pages", name: "Home", phone: false, layers: [{ use: "Panel", slots: { title: "Sale" } }] }]);
  const html = frame(d, "Home").html, css = frame(d, "Home").css;
  assert.match(html, /Hello/);
  assert.match(html, /Sale/);
  assert.match(css, /\.kc_c1 \.p\{padding:var\(--space-8\)\}/);
  assert.throws(() => apply(d, [{ op: "updateComponent", component: "Panel", replace: [{ find: "x", with: "y" }], removeWay: "Default" }]));
  assert.throws(() => apply(d, [{ op: "removeComponent", component: "Panel" }]), /Panel is on a page: Home/);
  d = apply(d, [{ op: "removeFrame", frameId: "Home" }, { op: "removeComponent", component: "Panel" }]);
  assert.deepEqual(d.components, []);
  assert.ok(!frames(d).some((f) => f.component), "its main frames go with it");
});

test("a component's choices set its layers' properties, checked; ways can be added and taken away", () => {
  let d = apply(sheet(), [{ op: "copyBlock", block: "call-to-action", ways: ["Band"], name: "CTA" }]);
  assert.throws(() => apply(d, [{ op: "updateComponent", component: "CTA", props: [{ name: "Tone", options: ["Calm", "Loud"], sets: [{ path: "", prop: "fill", values: { Loud: "purple-ish" } }] }] }]), /CTA, Tone/);
  d = apply(d, [{ op: "updateComponent", component: "CTA", props: [{ name: "Tone", options: ["Calm", "Loud"], default: "Calm", sets: [{ path: "", prop: "fill", values: { Calm: "neutral", Loud: "primary" } }] }] }]);
  d = apply(d, [{ op: "addPage", section: "Pages", name: "A", phone: false, layers: [{ use: "CTA", props: { tone: "loud" } }] }, { op: "addPage", section: "Pages", name: "B", phone: false, layers: [{ use: "CTA" }] }]);
  assert.notEqual(frame(d, "A").css.replace(/k[0-9a-z_]+/g, ""), frame(d, "B").css.replace(/k[0-9a-z_]+/g, ""), "a choice changes how it is drawn");
  d = apply(d, [{ op: "updateComponent", component: "CTA", addWay: { name: "Quiet" } }]);
  assert.deepEqual(d.components[0].ways.map((w) => w.name), ["Band", "Quiet"]);
  d = apply(d, [{ op: "editFrame", frameId: "A", ops: [{ op: "swap", path: "CTA", component: "CTA", way: "Quiet" }] }]);
  assert.throws(() => apply(d, [{ op: "updateComponent", component: "CTA", removeWay: "Quiet" }]), /A uses CTA's Quiet/);
  d = apply(d, [{ op: "updateComponent", component: "CTA", removeWay: "Band" }]);
  assert.deepEqual(d.components[0].ways.map((w) => w.name), ["Quiet"]);
  assert.throws(() => apply(d, [{ op: "updateComponent", component: "CTA", removeWay: "Quiet" }]), /only way/);
});

test("a component says what it says once, for every page that does not say otherwise", () => {
  let d = apply(sheet(), [{ op: "copyBlock", block: "header", ways: ["Logo left"] }, { op: "addPage", section: "Pages", name: "Home", phone: false, blocks: [{ block: "stats" }] }, { op: "addPage", section: "Pages", name: "Shop", phone: false, blocks: [{ block: "stats" }] }]);
  d = apply(d, [{ op: "updateComponent", component: "Header", slots: { links: [{ label: "Shop", link: "/shop" }, { label: "About", link: "/about" }], logo: { src: "yarn:logo", alt: "Northwind" } } }]);
  const main = frames(d).find((f) => f.component === "c1");
  const links = findLayer(main.layers, "Links").layer;
  assert.deepEqual(links.children.map((c) => [c.name, c.link, c.children[0].text]), [["Link", "/shop", "Shop"], ["Link 2", "/about", "About"]]);
  assert.equal(links.slot, "links", "it is still a slot");
  assert.ok(links.children.every((c) => /^[0-9a-z]+$/.test(c.id)), "each item has an id of its own");
  assert.equal(new Set(JSON.stringify(main.layers).match(/"id":"[^"]+"/g)).size, JSON.stringify(main.layers).match(/"id":"[^"]+"/g).length, "no id twice");
  assert.match(frame(d, "Home").html, /href="\/about"/, "a page that says nothing says the component's");
  assert.ok(!checkLayers(frame(d, "Home").layers, FALLBACK_SWATCH, { components: componentFinder(d.sections, d.components) }).some((x) => /Header/.test(x.path)), "and has nothing to fix in it");
  d = apply(d, [{ op: "editFrame", frameId: "Shop", ops: [{ op: "slots", path: "Header", slots: { links: ["Back to the shop"] } }] }]);
  assert.match(frame(d, "Shop").html, /Back to the shop/);
  assert.doesNotMatch(frame(d, "Shop").html, /About/, "a page that gives a list gives all of it");
  assert.throws(() => apply(d, [{ op: "updateComponent", component: "Header", slots: { links: "x" }, way: "Centred" }]), /no way "Centred"/);
});

test("a page copied to another sheet keeps that sheet's components as plain layers; blocks stay placed", () => {
  const d = apply(sheet(), [{ op: "copyBlock", block: "header", ways: ["Logo left"] }, { op: "addPage", section: "Pages", name: "Home", phone: false, blocks: [{ block: "stats" }] }]);
  const page = frame(d, "Home").layers;
  const out = detachOwn(page, componentFinder(d.sections, d.components));
  assert.deepEqual(out.children.map((l) => [l.type, l.name]), [["stack", "Header"], ["use", "Stats"]]);
});

test("the store keeps components, one change to a component is one version, and Undo takes it back", () => {
  const store = openStore(join(mkdtempSync(join(tmpdir(), "knitted-comp-")), "k.db"));
  const p = store.createProject({ name: "Northwind Coffee" });
  const d = createDesign(store, p.id, { name: "Site", start: "blank" });
  const one = changeDesign(store, d.id, [{ op: "copyBlock", block: "header", ways: ["Logo left"] }, { op: "addSection", name: "Pages" }, { op: "addPage", section: "Pages", name: "Home", blocks: [{ block: "hero" }] }], "model");
  assert.deepEqual(one.components.map((c) => c.name), ["Header"]);
  assert.deepEqual(one.made.components, ["c1"]);
  const main = frames(one).find((f) => f.component === "c1");
  const before = frame(one, "Home").css;
  const two = changeDesign(store, d.id, [{ op: "editFrame", frameId: main.id, ops: [{ op: "set", path: "", fill: "text" }] }], "model");
  assert.equal(two.version, one.version + 1);
  assert.notEqual(frame(two, "Home").css, before);
  assert.equal(frame(getDesign(store, d.id), "Home").css, frame(two, "Home").css, "kept");
  const back = undoDesign(store, d.id);
  assert.equal(frame(back, "Home").css, before, "one Undo takes the page back with its component");
  assert.deepEqual(back.components.map((c) => c.name), ["Header"]);
});

test("a page put to use hides what it left empty", () => {
  assert.equal(EMPTY_HIDE, "[data-empty]{display:none!important}");
  const out = editLayers(use({ type: "stack", dir: "column", name: "P", children: [{ use: "block:hero" }] }), [{ op: "slots", path: "Hero", slots: { headline: "Hi" } }], { components: find });
  assert.deepEqual(out.root.children[0].slots, { headline: "Hi" });
  const cleared = editLayers(out.root, [{ op: "slots", path: "Hero", slots: { headline: null } }], { components: find });
  assert.equal(cleared.root.children[0].slots, undefined);
});
