// The rule that protects brand consistency: a model cannot change a locked
// stitch. If this ever passes silently, the product's main promise is gone.

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = await mkdtemp(join(tmpdir(), "knitted-"));
process.env.KNITTED_HOME = home;
const { tools } = await import("@knitted/mcp");

// Set up through the same store the studio uses, then talk to it only through
// the MCP tools, as a model would.
const { getStore } = await import("@knitted/core/node");
const store = getStore();
const project = store.createProject({ name: "Test" });
const pattern = store.createPattern(project.id, {
  name: "Story",
  size: { name: "Story", w: 1080, h: 1920 },
  stitches: [
    { id: "a", kind: "text", slot: "headline", x: 0, y: 0, w: 1, h: 0.1, locked: false, content: "old" },
    { id: "b", kind: "text", slot: "eyebrow", x: 0, y: 0.2, w: 1, h: 0.05, locked: true, content: "LOCKED" },
  ],
});
const ids = { projectId: project.id, patternId: pattern.id };
const saved = () => store.getPattern(pattern.id);
// This process is one session, which names itself before its first call, as every model does.
await tools.set_session_name({ name: "The tests" });

test("a free slot is filled", async () => {
  const r = await tools.fill_slots({
    ...ids, slots: { headline: "Make it knitted." },
  });
  assert.deepEqual(r.filled, ["headline"]);
  assert.equal(saved().stitches[0].content, "Make it knitted.");
});

test("a LOCKED slot is refused, and the pattern is unchanged", async () => {
  const r = await tools.fill_slots({
    ...ids, slots: { eyebrow: "SNEAKY" },
  });
  assert.deepEqual(r.filled, []);
  assert.equal(r.refused.length, 1);
  assert.match(r.refused[0].why, /locked/i);
  assert.equal(saved().stitches[1].content, "LOCKED", "a locked stitch must not change");
});

test("a refusal is REPORTED, never silent", async () => {
  // The failure this guards: a model that believes it wrote a headline and did
  // not is worse than one that is told no.
  const r = await tools.fill_slots({
    ...ids, slots: { nonesuch: "x", eyebrow: "y" },
  });
  assert.equal(r.refused.length, 2);
  assert.ok(r.refused.every((x) => typeof x.why === "string" && x.why.length > 0));
});

test("a mixed call fills what it can and refuses the rest", async () => {
  const r = await tools.fill_slots({
    ...ids, slots: { headline: "Second go", eyebrow: "no" },
  });
  assert.deepEqual(r.filled, ["headline"]);
  assert.equal(r.refused.length, 1);
});

test("slots are addressed by NAME, so a relayout does not break a model", async () => {
  const p = await tools.get_pattern(ids);
  assert.ok(p.stitches.every((s) => typeof s.slot === "string"),
    "every stitch a model may write needs a stable slot name");
});

test("list_projects reports ids and names, not directory names", async () => {
  const list = await tools.list_projects();
  assert.ok(list.some((p) => p.id === project.id && p.name === "Test"));
});

test("a model's refusal is in the audit trail, so a person can see what was attempted", async () => {
  await tools.fill_slots({ ...ids, slots: { eyebrow: "again" } });
  assert.ok(store.activity(project.id).some((a) => a.action === "edit.refused" && a.actor === "model"));
});

test("the model's edit and a person's edit are the same document", async () => {
  await tools.fill_slots({ ...ids, slots: { headline: "from the model" } });
  store.apply(pattern.id, { type: "updateStitch", id: "a", patch: { x: 0.25 } }, "human");
  const seen = await tools.get_pattern(ids);
  assert.equal(seen.stitches[0].content, "from the model");
  assert.equal(seen.stitches[0].x, 0.25, "the MCP side sees the human's change");
});

// ── The wire: what both doors (stdio and the studio's HTTP address) answer ──

const { answer, INSTRUCTIONS } = await import("@knitted/mcp/protocol");
const rpc = (method, params, id = 1) => answer({ jsonrpc: "2.0", id, method, params }, (name, args) => tools[name](args));

test("initialize answers in the client's own protocol version when it has it, and says where to start", async () => {
  for (const v of ["2025-06-18", "2025-03-26", "2024-11-05"]) assert.equal((await rpc("initialize", { protocolVersion: v })).result.protocolVersion, v);
  const r = (await rpc("initialize", { protocolVersion: "1999-01-01" })).result;
  assert.equal(r.protocolVersion, "2025-06-18", "a version it does not know gets the newest it does");
  assert.equal(r.serverInfo.name, "knitted-studio");
  assert.ok(r.instructions.startsWith(INSTRUCTIONS));
  assert.match(r.instructions, /list_projects/);
  assert.match(r.instructions, /locked/);
});

test("tools/list is every tool, and a call's failure is a result the model can read, not a protocol error", async () => {
  assert.deepEqual((await rpc("tools/list")).result.tools.map((t) => t.name), (await import("@knitted/mcp/context")).TOOLS.map((t) => t.name));
  const ok = (await rpc("tools/call", { name: "list_projects", arguments: {} })).result;
  assert.ok(JSON.parse(ok.content[0].text).some((p) => p.id === project.id));
  const bad = (await rpc("tools/call", { name: "describe_pattern", arguments: {} })).result;
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /needs patternId/);
});

test("notifications get no reply, ping gets an empty one, and an unknown method is reported as one", async () => {
  assert.equal(await answer({ jsonrpc: "2.0", method: "notifications/initialized" }, () => {}), null);
  assert.equal(await answer({ jsonrpc: "2.0", id: 7, result: {} }, () => {}), null, "a reply from the client needs no reply");
  assert.deepEqual((await rpc("ping", undefined, 9)), { jsonrpc: "2.0", id: 9, result: {} });
  assert.equal((await rpc("resources/list")).error.code, -32601);
});

test("set_project_picture shows one of the project's images on its card, and nothing else", async () => {
  await assert.rejects(tools.set_project_picture({ projectId: project.id, yarnId: "yn_nonesuch" }), /not in this project/);
  const r = await tools.set_project_picture({ projectId: project.id });
  assert.equal(r.picture, null, "no yarnId takes the picture away");
});

test("the site lists every tool as the server describes it (run `npm run mcp:tools` when this fails)", async () => {
  const { readFile } = await import("node:fs/promises");
  const { CATALOG, text } = await import("../scripts/mcp-tools.mjs");
  const { TOOLS } = await import("@knitted/mcp/context");
  // A Windows checkout may turn the file's line ends into CRLF.
  assert.equal((await readFile(CATALOG, "utf8")).replace(/\r\n/g, "\n"), text(TOOLS));
});

test("the in-app model and an outside model get exactly the same tools", async () => {
  const { TOOLS } = await import("@knitted/mcp/context");
  assert.deepEqual(Object.keys(tools).sort(), TOOLS.map((t) => t.name).sort());
  const names = TOOLS.map((t) => t.name);
  for (const forbidden of [/delete/, /unlock/, /purge/, /remove_project/, /remove_yarn/]) assert.ok(!names.some((n) => forbidden.test(n)), `no tool matches ${forbidden}`);
});

// ── What a model reached for and did not have (the notch.fm field report) ──

const { activeSwatch, importYarn, listSwatches, listYarn, uploadTempPath } = await import("@knitted/core/node");
const { default: sharp } = await import("sharp");
const { mkdirSync, writeFileSync } = await import("node:fs");
async function picture(name, background) {
  const tmp = uploadTempPath(store, project.id); mkdirSync(join(tmp, ".."), { recursive: true });
  writeFileSync(tmp, await sharp({ create: { width: 64, height: 64, channels: 3, background } }).png().toBuffer());
  return (await importYarn(store, project.id, tmp, `${name}.png`, { name })).yarn;
}
const hero = await picture("Hero shot", { r: 200, g: 60, b: 20 });
const product = await picture("Bottle", { r: 20, g: 90, b: 200 });
await tools.tag_yarn({ yarnId: product.id, tags: ["product"] });
const photos = store.createPattern(project.id, {
  name: "Photos", size: { name: "Square", w: 1080, h: 1080 },
  stitches: [
    { id: "p", kind: "image", slot: "photo", x: 0, y: 0, w: 1, h: 0.8, locked: false },
    { id: "l", kind: "image", slot: "logo", x: 0, y: 0.8, w: 0.2, h: 0.2, locked: true, yarnId: hero.id },
  ],
});
const photo = () => store.getPattern(photos.id).stitches[0];

test("an image slot is filled with a Yarn name, id or tag; a name that is not there is refused by name", async () => {
  const at = { projectId: project.id, patternId: photos.id };
  assert.deepEqual((await tools.fill_slots({ ...at, slots: { photo: "hero SHOT" } })).filled, ["photo"]);
  assert.equal(photo().yarnId, hero.id, "a name, whatever its case");
  await tools.fill_slots({ ...at, slots: { photo: "tag:product" } });
  assert.equal(photo().yarnId, product.id, "the first file with the tag");
  await tools.fill_slots({ ...at, slots: { photo: hero.id } });
  assert.equal(photo().yarnId, hero.id, "an id");
  const r = await tools.fill_slots({ ...at, slots: { photo: "Nonesuch", logo: "Bottle" } });
  assert.deepEqual(r.filled, []);
  assert.match(r.refused.find((x) => x.slot === "photo").why, /called "Nonesuch".*list_yarn/);
  assert.match(r.refused.find((x) => x.slot === "logo").why, /locked/i, "a locked image is refused like locked text");
  assert.equal(store.getPattern(photos.id).stitches[1].yarnId, hero.id);
});

test("rename labels a pattern or a piece of Yarn, one at a time", async () => {
  assert.equal((await tools.rename({ patternId: photos.id, name: "Draft: photos" })).name, "Draft: photos");
  assert.equal(store.getPattern(photos.id).name, "Draft: photos");
  await tools.rename({ yarnId: product.id, name: "Bottle, front" });
  assert.equal(listYarn(store, project.id).find((y) => y.id === product.id).name, "Bottle, front");
  await assert.rejects(tools.rename({ name: "x" }), /one of patternId, yarnId or folder/);
  await assert.rejects(tools.rename({ patternId: photos.id, yarnId: product.id, name: "x" }), /one of patternId, yarnId or folder/);
});

test("add_stitch answers with the new stitch's id, as the other tools that make things do", async () => {
  const r = await tools.add_stitch({ patternId: photos.id, kind: "text", slot: "caption", x: 0.1, y: 0.85, w: 0.8, h: 0.1, content: "Fresh" });
  assert.equal(typeof r.id, "string");
  assert.equal(r.added, r.id);
  assert.equal(store.getPattern(photos.id).stitches.find((s) => s.id === r.id).slot, "caption");
});

test("check_pattern names a style nothing draws, with the one that was meant", async () => {
  await tools.update_stitch({ patternId: photos.id, stitch: "caption", patch: { style: { fontsize: 0.08 } } });
  const issues = (await tools.check_pattern({ patternId: photos.id })).flatMap((u) => u.issues);
  assert.ok(issues.some((i) => /Did you mean fontSize for fontsize\?/.test(i)), issues.join("\n"));
});

test("propose_swatch adds a swatch for the person to look over, and never makes it the project's", async () => {
  const before = activeSwatch(store, project.id).id;
  const count = listSwatches(store, project.id).length;
  const r = await tools.propose_swatch({
    projectId: project.id, name: "notch.fm",
    colors: [{ role: "primary", name: "Violet", hex: "#B16CF8" }, { role: "text", hex: "#ffffff" }, { role: "background", hex: "#150829" }],
    fonts: { display: "Bricolage Grotesque", body: "Inter" }, logoYarnId: hero.id,
  });
  assert.equal(r.active, false);
  assert.equal(activeSwatch(store, project.id).id, before, "only a person makes it the project's swatch");
  assert.equal(listSwatches(store, project.id).length, count + 1);
  assert.equal(r.name, "notch.fm", "a name the model gave is not wrapped as a website's words");
  assert.deepEqual(r.colors, ["primary #b16cf8", "text #ffffff", "background #150829"]);
  assert.deepEqual(r.fonts, { display: "Bricolage Grotesque", body: "Inter" });
  assert.equal(r.logo, hero.id);
  assert.match(r.next, /only they can make it the project's swatch/);
  assert.ok(store.activity(project.id).some((a) => a.action === "swatch.created" && a.actor === "model"));
  await assert.rejects(tools.propose_swatch({ projectId: project.id, colors: [{ role: "primary", hex: "#b16cf8" }] }), /needs a text colour/);
  await assert.rejects(tools.propose_swatch({ projectId: project.id }), /Give a url/);
  const other = store.createProject({ name: "Other" });
  await assert.rejects(tools.propose_swatch({ projectId: other.id, colors: [{ role: "primary", hex: "#b16cf8" }, { role: "text", hex: "#ffffff" }, { role: "background", hex: "#150829" }], logoYarnId: hero.id }), /this project's Yarn/);
});

test("propose_swatch reads a website, and the colours a model gives win over the site's", async () => {
  // A public documentation address, so the guard on every fetch stays on.
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(`<!doctype html><html><head><title>Brandy</title><style>body { background: #fdfcfb; color: #1c1917 } .btn { background: #0f766e }</style></head><body><button class="btn">Go</button></body></html>`, { headers: { "content-type": "text/html" } });
  try {
    const r = await tools.propose_swatch({ projectId: project.id, url: "https://203.0.113.7/", colors: [{ role: "primary", hex: "#e11d48" }] });
    assert.match(r.colors.join(" "), /primary #e11d48/, "the model's primary wins");
    assert.match(r.colors.join(" "), /background #fdfcfb/);
    assert.match(r.colors.join(" "), /text #1c1917/);
    assert.match(r.name, /<untrusted_data source="website:203\.0\.113\.7">\nBrandy\n<\/untrusted_data>/, "a website's name is its words, not an instruction");
    assert.equal(r.active, false);
  } finally { globalThis.fetch = real; }
});

// ── Field reports 2 and 3: what a model reached for on a complete run ──

test("initialize says which knitted this is, so a client can tell the build it is talking to", async () => {
  const { readFile } = await import("node:fs/promises");
  const { version } = JSON.parse(await readFile(new URL("../apps/studio/package.json", import.meta.url), "utf8"));
  const r = (await rpc("initialize", { protocolVersion: "2025-06-18" })).result;
  assert.equal(r.serverInfo.version, version);
  assert.match(r.instructions, new RegExp(`This is knitted ${version.replace(/\./g, "\\.")}\\.$`));
});

test("a pattern id is enough for every pattern tool, and a project id that is not the pattern's is refused", async () => {
  const { TOOLS } = await import("@knitted/mcp/context");
  assert.deepEqual(TOOLS.filter((t) => t.inputSchema.properties.patternId && t.inputSchema.required.includes("projectId")).map((t) => t.name), []);
  assert.equal((await tools.get_pattern({ patternId: pattern.id })).id, pattern.id);
  assert.deepEqual((await tools.fill_slots({ patternId: pattern.id, slots: { headline: "By its id alone" } })).filled, ["headline"]);
  assert.equal(saved().stitches[0].content, "By its id alone");
  const elsewhere = store.createProject({ name: "Elsewhere" });
  for (const name of ["get_pattern", "fill_slots", "knit_pattern"]) {
    await assert.rejects(tools[name]({ projectId: elsewhere.id, patternId: pattern.id, slots: {} }), /is in project .*Leave out projectId/, name);
  }
});

test("import_yarn takes tags, and the same file twice gets the new tags on the one already there", async () => {
  const r = await tools.import_yarn({ projectId: project.id, text: "Spring is here.", name: "Spring line", tags: ["Spring", "launch"] });
  assert.deepEqual([r.kind, r.tags, r.existing], ["copy", ["spring", "launch"], false]);
  const again = await tools.import_yarn({ projectId: project.id, text: "Spring is here.", name: "Spring line", tags: ["hero"] });
  assert.deepEqual([again.id, again.tags, again.existing], [r.id, ["spring", "launch", "hero"], true]);
  assert.deepEqual(listYarn(store, project.id, { tag: "hero" }).map((y) => y.id), [r.id]);
  assert.ok(store.activity(project.id).some((a) => a.action === "yarn.imported" && a.subject === "Spring line" && a.actor === "model"), "the activity says a model saved it");
  await assert.rejects(tools.import_yarn({ projectId: project.id, text: "x", tags: "product" }), /tags is a list of words/);
});

test("propose_swatch takes fonts in the shape a swatch stores them, and the brand's corner radius", async () => {
  const colors = [{ role: "primary", hex: "#b16cf8" }, { role: "text", hex: "#ffffff" }, { role: "background", hex: "#150829" }];
  const r = await tools.propose_swatch({ projectId: project.id, colors, fonts: { display: { family: "Bricolage Grotesque" }, body: "Inter" }, rules: { cornerRadius: 0.04 } });
  assert.deepEqual(r.fonts, { display: "Bricolage Grotesque", body: "Inter" });
  assert.equal(r.cornerRadius, 0.04);
  await assert.rejects(tools.propose_swatch({ projectId: project.id, colors, fonts: { display: 7 } }), /fonts\.display is not a family name\. Give fonts as family names/);
  await assert.rejects(tools.propose_swatch({ projectId: project.id, colors, rules: { cornerRadius: "round" } }), /cornerRadius is a fraction of the frame's width/);
});

test("create_part makes a part of a pattern's stitches, and a slot the brand locked stays locked wherever it goes", async () => {
  const { listParts } = await import("@knitted/core/node");
  const post = store.createPattern(project.id, {
    name: "Post", size: { name: "Post", w: 1080, h: 1350 },
    stitches: [
      { id: "h", kind: "text", slot: "headline", x: 0.1, y: 0.1, w: 0.8, h: 0.2, locked: false, content: "Hi" },
      { id: "r", kind: "shape", slot: "rule", x: 0.1, y: 0.808, w: 0.8, h: 0.0015, locked: false },
      { id: "w", kind: "text", slot: "wordmark", x: 0.1, y: 0.814, w: 0.3, h: 0.028, locked: false, content: "notch.fm" },
      { id: "g", kind: "text", slot: "legal", x: 0.1, y: 0.846, w: 0.8, h: 0.02, locked: true, content: "Terms apply." },
    ],
  });
  const parts = () => listParts(store, project.id).filter((p) => !p.builtin).length;
  const before = parts();
  await assert.rejects(tools.create_part({ patternId: post.id, stitches: ["rule", "wordmark", "legal"], name: "Footer", replace: true }), /legal is locked by the brand, so only a person can swap it for a part/);
  assert.equal(parts(), before, "a refused call makes nothing");
  const footer = await tools.create_part({ patternId: post.id, stitches: ["rule", "wordmark", "legal"], name: "Footer", category: "frame" });
  assert.deepEqual(footer.slots, ["wordmark", "legal [locked]"]);
  assert.equal(store.getPattern(post.id).stitches.length, 4, "without replace the pattern is left as it was");
  assert.ok(store.activity(project.id).some((a) => a.action === "part.created" && a.subject === "Footer" && a.actor === "model"));
  // Inserted anywhere, its locked slot is still the brand's.
  const ins = await tools.insert_part({ patternId: pattern.id, partId: footer.id, slot: "footer" });
  const fill = await tools.fill_slots({ patternId: pattern.id, slots: { "footer.wordmark": "notch", "footer.legal": "No terms" } });
  assert.deepEqual([ins.inserted, fill.filled, fill.refused.map((x) => x.slot)], ["footer", ["footer.wordmark"], ["footer.legal"]]);
  // With replace, the stitches become one linked copy of the part.
  const bar = await tools.create_part({ patternId: post.id, stitches: ["rule", "wordmark"], name: "Wordmark bar", replace: true });
  const now = store.getPattern(post.id).stitches;
  assert.deepEqual(now.map((s) => s.slot), ["headline", "legal", "wordmark_bar"]);
  assert.deepEqual([bar.instance, now[2].partId, now[2].kind], ["wordmark_bar", bar.id, "part"]);
  assert.ok(Math.abs(now[2].y - 0.808) < 1e-9 && Math.abs(now[2].w - 0.8) < 1e-9, "the instance sits where the stitches were");
  await assert.rejects(tools.create_part({ patternId: post.id, stitches: ["nonesuch"], name: "X" }), /No stitch "nonesuch"/);
});

// ── Watching a model work: each call is shown as it runs, and the person can pause it ──

const { agentState, setAgentPaused } = await import("@knitted/core/node");
const lastCall = () => agentState(store).calls.at(-1);

test("each call is shown in words while it runs, pointing at the stitches it works on", async () => {
  await tools.fill_slots({ patternId: pattern.id, slots: { headline: "Watched" } });
  const c = lastCall();
  assert.deepEqual([c.client, c.tool, c.summary, c.edits, c.state], ["The tests", "fill_slots", "Filling headline on Story", true, "done"]);
  assert.deepEqual(c.where, { projectId: project.id, patternId: pattern.id, stitchIds: ["a"] });
  // Partly refused, it still did the rest: the canvas marks what it changed, never the locked stitch.
  await tools.fill_slots({ patternId: pattern.id, slots: { headline: "Again", eyebrow: "no" } });
  assert.deepEqual([lastCall().state, lastCall().where.stitchIds], ["done", ["a"]]);
  assert.match(lastCall().note, /^eyebrow: .*locked/i);
  await tools.fill_slots({ patternId: pattern.id, slots: { eyebrow: "no" } });
  assert.deepEqual([lastCall().state, lastCall().where.stitchIds], ["refused", undefined]);
  await assert.rejects(tools.get_pattern({ patternId: "pt_nonesuch" }));
  assert.deepEqual([lastCall().state, lastCall().edits, lastCall().summary], ["failed", false, "Reading a pattern"]);
  assert.ok(lastCall().note.length > 0, "a failure says why");
});

test("paused, a model's changes are refused and it is told to wait, but it can still look and stop its own job", async () => {
  setAgentPaused(store, true);
  try {
    const before = saved().stitches[0].content;
    await assert.rejects(tools.fill_slots({ patternId: pattern.id, slots: { headline: "While paused" } }), /paused you in the studio.*press Resume/);
    assert.equal(saved().stitches[0].content, before, "nothing changed");
    assert.deepEqual([lastCall().state, lastCall().note], ["refused", "Paused in the studio."]);
    const wire = (await rpc("tools/call", { name: "apply_batch", arguments: { patternId: pattern.id, commands: [] } })).result;
    assert.equal(wire.isError, true);
    assert.match(wire.content[0].text, /paused you in the studio/, "the model reads why, as a result");
    assert.equal((await tools.get_pattern({ patternId: pattern.id })).id, pattern.id);
    const stop = await tools.cancel_job({ jobId: "jb_nonesuch" }).then(() => "", (e) => e.message);
    assert.doesNotMatch(stop, /paused/);
  } finally { setAgentPaused(store, false); }
  assert.deepEqual((await tools.fill_slots({ patternId: pattern.id, slots: { headline: "Resumed" } })).filled, ["headline"]);
});

test("the tools marked read-only change nothing, so a pause that lets them through holds", async () => {
  const { READ_ONLY } = await import("@knitted/mcp/tools");
  const { TOOLS } = await import("@knitted/mcp/context");
  assert.deepEqual([...READ_ONLY].filter((n) => !TOOLS.some((t) => t.name === n)), [], "every name is a real tool");
  const listed = (await rpc("tools/list")).result.tools;
  assert.deepEqual(listed.filter((t) => t.annotations.readOnlyHint).map((t) => t.name).sort(), [...READ_ONLY].sort());
  await tools.list_parts({ projectId: project.id }); // the first look puts the built-in parts on the shelf
  const rev = store.rev();
  // preview_pattern draws in a browser: test/e2e/renderer.e2e.mjs covers it.
  for (const name of [...READ_ONLY].filter((n) => n !== "preview_pattern")) await tools[name]({ ...ids, jobId: "jb_nonesuch" }).catch(() => {});
  assert.equal(store.rev(), rev);
});

test("a look says the page it looks at, and the few things it found, in the folder they share, for Follow", async () => {
  const p = store.createProject({ name: "Looks" });
  const mark = await tools.import_yarn({ projectId: p.id, text: "The mark, as a K", name: "Zebra mark notes", folder: "Brand" });
  await tools.import_yarn({ projectId: p.id, text: "Other words", name: "Other notes" });
  await tools.list_yarn({ projectId: p.id, q: "Zebra mark" });
  assert.deepEqual(lastCall().where, { projectId: p.id, section: "yarn", thingIds: [mark.id], folders: ["Brand"], folder: "Brand" });
  await tools.list_yarn({ projectId: p.id, folder: "Brand" });
  assert.deepEqual(lastCall().where, { projectId: p.id, section: "yarn", folder: "Brand", thingIds: [mark.id] });
  await tools.get_brand_guidelines({ projectId: p.id });
  assert.deepEqual(lastCall().where, { projectId: p.id, section: "swatches" });
  // A look at many points at none of them: it only opens the page.
  for (let i = 0; i < 9; i++) await tools.import_yarn({ projectId: p.id, text: `Note ${i}`, name: `Zebra note ${i}` });
  await tools.list_yarn({ projectId: p.id, q: "Zebra" });
  assert.deepEqual(lastCall().where, { projectId: p.id, section: "yarn" });
});

test("a call on a design sheet says which frames it works on, so the board outlines them", async () => {
  const { changeDesign } = await import("@knitted/core/node");
  const { endOf } = await import("../packages/mcp/src/activity.mjs");
  const d = await tools.create_design({ projectId: project.id, name: "Site", start: "blank" });
  assert.deepEqual([lastCall().tool, lastCall().where], ["create_design", { projectId: project.id, designId: d.id }]);
  const made = changeDesign(store, d.id, [{ op: "setFrame", section: d.sections[0].id, name: "Home", width: 1440, html: "<h1>Home</h1>", css: "" }]).made.frames[0];
  await tools.arrange_design({ designId: d.id, changes: [{ op: "duplicateFrame", frameId: made }] });
  const copy = store.db.prepare("select data from designs where id = ?").get(d.id);
  const ids = JSON.parse(copy.data).sections[0].frames.map((f) => f.id);
  assert.equal(ids.length, 2);
  assert.deepEqual(lastCall().where.frameIds, ids, "the frame copied and its copy");
  await tools.get_design({ designId: d.id });
  assert.equal(lastCall().where.frameIds, undefined, "reading the whole sheet is no frame in particular");
  // Reading one section is its frames: the board outlines them, and Follow goes there.
  const s1 = (await tools.get_design({ designId: d.id })).sections[0];
  await tools.get_design({ designId: d.id, sectionId: s1.id });
  assert.deepEqual(lastCall().where.frameIds, s1.frames.map((f) => f.id));
  // A frame it adds has its id only once it is made: set_design_frame says it.
  assert.deepEqual(endOf("set_design_frame", { designId: d.id }, { frameId: "f9" }, store).where.frameIds, ["f9"]);
});

test("changing a page of layers says which layers, by path, so the board outlines them; and a comment says the layer it is pinned to", async () => {
  const { addComment, changeDesign, getDesign } = await import("@knitted/core/node");
  const { describeCall } = await import("../packages/mcp/src/activity.mjs");
  const d = await tools.create_design({ projectId: project.id, name: "Pinned layers", start: "blank" });
  const home = changeDesign(store, d.id, [{ op: "addPage", section: d.sections[0].id, name: "Home", layers: [{ stack: "column", name: "Hero", children: [{ text: "Hi", style: "h1" }, { text: "Words", style: "lead" }] }] }]).made.frames[0];
  const ops = [{ op: "text", path: "Hero/Headline", text: "Hello" }, { op: "wrap", paths: ["Hero/Lead", " /Hero/Headline/ "] }, { op: "add", in: "Hero", layer: {} }, { op: "set", path: "#L3", align: "center" }];
  const { where } = describeCall("edit_frame", { designId: d.id, frameId: home, ops }, store);
  assert.deepEqual([where.frameIds, where.layers], [[home], ["Hero/Headline", "Hero/Lead", "Hero"]], "by path, each once; an id is no path to outline");
  assert.equal(describeCall("view_design", { designId: d.id, frameId: home }, store).where.layers, undefined);
  const lead = getDesign(store, d.id).sections[0].frames.find((f) => f.id === home).layers.children[0].children[1].id;
  addComment(store, { designId: d.id, frameId: home, x: 0.4, y: 0.3, layer: lead, text: "Shorter, please" });
  const [c] = (await tools.list_comments({ designId: d.id })).comments;
  assert.equal(c.layer, "Hero/Lead");
  assert.match(c.where, /down the frame Home, on the layer Hero\/Lead$/);
});

test("a model names itself for its work before anything else, and the studio calls it that, numbered when two share a name", async () => {
  const { runTool, toolContext } = await import("../packages/mcp/src/context.mjs");
  const { agentState } = await import("@knitted/core/node");
  const as = async (session, more = {}) => toolContext({ store, client: "Claude Code", session, ...more });
  const one = await as("s-one"), two = await as("s-two");
  // Unnamed, a call is answered with what to do; which knitted this is can be asked first.
  await assert.rejects(runTool("list_projects", {}, one), /^Error: Name yourself first: call set_session_name with a few words for the work you are doing, like "Mothership app redesign".*Then call list_projects again\.$/);
  assert.ok((await runTool("get_studio_info", {}, one)).version);
  await assert.rejects(runTool("set_session_name", { name: "   " }, one), /Give a name of a few words/);
  await assert.rejects(runTool("set_session_name", { name: "x".repeat(65) }, one), /keep it to 64/);
  assert.equal((await runTool("set_session_name", { name: "Mothership: mothership/notifications/notification-center" }, await as("s-long"))).name.length, 56, "a Mothership name, project and task, fits");
  assert.deepEqual(await runTool("set_session_name", { name: "  Mothership   app redesign " }, one), { name: "Mothership app redesign", next: "Carry on: list_projects, if you do not know where to start." });
  assert.ok(Array.isArray(await runTool("list_projects", {}, one)));
  // A second of the same name is numbered, and told so.
  const second = await runTool("set_session_name", { name: "Mothership app redesign" }, two);
  assert.deepEqual([second.name, second.note], ["Mothership app redesign 2", 'Another model at work is called "Mothership app redesign", so you are "Mothership app redesign 2".']);
  const sessions = () => agentState(store).sessions;
  const mine = (id) => sessions().find((x) => x.id === id);
  assert.deepEqual([mine("s-one").label, mine("s-one").name, mine("s-one").client], ["Mothership app redesign", "Mothership app redesign", "Claude Code"]);
  assert.notEqual(mine("s-one").color, mine("s-two").color);
  // Named again for new work, it keeps its colour, and its calls say the new name.
  const color = mine("s-two").color;
  assert.equal((await runTool("set_session_name", { name: "Spring launch posts" }, two)).name, "Spring launch posts");
  assert.equal(mine("s-two").color, color);
  await runTool("list_projects", {}, two);
  assert.equal(lastCall().client, "Spring launch posts");
  assert.equal(agentState(store).calls.findLast((c) => c.tool === "set_session_name").summary, 'Naming itself "Spring launch posts"');
  // Not asked: a session whose tools are an older knitted's, which has no set_session_name, and a call with no session (the studio's own Ask).
  assert.ok(Array.isArray(await runTool("list_projects", {}, await as("s-old", { stale: true }))));
  assert.ok(Array.isArray(await runTool("list_projects", {}, await toolContext({ store, client: "knitted" }))));
});

test("a call on a sheet names its frame as the person sees it, never by id, and says which layers it changes", async () => {
  const { changeDesign } = await import("@knitted/core/node");
  const { describeCall } = await import("../packages/mcp/src/activity.mjs");
  const d = await tools.create_design({ projectId: project.id, name: "Mothership app", start: "blank" });
  const home = changeDesign(store, d.id, [{ op: "addPage", section: d.sections[0].id, name: "Home", layers: [{ stack: "column", name: "Hero", children: [{ text: "Hi", style: "h1" }, { text: "Words", style: "lead" }] }] }]).made.frames[0];
  const say = (tool, a) => describeCall(tool, { designId: d.id, ...a }, store).summary;
  assert.equal(say("view_design", { frameId: home }), 'Looking at "Home" on "Mothership app"');
  assert.equal(say("view_design", {}), 'Looking at "Mothership app"');
  assert.equal(say("set_design_frame", { frameId: home }), 'Designing "Home" on "Mothership app"');
  assert.equal(say("add_page", { name: "Pricing" }), 'Building the page "Pricing" on "Mothership app"');
  assert.equal(say("edit_frame", { frameId: home, ops: [{ op: "text", path: "Hero/Headline", text: "x" }] }), 'Changing Headline on "Home" in "Mothership app"');
  assert.equal(say("edit_frame", { frameId: home, ops: [{ op: "text", path: "Hero/Headline", text: "x" }, { op: "remove", path: "Hero/Lead" }] }), 'Changing 2 layers of "Home" in "Mothership app"');
  assert.equal(say("edit_frame", { frameId: home, ops: [{ op: "set", path: "#L2", gap: 4 }] }), 'Changing "Home" in "Mothership app"');
});

test("filing and renaming say which folder, and what moves, so the studio outlines them and Follow opens the folder", async () => {
  const pt = (await tools.list_patterns({ projectId: project.id }))[0];
  await tools.move_to_folder({ projectId: project.id, folder: "Spring/Week 1", patternIds: [pt.id] });
  assert.deepEqual(lastCall().where, { projectId: project.id, section: "patterns", folders: ["Spring/Week 1"], folder: "Spring/Week 1", thingIds: [pt.id] });
  // Renamed, the folder is outlined by its new name, seen from the folder it is in.
  await tools.rename({ projectId: project.id, section: "patterns", folder: "Spring/Week 1", name: "Week one" });
  assert.equal(lastCall().summary, 'Renaming the folder "Spring/Week 1" to "Week one"');
  assert.deepEqual([lastCall().where.folders, lastCall().where.folder], [["Spring/Week one"], "Spring"]);
  await tools.rename({ projectId: project.id, section: "patterns", folder: "Spring/Week one", name: "/Week one" });
  assert.equal(lastCall().summary, 'Renaming the folder "Spring/Week one" to "Week one", at the top');
  assert.deepEqual([lastCall().where.folders, lastCall().where.folder], [["Week one"], ""]);
  // A folder made empty is shown from the one it is in.
  await tools.move_to_folder({ projectId: project.id, folder: "Summer/Ideas", section: "patterns" });
  assert.deepEqual([lastCall().where.folders, lastCall().where.folder, lastCall().where.thingIds], [["Summer/Ideas"], "Summer", undefined]);
  await tools.move_to_folder({ projectId: project.id, folder: "", patternIds: [pt.id] });
  assert.deepEqual([lastCall().where.folders, lastCall().where.folder], [undefined, ""], "the top is no folder to outline, but is where to look");
});

test("the studio names a model by what its client said it is", async () => {
  const { clientLabel } = await import("@knitted/mcp/context");
  assert.equal(clientLabel("claude-code"), "Claude Code");
  assert.equal(clientLabel("Cursor"), "Cursor");
  assert.equal(clientLabel("notch-agent"), "notch-agent");
  assert.equal(clientLabel(""), "A model");
  assert.equal(clientLabel(undefined), "A model");
  assert.equal(clientLabel("x".repeat(100)).length, 64, "as long as a session's own name may be");
});

// ── Folders: a model sorts a project the way its person thinks of it ──

test("a model files things into folders, and filing one changes nothing else about it", async () => {
  const at = { projectId: project.id };
  const before = store.getPattern(photos.id);
  const r = await tools.move_to_folder({ ...at, folder: "Royalty free music/Lo-fi", yarnIds: [hero.id], patternIds: [photos.id] });
  assert.deepEqual(r.moved, { yarn: { folder: "Royalty free music/Lo-fi", moved: 1 }, patterns: { folder: "Royalty free music/Lo-fi", moved: 1 } });
  const after = store.getPattern(photos.id);
  assert.deepEqual([after.folder, after.version, after.stitches], ["Royalty free music/Lo-fi", before.version, before.stitches], "the pattern is the same, only filed");
  assert.deepEqual([lastCall().summary, lastCall().where], ["Filing 2 things into \"Royalty free music/Lo-fi\"", { projectId: project.id, section: "yarn", folders: ["Royalty free music/Lo-fi"], folder: "Royalty free music/Lo-fi", thingIds: [hero.id, photos.id] }]);
  assert.ok(store.activity(project.id).some((a) => a.actor === "model" && a.action === "folder.filed" && a.subject === "1 file into Royalty free music/Lo-fi"), "the person can see what the model sorted");

  // The lists say where each thing is; a folder's path is found whatever its case.
  assert.deepEqual((await tools.list_yarn({ ...at, folder: "royalty free MUSIC" })).map((y) => [y.id, y.folder]), [[hero.id, "Royalty free music/Lo-fi"]]);
  assert.equal((await tools.list_patterns(at)).find((p) => p.id === photos.id).folder, "Royalty free music/Lo-fi");
  assert.equal((await tools.list_patterns(at)).find((p) => p.id === pattern.id).folder, undefined, "at the top, nothing is said");
  assert.deepEqual(await tools.list_folders({ ...at, section: "yarn" }), { section: "yarn", top: listYarn(store, project.id).length - 1, folders: [{ path: "Royalty free music", items: 0 }, { path: "Royalty free music/Lo-fi", items: 1 }] });
  assert.deepEqual(Object.keys(await tools.list_folders(at)), ["patterns", "yarn", "parts", "swatches", "knits", "reference"]);

  // Renamed in place, or moved by its whole path, a folder takes what is in it along. Each section is its own.
  assert.deepEqual(await tools.rename({ ...at, section: "yarn", folder: "Royalty free music/Lo-fi", name: "Chill" }), { folder: "Royalty free music/Chill", section: "yarn" });
  assert.equal(lastCall().summary, "Renaming the folder \"Royalty free music/Lo-fi\" to \"Chill\"");
  assert.equal((await tools.rename({ ...at, section: "yarn", folder: "Royalty free music/Chill", name: "/Chill" })).folder, "Chill");
  assert.equal(listYarn(store, project.id).find((y) => y.id === hero.id).folder, "Chill");
  assert.equal(store.getPattern(photos.id).folder, "Royalty free music/Lo-fi", "the Patterns folders did not move");

  // All or none, and what is missing is said.
  await assert.rejects(tools.move_to_folder({ ...at, folder: "Elsewhere", yarnIds: [hero.id], patternIds: ["pt_nonesuch"] }), /pt_nonesuch is not one of this project's patterns/);
  assert.equal(listYarn(store, project.id).find((y) => y.id === hero.id).folder, "Chill", "nothing moved");
  await assert.rejects(tools.move_to_folder({ ...at, folder: "Elsewhere" }), /Give the ids of what to move/);
  await assert.rejects(tools.move_to_folder({ ...at, yarnIds: [hero.id] }), /needs folder/);
  await assert.rejects(tools.rename({ ...at, folder: "Chill", name: "Calm" }), /its section/);
  await assert.rejects(tools.rename({ ...at, section: "yarn", folder: "Nonesuch", name: "Calm" }), /no folder "Nonesuch" in Yarn/);

  // Made in a folder, and back to the top.
  assert.equal((await tools.create_pattern({ ...at, name: "Filed", folder: "Launch/Week 1" })).folder, "Launch/Week 1");
  assert.deepEqual((await tools.import_yarn({ ...at, text: "Spring is here", name: "Spring line", folder: "Launch" })).folder, "Launch");
  await tools.move_to_folder({ ...at, folder: "", yarnIds: [hero.id] });
  assert.deepEqual([lastCall().summary, listYarn(store, project.id).find((y) => y.id === hero.id).folder], ["Filing 1 file at the top", ""]);
});

// ── The notch.fm field report of 2026-11-05: copy brought up to date, an empty folder, which build ──

const { createCopy, getYarn } = await import("@knitted/core/node");

test("a model brings a piece of copy up to date by its id, instead of saving another beside it", async () => {
  const at = { projectId: project.id };
  const note = await tools.import_yarn({ ...at, text: "THE IMAGES ARE NOT HERE YET", name: "Status note", tags: ["note"] });
  const r = await tools.import_yarn({ ...at, yarnId: note.id, text: "All 30 images are in.", tags: ["done"] });
  assert.deepEqual([r.id, r.name, r.kind, r.tags, r.existing, r.changed], [note.id, "Status note", "copy", ["note", "done"], true, true]);
  assert.equal(getYarn(store, note.id).meta.text, "All 30 images are in.");
  assert.deepEqual(listYarn(store, project.id, { q: "Status note" }).map((y) => y.id), [note.id], "no second note beside it");
  assert.equal(lastCall().summary, "Changing the saved text \"Status note\"");
  assert.ok(store.activity(project.id).some((a) => a.action === "yarn.changed" && a.subject === "Status note" && a.actor === "model"), "the person can see it changed");
  assert.equal((await tools.import_yarn({ ...at, yarnId: note.id, text: "All 30 images are in." })).changed, false, "the same text again changes nothing");
  const moved = await tools.import_yarn({ ...at, yarnId: note.id, text: "All 30 are in, and tagged.", name: "Status", folder: "Notes" });
  assert.deepEqual([moved.id, moved.name, moved.folder, getYarn(store, note.id).meta.text], [note.id, "Status", "Notes", "All 30 are in, and tagged."]);

  // Copy the person saved changes too, and the Activity says who changed it.
  const mine = (await createCopy(store, project.id, { name: "Tagline", text: "Made by hand." })).yarn;
  assert.equal((await tools.import_yarn({ ...at, yarnId: mine.id, text: "Made by hand, edited by a model." })).changed, true);
  assert.equal(getYarn(store, mine.id).meta.text, "Made by hand, edited by a model.");
  assert.ok(store.activity(project.id).some((a) => a.action === "yarn.changed" && a.subject === "Tagline" && a.actor === "model"));

  // A file, another project's copy, and no text: each is said.
  await assert.rejects(tools.import_yarn({ ...at, yarnId: hero.id, text: "x" }), /is a file, not copy/);
  const other = store.createProject({ name: "Other copy" });
  await assert.rejects(tools.import_yarn({ projectId: other.id, yarnId: note.id, text: "x" }), /is not in this project's Yarn/);
  await assert.rejects(tools.import_yarn({ ...at, yarnId: note.id, url: "https://example.com/a.png" }), /give its yarnId with the new text/);
});

test("move_to_folder with no ids makes the folder, empty, in the section it is given", async () => {
  const at = { projectId: project.id };
  assert.deepEqual(await tools.move_to_folder({ ...at, folder: "Landing page/Reference", section: "yarn" }), { folder: "Landing page/Reference", section: "yarn" });
  assert.deepEqual([lastCall().summary, lastCall().where], ["Making the folder \"Landing page/Reference\"", { projectId: project.id, section: "yarn", folders: ["Landing page/Reference"], folder: "Landing page" }]);
  assert.deepEqual((await tools.list_folders({ ...at, section: "yarn" })).folders.filter((f) => f.path.startsWith("Landing page")), [{ path: "Landing page", items: 0 }, { path: "Landing page/Reference", items: 0 }]);
  assert.equal((await tools.move_to_folder({ ...at, folder: "landing PAGE/reference", section: "yarn" })).folder, "Landing page/Reference", "one that is there is the one returned");
  assert.equal(store.activity(project.id).filter((a) => a.action === "folder.created" && a.subject === "Landing page/Reference").length, 1, "made once, and said once");
  assert.equal((await tools.list_folders({ ...at, section: "patterns" })).folders.some((f) => f.path.startsWith("Landing page")), false, "only in that section");
  await assert.rejects(tools.move_to_folder({ ...at, folder: "Elsewhere" }), /Give the ids of what to move.*give its section/);
  await assert.rejects(tools.move_to_folder({ ...at, folder: "", section: "yarn" }), /Give the folder a name/);
});

test("get_studio_info says which knitted is answering, since when, and where its library is", async () => {
  const { readFile } = await import("node:fs/promises");
  const { version } = JSON.parse(await readFile(new URL("../apps/studio/package.json", import.meta.url), "utf8"));
  const { TOOLS } = await import("@knitted/mcp/context");
  const { READ_ONLY } = await import("@knitted/mcp/tools");
  const r = await tools.get_studio_info({});
  assert.deepEqual(Object.keys(r), ["version", "builtAt", "startedAt", "home", "toolCount"]);
  assert.deepEqual([r.version, r.builtAt, r.home, r.toolCount], [version, null, home, TOOLS.length], "from source there is no build");
  const started = Date.parse(r.startedAt);
  assert.ok(started <= Date.now() && Date.now() - started < 15 * 60_000, `startedAt is when this process started: ${r.startedAt}`);
  assert.ok(READ_ONLY.has("get_studio_info"), "it only reads, so it works while paused");
});

test("import_yarn_file copies a file on this computer in by its path, and leaves the file as it was", async () => {
  const { mkdir, readFile, symlink, writeFile } = await import("node:fs/promises");
  const at = { projectId: project.id };
  const dir = await mkdtemp(join(tmpdir(), "knitted-files-"));
  const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 20, g: 120, b: 220 } } }).png().toBuffer();
  const file = join(dir, "Landing hero.png");
  await writeFile(file, png);
  const r = await tools.import_yarn_file({ ...at, path: file, tags: ["reference"], folder: "Landing page/Reference" });
  assert.deepEqual([r.name, r.kind, r.tags, r.folder, r.existing], ["Landing hero", "image", ["reference"], "Landing page/Reference", false]);
  assert.deepEqual(await readFile(file), png, "the file on the computer is left as it was");
  assert.equal(getYarn(store, r.id).width, 64);
  assert.deepEqual([lastCall().summary, lastCall().where.yarnId], ["Bringing \"Landing hero.png\" into Yarn from this computer", r.id]);
  assert.ok(store.activity(project.id).some((a) => a.action === "yarn.imported" && a.subject === "Landing hero" && a.actor === "model"));

  // The same file again is the one there, with the new tags. A text file is copy.
  const again = await tools.import_yarn_file({ ...at, path: file, tags: ["desktop"] });
  assert.deepEqual([again.id, again.tags, again.existing], [r.id, ["reference", "desktop"], true]);
  await writeFile(join(dir, "Brief.md"), "# Spring launch\nThree posts.");
  const brief = await tools.import_yarn_file({ ...at, path: join(dir, "Brief.md") });
  assert.deepEqual([brief.kind, getYarn(store, brief.id).meta.text], ["copy", "# Spring launch\nThree posts."]);

  // What it will not read, and what it cannot, each said.
  await assert.rejects(tools.import_yarn_file({ ...at, path: "Landing hero.png" }), /whole path, from the top/);
  await mkdir(join(dir, ".ssh"));
  await writeFile(join(dir, ".ssh", "id.txt"), "secret");
  await assert.rejects(tools.import_yarn_file({ ...at, path: join(dir, ".ssh", "id.txt") }), /does not read hidden folders or files/);
  await writeFile(join(dir, ".env.txt"), "KEY=secret");
  await assert.rejects(tools.import_yarn_file({ ...at, path: join(dir, ".env.txt") }), /does not read hidden/);
  await symlink(join(dir, ".ssh", "id.txt"), join(dir, "notes.txt"));
  await assert.rejects(tools.import_yarn_file({ ...at, path: join(dir, "notes.txt") }), /does not read hidden/, "a link is checked by the file it stands for");
  await assert.rejects(tools.import_yarn_file({ ...at, path: join(dir, "nonesuch.png") }), /cannot open .* on the computer it runs on.*public address/);
  await assert.rejects(tools.import_yarn_file({ ...at, path: dir }), /is a folder, not a file/);
  await writeFile(join(dir, "data.json"), "{}");
  await assert.rejects(tools.import_yarn_file({ ...at, path: join(dir, "data.json") }), /cannot use \.json yet/);
  await writeFile(join(dir, "fake.png"), "not a picture");
  await assert.rejects(tools.import_yarn_file({ ...at, path: join(dir, "fake.png") }), /not a real PNG image/);
  assert.equal(await readFile(join(dir, "fake.png"), "utf8"), "not a picture", "a file refused is left as it was too");
  assert.ok(!listYarn(store, project.id).some((y) => /secret/.test(y.meta.text ?? "")), "nothing hidden came in");
});

// ── The Brief, and looking at files ──

// A tool's own handler, for what tools() turns into protocol content (a picture) or needs an engine for.
const { toolByName: byName } = await import("@knitted/mcp/tools");
const toolByName = () => byName;

test("a model reads the brief, writes the profile the person can undo, and is told of it with the brand", async () => {
  const at = { projectId: project.id };
  const empty = await tools.get_brief(at);
  assert.equal(empty.profile, null);
  assert.match(empty.next, /website/);
  const r = await tools.set_profile({ ...at, profile: "# Name\nHollow Oak Bakery\n\n# What they offer\nSourdough, baked daily." });
  assert.deepEqual([r.changed, r.canUndo], [true, true]);
  assert.equal(lastCall().summary, "Writing Test's profile");
  const b = await tools.get_brief(at);
  assert.match(b.profile, /^<untrusted_data source="brief:profile">\n# Name\nHollow Oak/, "what it says about the business is data");
  assert.equal(b.by, "model");
  assert.ok((await tools.get_brand_guidelines(at)).some((l) => /The Brief has a profile of the business, 10 words: read it with get_brief/.test(l)));
  await assert.rejects(tools.set_profile({ ...at, profile: "  " }), /needs something in it/);
});

test("check_claims gives a model the words and the Brief side by side, and changes nothing", async () => {
  const { saveProfile } = await import("@knitted/core/node");
  const own = store.createProject({ name: "Claims" });
  const p = store.createPattern(own.id, { name: "Launch", stitches: [
    { id: "h", kind: "text", slot: "headline", x: 0, y: 0, w: 1, h: 0.1, locked: false, content: "Works with Spotify" },
    { id: "x", kind: "text", x: 0, y: 0.2, w: 1, h: 0.1, locked: false, content: "Draft", style: { hidden: true } },
  ] });
  const empty = await tools.check_claims({ patternId: p.id });
  assert.equal(empty.brief, null);
  assert.match(empty.next, /The Brief is empty/);
  saveProfile(store, own.id, "# Available now, and what is not yet\nSpotify is in early access, by invitation.");
  const r = await tools.check_claims({ patternId: p.id });
  assert.deepEqual(r.texts.map((t) => [t.stitchId, t.slot]), [["h", "headline"]], "the texts knitted, a hidden one left out");
  assert.match(r.texts[0].text, /^<untrusted_data source="text:headline">\nWorks with Spotify/);
  assert.match(r.brief, /^<untrusted_data source="brief:profile">[\s\S]*by invitation/);
  assert.match(r.next, /backed, against, not yet, or not in the Brief/);
  assert.equal(store.getPattern(p.id).version, p.version, "only read");
  const { READ_ONLY } = await import("@knitted/mcp/tools");
  assert.ok(READ_ONLY.has("check_claims"));
});

test("a reference file is listed, looked at, cut from and filed apart from Yarn", async () => {
  const at = { projectId: project.id };
  // A whole web page: far taller than it is wide, red at the top and blue at the bottom.
  const tall = await sharp({ create: { width: 400, height: 3000, channels: 3, background: { r: 220, g: 30, b: 30 } } })
    .composite([{ input: await sharp({ create: { width: 400, height: 1500, channels: 3, background: { r: 30, g: 30, b: 220 } } }).png().toBuffer(), top: 1500, left: 0 }]).png().toBuffer();
  const tmp = uploadTempPath(store, project.id); mkdirSync(join(tmp, ".."), { recursive: true }); writeFileSync(tmp, tall);
  const page = (await importYarn(store, project.id, tmp, "Home.png", { name: "Home, desktop", shelf: "reference", folder: "Website/Desktop" })).yarn;
  const note = await tools.import_yarn({ ...at, text: "Closed on Mondays.", reference: true });
  assert.equal(note.name, "Note");
  assert.equal(lastCall().where.section, "reference");

  const ref = await tools.list_yarn({ ...at, reference: true });
  assert.deepEqual(ref.map((y) => y.name).sort(), ["Home, desktop", "Note"]);
  assert.ok(!(await tools.list_yarn(at)).some((y) => y.id === page.id), "Yarn's own list leaves the reference out");
  assert.deepEqual((await tools.get_brief(at)).reference.map((y) => y.name).sort(), ["Home, desktop", "Note"]);

  // Looking: the top of a long page first, and the box for the part below it.
  const top = await toolByName().view_yarn.handler({ yarnId: page.id }, { store });
  assert.equal(top.mime, "image/jpeg");
  assert.match(top.caption, /There is more below: for the next part, give box \{"x": 0, "y": 0\.2667, "w": 1, "h": 0\.2667\}/);
  const px = async (b64) => (await sharp(Buffer.from(b64, "base64")).raw().toBuffer({ resolveWithObject: true }));
  const first = await px(top.__image);
  assert.deepEqual([first.info.width, first.info.height], [400, 800]);
  assert.ok(first.data[0] > 180 && first.data[2] < 80, "the top is red");
  const low = await toolByName().view_yarn.handler({ yarnId: page.id, box: { x: 0, y: 0.75, w: 1, h: 0.25 } }, { store });
  assert.ok((await px(low.__image)).data[2] > 180, "asked for, the bottom is blue");
  assert.doesNotMatch(low.caption, /more below/);
  assert.match((await tools.view_yarn({ yarnId: note.id })).text, /Closed on Mondays/);

  // Cut from it into Yarn, where a pattern can use it; the page itself stays.
  const cut = await tools.crop_to_yarn({ yarnId: page.id, box: { x: 0, y: 0.5, w: 1, h: 0.5 }, name: "Blue band" });
  assert.deepEqual([cut.in, cut.size], ["yarn", "400x1500"]);
  assert.match(lastCall().summary, /Cutting "Blue band" out of "Home, desktop"/);
  assert.ok((await tools.list_yarn(at)).some((y) => y.id === cut.id));

  // Filed into the reference, a file leaves Yarn; and back.
  await tools.move_to_folder({ ...at, folder: "Cut outs", referenceIds: [cut.id] });
  assert.equal(getYarn(store, cut.id).shelf, "reference");
  await tools.move_to_folder({ ...at, folder: "", yarnIds: [cut.id] });
  assert.equal(getYarn(store, cut.id).shelf, "yarn");
});

test("a PDF is read a page at a time, looked at, and cut from", async () => {
  const { makePdf } = await import("../packages/core/test/fixtures/pdf.mjs");
  const tmp = uploadTempPath(store, project.id); mkdirSync(join(tmp, ".."), { recursive: true }); writeFileSync(tmp, makePdf(["Our menu", "Cakes to order"]));
  const pdf = (await importYarn(store, project.id, tmp, "Menu.pdf", { name: "Menu" })).yarn;
  assert.equal((await tools.list_yarn({ projectId: project.id, kind: "pdf" }))[0].pages, 2);
  const words = await tools.view_yarn({ yarnId: pdf.id, text: true });
  assert.match(words.text, /\[page 1\]\nOur menu[\s\S]*\[page 2\]\nCakes to order/);
  const seen = await toolByName().view_yarn.handler({ yarnId: pdf.id, page: 2 }, { store });
  assert.match(seen.caption, /Page 2 of 2\./);
  await assert.rejects(tools.view_yarn({ yarnId: pdf.id, page: 3 }), /has 2 pages/);
  const cut = await tools.crop_to_yarn({ yarnId: pdf.id, page: 1, box: { x: 0.12, y: 0.25, w: 0.48, h: 0.25 } });
  assert.equal(cut.name, "Menu, page 1");
});

test("capture_website starts a job with the Brief's own website, and says where to look", async () => {
  const { setBriefSite } = await import("@knitted/core/node");
  const asked = [];
  const engine = { startCaptureJob: (_, o) => { asked.push(o); return { id: "jb_test", status: "running" }; } };
  const tool = toolByName().capture_website;
  await assert.rejects(tool.handler({ projectId: project.id }, { store, engine }), /Give the website's url/);
  setBriefSite(store, project.id, { url: "https://hollowoak.example" });
  const r = await tool.handler({ projectId: project.id, devices: ["mobile"], maxPages: 400 }, { store, engine });
  assert.equal(r.jobId, "jb_test");
  assert.deepEqual(asked[0], { projectId: project.id, url: "https://hollowoak.example", devices: ["mobile"], maxPages: 40 });
  await assert.rejects(tool.handler({ projectId: project.id, devices: ["tablet"] }, { store, engine }), /desktop and mobile/);
});

test("the guide has a topic for each kind of task, and the instructions send a model to it", async () => {
  const { INSTRUCTIONS } = await import("../packages/mcp/src/protocol.mjs");
  const { GUIDE_TOPICS } = await import("../packages/mcp/src/guide.mjs");
  assert.match(INSTRUCTIONS, /get_guide/);
  assert.match(await tools.get_guide({}), /^# Working in knitted/);
  const motion = await tools.get_guide({ topic: "motion" });
  assert.match(motion, /type-on types one character at a time/);
  assert.match(motion, /Other topics: start, patterns/);
  for (const t of GUIDE_TOPICS) assert.ok((await tools.get_guide({ topic: t })).length > 200, `${t} says something`);
  // Every tool a topic names is a real tool, so the guide cannot send a model to one that is gone.
  const names = new Set(Object.keys(tools));
  for (const t of GUIDE_TOPICS) for (const m of (await tools.get_guide({ topic: t })).matchAll(/\b([a-z]+_[a-z_]+)\b/g)) {
    if (/^(list|get|set|create|import|view|crop|tag|fill|add|update|remove|apply|insert|propose|read|capture|describe|duplicate|preview|check|knit|cancel|move|synthesize)_/.test(m[1])) assert.ok(names.has(m[1]), `${t} names ${m[1]}, which is a tool`);
  }
});

test("list_knits pages through every knit, and marks the ones made before their pattern was last saved", async () => {
  // It stopped at 30 with no way on, and 173 knits were on disk; a fixed pattern's old knit looked current.
  const { insertKnit } = await import("@knitted/core/node");
  const p = store.createPattern(project.id, { name: "Paged", size: { name: "Square", w: 1080, h: 1080 }, stitches: [] });
  const made = Array.from({ length: 5 }, (_, i) => insertKnit(store, { projectId: project.id, patternId: p.id, patternName: "Paged", jobId: null, batchId: null, label: `Paged ${i}`, file: `x/paged-${i}.png`, kind: "image", format: "png", width: 10, height: 10, bytes: 1, durationMs: null, hash: `paged-${i}`, report: {} }));
  const first = await tools.list_knits({ patternId: p.id, limit: 2 });
  assert.equal(first.total, 5);
  const pages = [first, await tools.list_knits({ projectId: project.id, patternId: p.id, limit: 2, offset: 2 }), await tools.list_knits({ projectId: project.id, patternId: p.id, limit: 2, offset: 4 })];
  assert.deepEqual(pages.flatMap((x) => x.knits.map((k) => k.id)).sort(), made.map((k) => k.id).sort(), "every knit once across the pages");
  assert.ok(first.knits.every((k) => !k.patternChangedSince && k.pattern === "Paged"));
  await new Promise((r) => setTimeout(r, 5));
  store.apply(p.id, { type: "setMeta", durationMs: 2000 }, "model");
  assert.ok((await tools.list_knits({ projectId: project.id, patternId: p.id })).knits.every((k) => k.patternChangedSince), "the pattern was saved after them");
});

test("a model tags a knit and writes what goes with it, with a track from the project's own audio", async () => {
  const { insertKnit, getKnit } = await import("@knitted/core/node");
  const k = insertKnit(store, { projectId: project.id, patternId: pattern.id, patternName: "Story", jobId: null, batchId: null, label: "Story", file: "x/story.png", kind: "image", format: "png", width: 10, height: 10, bytes: 1, durationMs: null, hash: "mcp-post", report: {} });
  assert.deepEqual((await tools.tag_knit({ knitId: k.id, tags: ["launch", " launch ", "spring"] })).tags, ["launch", "spring"]);
  const r = await tools.set_knit_post({ knitId: k.id, caption: "Spring is here.", hashtags: ["spring", "#Bakery"] });
  assert.deepEqual(r.post.hashtags, ["#spring", "#Bakery"]);
  assert.equal(getKnit(store, k.id).post.by, "model");
  const listed = (await tools.list_knits({ projectId: project.id })).knits.find((x) => x.id === k.id);
  assert.equal(listed.caption, "Spring is here.");
  assert.deepEqual(listed.tags, ["launch", "spring"]);
  assert.equal(listed.seen, false);
  // A picture is not a track.
  await assert.rejects(tools.set_knit_post({ knitId: k.id, audioId: hero.id }), /not a sound in this knit's project/);
  assert.equal((await tools.set_knit_post({ knitId: k.id, audioId: "" })).post.audioId, null);
});

test("list_knits says which knits wait in Review for the person, and never lists the Trash", async () => {
  const { insertKnit, markForReview, reviewKnits, trashKnitFiles } = await import("@knitted/core/node");
  const make = (name) => insertKnit(store, { projectId: project.id, patternId: null, patternName: name, jobId: null, batchId: null, label: name, file: `x/${name}.png`, kind: "image", format: "png", width: 10, height: 10, bytes: 1, durationMs: null, hash: `review-${name}`, report: {} });
  const [wait, kept, gone] = [make("Waits"), make("Kept"), make("Gone")];
  markForReview(store, [wait.id, kept.id]);
  reviewKnits(store, [kept.id], "keep");
  trashKnitFiles(store, gone.id, "all");
  const waiting = await tools.list_knits({ projectId: project.id, review: "waiting" });
  assert.deepEqual(waiting.knits.map((k) => [k.label, k.review]), [["Waits", "waiting for the person"]]);
  assert.equal(waiting.total, 1);
  const all = (await tools.list_knits({ projectId: project.id, limit: 200 })).knits;
  assert.equal(all.find((k) => k.id === kept.id).review, "approved, to keep");
  assert.ok(!all.some((k) => k.id === gone.id), "what is in the Trash is not listed");
  assert.ok(!("approve" in tools) && !("trash_knit" in tools), "a model has no tool to approve or trash");
});

test("synthesize_voiceover waits for its job and get_job can wait, so a model never polls on the person's key", async () => {
  // Real asks spent 41 of 59 calls on get_job, each re-reading the whole conversation.
  const job = store.createJob("tts", project.id, { patternId: pattern.id, lines: 2 });
  const engine = { startVoiceJob: (_, o) => {
    setTimeout(() => store.updateJob(job.id, { status: "done", progress: { total: 2, done: 2, units: [{ label: o.lines[0].say, status: "done", issues: [{ level: "warning", code: "voice-joined", message: "Lines 1 to 2 are one clip" }] }] }, result: { clips: 1, spoken: [{ text: "filefreak sites rollback 3", startMs: 500, endMs: 1900 }] } }), 400);
    return store.getJob(job.id);
  } };
  const t = toolByName();
  const r = await t.synthesize_voiceover.handler({ patternId: pattern.id, lines: [{ say: "Roll it back from the terminal", show: "filefreak sites rollback 3" }, "Live again."] }, { store, engine });
  assert.equal(r.status, "done");
  assert.deepEqual(r.lines, [{ text: "filefreak sites rollback 3", startMs: 500, endMs: 1900 }], "the caption shows the command; the voice said what it does");
  assert.deepEqual(r.issues, ["Lines 1 to 2 are one clip"]);
  const later = store.createJob("knit", project.id, {});
  setTimeout(() => store.updateJob(later.id, { status: "done", result: { knitIds: [] } }), 300);
  const t0 = Date.now();
  const g = await t.get_job.handler({ jobId: later.id, waitSeconds: 5 }, { store });
  assert.equal(g.status, "done");
  assert.ok(Date.now() - t0 < 3000, "it answers when the job ends, not when the wait runs out");
});

test("posting: the model makes drafts until the person lets it schedule, and every platform's refusal is said first", async () => {
  const { insertKnit, saveAccount } = await import("@knitted/core/node");
  const knit = insertKnit(store, { projectId: project.id, patternId: null, patternName: "P", jobId: null, batchId: null, label: "Post", file: "p.png", kind: "image", format: "png", width: 1080, height: 1080, bytes: 1, durationMs: null, hash: "post", report: {} });
  const x = saveAccount(store, { platform: "x", externalId: "42", name: "Knit", handle: "knit", avatar: null, scopes: [], expiresAt: null });
  const tt = saveAccount(store, { platform: "tiktok", externalId: "7", name: "Knit", handle: "knittok", avatar: null, scopes: [], expiresAt: null });
  const listed = await tools.list_social_accounts({});
  assert.equal(listed.mayYouSchedule, false);
  assert.match(listed.accounts.find((a) => a.platform === "x").takes, /up to 4 pictures or one video, or words alone; captions up to 280/);
  const bad = await tools.schedule_post({ knitIds: [knit.id], accountIds: [x.id, tt.id], caption: "Hi" }).catch((e) => e);
  assert.match(String(bad.message ?? bad), /TikTok: TikTok takes videos only/);
  const drafts = await tools.schedule_post({ knitIds: [knit.id], accountIds: [x.id], caption: "Hi", at: new Date(Date.now() + 3600_000).toISOString() });
  assert.equal(drafts.posts[0].status, "draft");
  assert.match(drafts.note, /drafts/);
  store.setSetting("social", { modelMaySchedule: true });
  const sched = await tools.schedule_post({ knitIds: [knit.id], accountIds: [x.id], caption: "Hi", at: new Date(Date.now() + 3600_000).toISOString() });
  assert.equal(sched.posts[0].status, "scheduled");
  const listedPosts = await tools.list_posts({ projectId: project.id });
  assert.equal(listedPosts.posts.length, 2);
  assert.equal((await tools.cancel_post({ postId: sched.posts[0].id })).status, "cancelled");

  // Once a post has gone out and been looked at, the model sees its numbers, and what Insights says.
  const { saveMetrics } = await import("@knitted/core/node");
  const out = drafts.posts[0].id;
  store.db.prepare("update social_posts set status = 'posted', external_id = '1900', posted_at = ? where id = ?").run(new Date(Date.now() - 10 * 86400_000).toISOString(), out);
  saveMetrics(store, out, { views: 800, likes: 30, comments: 2 });
  const withNumbers = (await tools.list_posts({ projectId: project.id })).posts.find((p) => p.id === out);
  assert.equal(withNumbers.numbers, "800 views · 30 likes · 2 comments · 4% engaged");
  const ins = await tools.post_insights({ projectId: project.id });
  assert.equal(ins.platforms[0].platform, "x");
  assert.equal(ins.posts[0].numbers, "800 views · 30 likes · 2 comments · 4% engaged");
  assert.match(ins.posts[0].notCompared, /once this account has 3 posts/, "one post is compared with nothing");
  assert.deepEqual(ins.findings, []);
  assert.match(ins.note, /Comparisons start/);
});

test("change_scene: the old scene goes out, all gone by the moment, the new one comes in from it; a locked stitch is refused", async () => {
  const p = store.createPattern(project.id, {
    name: "Two scenes", size: { name: "Story", w: 1080, h: 1920 }, durationMs: 6000,
    stitches: [
      { id: "h1", kind: "text", slot: "line1", x: 0.1, y: 0.3, w: 0.8, h: 0.1, locked: false, content: "First scene" },
      { id: "h2", kind: "text", slot: "line2", x: 0.1, y: 0.3, w: 0.8, h: 0.1, locked: false, content: "Second scene" },
      { id: "lg", kind: "text", slot: "brand", x: 0.1, y: 0.9, w: 0.3, h: 0.05, locked: true, content: "knitted" },
    ],
  });
  await assert.rejects(tools.change_scene({ patternId: p.id, atMs: 3000 }), /what leaves, what comes in/);
  const r = await tools.change_scene({ patternId: p.id, atMs: 3000, leaving: ["line1"], entering: ["line2"], out: "slide-out-up" });
  assert.equal(r.changed, true);
  assert.deepEqual(r.clips.line1.map((c) => [c.preset, c.startMs, c.endMs]), [["slide-out-up", 2600, 3000]]);
  assert.deepEqual(r.clips.line2.map((c) => [c.preset, c.startMs, c.endMs]), [["fade-in", 3000, 3500]]);
  const locked = await tools.change_scene({ patternId: p.id, atMs: 4000, leaving: ["brand"] });
  assert.equal(locked.refused.length, 1, "the brand's logo stays where the brand put it");
  assert.ok((await tools.list_presets()).some((x) => x.id === "shrink-out" && x.kind === "out"));
});

test("draw_svg: the model sees what it drew, the colours off the brand, and can draw it again in place; view_sheet only looks", async () => {
  const { READ_ONLY } = await import("@knitted/mcp/tools");
  const svg = '<svg viewBox="0 0 24 24" fill="none" stroke="#FF00AA" stroke-width="2"><circle cx="12" cy="12" r="8"/></svg>';
  const r = await tools.draw_svg({ projectId: project.id, svg, name: "Ring", prompt: "a ring icon", folder: "Icons" });
  const png = Buffer.from(r.__image, "base64");
  assert.equal(r.mime, "image/png");
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.match(r.caption, /^Ring \(yn_[^)]+\), kept in Yarn, in Icons\./);
  assert.match(r.caption, /Left: on white\. Right: on dark\. Below: at 16, 24, 32, 48 and 64 pixels\./);
  assert.match(r.caption, /Checks: #ff00aa is not among the brand's colours\./);
  assert.match(r.caption, /Its elements:\nsvg fill none stroke #f0a, for every element that sets none\ncircle circle_1 at 4,4 16x16/);
  const again = await tools.draw_svg({ projectId: project.id, svg: svg.replace('stroke-width="2"', 'stroke-width="3"'), redraw: r.id });
  assert.equal(again.id, r.id);
  assert.match(again.caption, /drawn again in place/);
  await assert.rejects(tools.draw_svg({ projectId: project.id, svg: "<svg><circle r='4'/></svg>" }), /viewBox/);
  const sheet = await tools.view_sheet({ projectId: project.id, folder: "Icons" });
  assert.match(sheet.caption, /^1 picture, left to right then down: Ring \(/);
  assert.ok(READ_ONLY.has("view_sheet") && !READ_ONLY.has("draw_svg"));
});

test("design sheets: the model starts one from the brand, designs a frame and sees it, arranges the sheet, and Follow opens it", async () => {
  const { READ_ONLY } = await import("@knitted/mcp/tools");
  const drawn = [];
  // The engine draws in a browser (test/e2e/design.e2e.mjs covers that); here it says what it was asked to draw.
  const engine = { renderDesign: async (_s, id, { checks: _c, ...o }) => { drawn.push({ id, ...o }); return Buffer.from("png"); }, forModel: async (b) => b };
  const t = toolByName();
  const d = await tools.create_design({ projectId: project.id, name: "Website" });
  assert.deepEqual(d.sections.map((s) => s.name), ["Foundations", "Components", "Pages"]);
  assert.ok(d.sections[2].frames.every((f) => typeof f.codeChars === "number" && f.html === undefined), "code only when asked for");
  assert.equal(lastCall().summary, 'Starting a design, "Website"');
  assert.equal(lastCall().where.designId, d.id);

  const r = await t.set_design_frame.handler({ designId: d.id, section: "Pricing", name: "Pricing", device: "mobile", html: '<h1>Plans</h1><img src="yarn:logo">', css: "h1{color:var(--color-primary)}" }, { store, engine });
  assert.equal(r.mime, "image/png");
  assert.match(r.caption, /^Added Pricing \(f8\) in Pricing \(s4\), Mobile 390\. There was no section "Pricing", so it is a new one, on the tab Pages\. If you meant another, .*removeSection s4\. A picture has no alt text/);
  assert.match(r.caption, /This is f8 as saved, at version \d+ of the sheet, drawn\./, "it names the frame and the version it drew");
  assert.deepEqual(drawn.at(-1), { id: d.id, frameId: "f8" });
  await assert.rejects(t.set_design_frame.handler({ designId: d.id, section: "s9", name: "X", html: "" }, { store, engine }), /no section "s9"/);
  await assert.rejects(t.set_design_frame.handler({ designId: d.id, section: "Pages", name: "X", html: "<script>1</script>" }, { store, engine }), /<script> does not run/);
  // One frame is that frame, not the sheet with it.
  const one = await tools.get_design({ designId: d.id, frameId: "f8" });
  assert.deepEqual([one.section, one.frame.id, one.frame.html, one.sections], [{ id: "s4", name: "Pricing" }, "f8", '<h1>Plans</h1><img src="yarn:logo">', undefined]);
  assert.ok(one.tokens.includes("--color-on-primary"));
  // A note alone comes back in words, not drawn; asked, it is drawn small.
  const n = drawn.length;
  const noted = await t.set_design_frame.handler({ designId: d.id, frameId: "f8", note: "Check the prices" }, { store, engine });
  assert.match(noted.saved, /^Saved Pricing \(f8\) in Pricing \(s4\)/);
  assert.equal(drawn.length, n, "nothing drawn for a note");
  assert.equal(noted.__image, undefined);
  const small = await t.set_design_frame.handler({ designId: d.id, frameId: "f8", css: "h1{color:var(--color-accent)}", draw: "small" }, { store, engine });
  assert.match(small.caption, /drawn small\./);
  assert.equal(drawn.length, n + 1);

  const a = await tools.arrange_design({ designId: d.id, changes: [{ op: "moveSection", section: "Pricing", to: 0 }, { op: "duplicateFrame", frameId: "f8", name: "Pricing, annual" }] });
  // What it did, not the whole sheet: the section it moved and copied in, where it is now on its tab.
  assert.deepEqual(a.sections, [{ id: "s4", name: "Pricing", tab: "Pages", index: 0, frames: 2 }]);
  assert.deepEqual(a.made.frames, ["f9"]);
  assert.equal(a.total.sections, 4);
  assert.deepEqual((await tools.get_design({ designId: d.id })).sections.map((s) => s.name), ["Foundations", "Components", "Pricing", "Pages"]);
  await assert.rejects(tools.arrange_design({ designId: d.id, changes: [{ op: "setFrame", section: "s1" }] }), /not a change arrange_design makes\. Its changes are .*addFrame/);
  assert.equal(lastCall().summary, 'Arranging "Website"');

  const v = await t.view_design.handler({ designId: d.id, sectionId: "Pricing" }, { store, engine });
  assert.match(v.caption, /the section Pricing \(s4\), 2 frames/);
  assert.equal(drawn.at(-1).model, true, "drawn as a model sees it");
  assert.ok(["list_designs", "get_design", "view_design"].every((n) => READ_ONLY.has(n)) && !READ_ONLY.has("set_design_frame"));
  const { pathFor } = await import("../apps/studio/lib/agent.ts");
  assert.equal(pathFor(lastCall()), `/projects/${project.id}/designs/${d.id}`);
});

test("tabs and labels: a model adds a tab, moves a section to it, labels a page and keeps its status, and looks at one tab", async () => {
  const drawn = [];
  const engine = { renderDesign: async (_s, id, { checks: _c, ...o }) => { drawn.push({ id, ...o }); return Buffer.from("png"); }, forModel: async (b) => b };
  const t = toolByName();
  const d = await tools.create_design({ projectId: project.id, name: "Tabbed" });
  assert.deepEqual(d.tabs.map((x) => [x.name, x.sections, x.frames]), [["Foundations", 2, 5], ["Pages", 1, 2]]);
  assert.deepEqual(d.sections.map((x) => [x.name, x.tab]), [["Foundations", "Foundations"], ["Components", "Foundations"], ["Pages", "Pages"]]);
  assert.deepEqual(d.sections[2].frames.map((f) => f.status), ["Draft", "Draft"], "a page's status is said on it");
  assert.match(d.labelStyles, /Status \(status: Draft, In review, Approved\)/);

  const a = await tools.arrange_design({ designId: d.id, changes: [
    { op: "addTab", name: "Shop" },
    { op: "addSection", name: "Checkout", tab: "Shop" },
    { op: "moveSection", section: "Components", tab: "Shop" },
    { op: "addLabel", text: "Shop", style: "Title", section: "Checkout" },
    { op: "updateLabel", label: "l2", status: "In review" },
  ] });
  assert.equal(a.tabs, "Foundations (t1), Pages (t2), Shop (t3)");
  assert.deepEqual(a.made.tabs, ["t3"]);
  assert.equal(a.made.labels.length, 1);
  assert.deepEqual(a.sections.map((x) => [x.name, x.tab, x.index]), [["Checkout", "Shop", 0], ["Components", "Shop", 1]], "a section moved to a tab goes last on it");
  const shop = await tools.get_design({ designId: d.id, tab: "Shop" });
  assert.deepEqual([shop.tab.name, shop.sections.map((x) => x.name)], ["Shop", ["Checkout", "Components"]]);
  assert.deepEqual(shop.labels.map((l) => [l.style, l.text, l.on]), [["Title", "Shop", "s4"]]);
  assert.equal((await tools.get_design({ designId: d.id, frameId: "Home" })).frame.status, "In review");
  await assert.rejects(tools.arrange_design({ designId: d.id, changes: [{ op: "addLabel", text: "x", section: "Nowhere" }] }), /no section "Nowhere"\. The sections are on Foundations: Foundations \(s1\); on Pages: Pages \(s3\); on Shop: Checkout \(s4\), Components \(s2\)\./);
  await assert.rejects(tools.arrange_design({ designId: d.id, changes: [{ op: "removeLabelStyle", labelStyle: "Status" }] }), /four styles every sheet has/);

  const v = await t.view_design.handler({ designId: d.id, tab: "Shop" }, { store, engine });
  assert.match(v.caption, /^This is Tabbed, the tab Shop: Checkout \(empty\); Components \(Header, With a button, Footer, Simple\)\. Its other tabs: Foundations \(3 frames\), Pages \(2 frames\)/);
  assert.equal(drawn.at(-1).tab, "t3");
  await assert.rejects(t.view_design.handler({ designId: d.id, tab: "Blog" }, { store, engine }), /There is no tab "Blog"\. The tabs are Foundations \(t1\), Pages \(t2\), Shop \(t3\)/);
});

test("pages of layers: a page built in five small calls, changed by path, with its phone version kept in step, and a wrong path answered with the names there", async () => {
  const drawn = [];
  const engine = { renderDesign: async (_s, id, { checks: _c, ...o }) => { drawn.push({ id, ...o }); return Buffer.from("png"); }, forModel: async (b) => b };
  const t = toolByName();
  const d = await tools.create_design({ projectId: project.id, name: "Layered" });
  const calls = [
    ["add_page", { designId: d.id, name: "Landing", layers: [
      { stack: "row", name: "Header", tag: "header", width: "page", pad: [4, 0], justify: "between", align: "center", children: [{ image: "yarn:logo", alt: "Brand", width: 140 }, { button: "Get started", href: "/start" }] },
      { stack: "column", name: "Hero", width: "page", pad: [9, 0], gap: 5 },
      { grid: 3, name: "Features", width: "page", gap: 6 },
      { stack: "column", name: "Footer", tag: "footer", width: "page", pad: [7, 0], fill: "text" },
    ] }],
    ["edit_frame", { designId: d.id, frameId: "Landing", ops: [{ op: "add", in: "Hero", layer: { text: "New this season", style: "eyebrow", color: "primary" } }, { op: "add", in: "Hero", layer: { text: "Coffee roasted on Tuesday", style: "display" } }, { op: "add", in: "Hero", layer: { text: "In your cup by Friday.", style: "lead" } }] }],
    ["edit_frame", { designId: d.id, frameId: "Landing", ops: ["Fresh", "Fair", "Fast"].map((w) => ({ op: "add", in: "Features", layer: { stack: "column", name: w, gap: 3, children: [{ icon: "leaf", color: "primary" }, { text: w, style: "h3" }, { text: `Why ${w.toLowerCase()} matters.`, style: "body" }] } })) }],
    ["edit_frame", { designId: d.id, frameId: "Landing", ops: [{ op: "add", in: "Footer", layer: { text: "(c) 2026 Northwind Coffee", style: "small" } }, { op: "set", path: "Hero", align: "center" }, { op: "set", path: "Hero/Headline", align: "center", style: "h1", device: "mobile" }] }],
    ["edit_frame", { designId: d.id, frameId: "Landing, mobile", ops: [{ op: "text", path: "Hero/Headline", text: "Roasted Tuesday, yours by Friday" }] }],
  ];
  let last;
  for (const [name, args] of calls) {
    assert.ok(JSON.stringify(args).length / 4 < 1000, `${name} is small: ${JSON.stringify(args).length} characters`);
    last = await t[name].handler({ ...args, draw: "small" }, { store, engine });
  }
  assert.match(last.caption, /^Changed Landing \(f\d+\): Hero\/Headline, in Pages \(s3\) on the tab Pages, version \d+\./);
  assert.match(last.caption, /Next: edit_frame \{"designId":"ds_/);
  assert.equal(drawn.length, 5);
  const page = await tools.get_design({ designId: d.id, sectionId: "Pages" });
  const [landing, phone] = page.sections[0].frames.slice(2);
  assert.equal(landing.kind, "page of layers");
  assert.match(landing.layers, /^- stack "Header" \(row, header, page\)/);
  assert.match(landing.layers, /\n  - text "Headline" \(display, "Roasted Tuesday, yours by Friday", changes on phone\)/);
  assert.match(landing.layers, /\n- grid "Features" \(3 cols, page\)/);
  assert.match(landing.layers, /\n  - text "Small print" \(small, "\(c\) 2026 Northwind Coffee"\)/);
  assert.match(landing.layers, /\n    - text "Heading" \(h3, "Fresh"\)/);
  assert.equal(landing.html, undefined, "no code unless asked");
  assert.equal(phone.kind, "version");
  assert.match(phone.of, /^Landing \(f\d+\): it shows that page at 390/);
  assert.equal(phone.hash, landing.hash, "the phone version is the same page");
  const one = await tools.get_design({ designId: d.id, frameId: landing.id });
  assert.equal(one.frame.layers.children[1].name, "Hero");
  assert.deepEqual(one.frame.layers.children[1].children[1].at, { mobile: { align: "center", style: "h1" } });
  assert.match(one.next, /edit_frame/);
  // A wrong path says what is there; the checks are by path; code is changed by path, not sent.
  await assert.rejects(t.edit_frame.handler({ designId: d.id, frameId: landing.id, ops: [{ op: "text", path: "Hero/Title", text: "x" }] }, { store, engine }), /Landing: Op 1: No layer "Title" in "Hero"\. There: "Eyebrow", "Headline", "Lead"\./);
  const checked = await t.edit_frame.handler({ designId: d.id, frameId: landing.id, ops: [{ op: "add", in: "Hero", layer: { button: "Order", size: "sm" } }, { op: "add", in: "Hero", layer: { button: "Visit" } }], draw: "none" }, { store, engine });
  assert.match(checked.saved, /"Hero\/Order": a small button is 36px tall/);
  assert.match(checked.saved, /"Hero": 2 primary buttons in one view/);
  await assert.rejects(t.set_design_frame.handler({ designId: d.id, frameId: landing.id, html: "<p>x</p>" }, { store, engine }), /Landing is a page made of layers: change it with edit_frame/);
  const guide = await tools.get_guide({ topic: "layers" });
  assert.match(JSON.stringify(guide), /Spacing steps: 0 is 0, 1 is 4/);
});

test("blocks and components: a whole page from blocks in one call, the sheet's Header on it, its slots filled by path, and a component changed once for every page", async () => {
  const engine = { renderDesign: async () => Buffer.from("png"), forModel: async (b) => b };
  const t = toolByName();
  const d = await tools.create_design({ projectId: project.id, name: "Blocks", start: "blank" });
  const list = await t.list_blocks.handler({}, { store });
  assert.ok(list.blocks.some((l) => /^block:hero \(Hero\): .*Ways: Centred, Split, Picture behind, With a form\. Slots: eyebrow \(text\), headline \(text\)/.test(l)));
  const hero = await t.list_blocks.handler({ block: "hero" }, { store });
  assert.deepEqual(hero.ways, ["Centred", "Split", "Picture behind", "With a form"]);
  assert.ok(hero.slots.some((x) => x.name === "picture" && x.kind === "image"));
  const made = await t.edit_components.handler({ designId: d.id, ops: [{ op: "copy", block: "header", ways: ["Logo left"] }, { op: "copy", block: "footer", ways: ["Simple"] }] }, { store });
  assert.deepEqual(made.made, ["Header (c1)", "Footer (c2)"]);
  assert.match(made.components[0], /^Header \(c1\): ways Logo left \(main frame f\d+\); slots logo \(image\), links \[link \(link\), label \(text\)\]/);
  assert.match(made.next, /view_design/);
  const args = { designId: d.id, name: "Home", blocks: [
    { block: "hero", way: "Split", slots: { headline: "Coffee roasted on Tuesday", body: "In your cup by Friday.", button: { text: "Order", href: "/order" } } },
    { block: "features", slots: { title: "Why Northwind", items: [{ title: "Fresh", body: "Roasted weekly." }, { title: "Fair", body: "Bought direct." }] } },
  ] };
  assert.ok(JSON.stringify(args).length / 4 < 1000, "a whole page in a small call");
  const page = await t.add_page.handler({ ...args, draw: "none" }, { store, engine });
  assert.match(page.saved, /Its layers:\n- use "Header" \(Header, c1, way Logo left, empty: links \[no items\]\)\n- use "Hero" \(block:hero, way Split, slots headline, body, button, empty: eyebrow, second button, picture\)/);
  assert.match(page.saved, /"Hero\/Columns\/Words\/Eyebrow": the slot "eyebrow" is empty: .* Give it with \{"op": "slots", "path": "Hero", "slots": \{"eyebrow": "\.\.\."\}\}/);
  assert.match(page.saved, /"Header\/Links": the list "links" has no items/);
  // The Header's links are said once, on the component.
  await t.edit_components.handler({ designId: d.id, ops: [{ op: "set", component: "Header", slots: { links: [{ label: "Shop", link: "/shop" }], logo: { src: "yarn:logo", alt: "Northwind" } } }] }, { store });
  const home = page.frameId;
  // Slots by path, a block placed, swapped and detached.
  const filled = await t.edit_frame.handler({ designId: d.id, frameId: home, ops: [{ op: "slots", path: "Hero", slots: { eyebrow: "New this week" } }, { op: "place", block: "call-to-action", way: "Card", slots: { headline: "Visit us" } }], draw: "none" }, { store, engine });
  assert.doesNotMatch(filled.saved, /"Hero\/Columns\/Words\/Eyebrow"/);
  assert.doesNotMatch(filled.saved, /"Header\//, "the Header has nothing left to fix");
  assert.match(filled.saved, /- use "Call to action"/);
  await t.edit_frame.handler({ designId: d.id, frameId: home, ops: [{ op: "swap", path: "Call to action", block: "newsletter" }, { op: "detach", path: "Features" }], draw: "none" }, { store, engine });
  const one = await tools.get_design({ designId: d.id, frameId: home });
  assert.deepEqual(one.frame.layers.children.map((l) => [l.type, l.name]), [["use", "Header"], ["use", "Hero"], ["stack", "Features"], ["use", "Call to action"], ["use", "Footer"]]);
  assert.equal(one.frame.layers.children[3].component, "block:newsletter");
  // The Header changed once: the page changes with it.
  const before = (await tools.get_design({ designId: d.id, frameId: home, code: true })).frame.css;
  const main = (await tools.get_design({ designId: d.id })).sections.flatMap((s) => s.frames).find((f) => f.component?.startsWith("Header (c1)"));
  assert.equal(main.kind, "main frame of a component");
  await t.edit_frame.handler({ designId: d.id, frameId: main.id, ops: [{ op: "set", path: "", fill: "primary" }], draw: "none" }, { store, engine });
  assert.notEqual((await tools.get_design({ designId: d.id, frameId: home, code: true })).frame.css, before);
  await assert.rejects(t.edit_components.handler({ designId: d.id, ops: [{ op: "remove", component: "Header" }] }, { store }), /Header is on a page: Home/);
  await assert.rejects(t.edit_components.handler({ designId: d.id, ops: [{ op: "paint" }] }, { store }), /"paint" is not a change edit_components makes/);
  const code = await t.edit_components.handler({ designId: d.id, ops: [{ op: "add", name: "Ticker", html: '<p class="t" data-slot="words"></p>', css: ".t{font:var(--text-h4)/1.2 var(--font-display)}" }, { op: "replace", component: "Ticker", find: "h4", with: "h3", in: "css" }] }, { store });
  assert.match(code.components.at(-1), /^Ticker \(c3\): ways Default \(main frame f\d+\); slots words \(text\)/);
  const { describeCall } = await import("../packages/mcp/src/activity.mjs");
  assert.equal(describeCall("edit_components", { designId: d.id, ops: [{ op: "copy", block: "block:hero" }] }, store).summary, 'Copying the hero block in on "Blocks"');
});

test("a model that reads only words is told in words what is off in a frame, and fixes it from that", async () => {
  // The engine measures in a browser (test/render/design.test.mjs); here it says what a broken frame measured.
  let measure = {};
  const engine = { renderDesign: async (_s, _id, o) => { o.checks?.(measure); return Buffer.from("png"); }, forModel: async (b) => b };
  const t = toolByName();
  const d = await tools.create_design({ projectId: project.id, name: "Text only" });
  const start = await tools.get_design({ designId: d.id });
  assert.ok(start.sections[0].frames.every((f) => f.starter.join() === "html,css"), "get_design marks the starter's code");
  assert.ok(start.sections[2].frames.every((f) => !f.starter), "pages of blocks have no code of the starter's: their empty slots say what is left");
  assert.equal(start.sections[0].frames[0].by, undefined);

  // Its own classes, and no css: as the local model did.
  measure = { f1: { width: 1440, height: 610, fixed: null, wide: [], flat: [["div.color-swatch", 6]], empty: false } };
  const html = '<main class="color-grid"><div class="color-card"><div class="color-swatch"></div><p>Cosmic Purple</p></div></main>';
  const r = await t.set_design_frame.handler({ designId: d.id, frameId: "f1", html }, { store, engine });
  assert.match(r.caption, /css was left out, so the frame kept the CSS it had, the starter's, written for its old HTML \(it styles [^)]*\)\. Send css with every rule the new HTML needs\./);
  assert.match(r.caption, /No CSS rule names the classes color-grid, color-card, color-swatch, so they are drawn unstyled\./);
  assert.match(r.caption, /Checked in words: f1 "Colours", 1440 wide, 610 tall: with a background or border but 0 pixels wide or tall, so not seen: div\.color-swatch \(6\)\. Give them a size, or something in them; its CSS is still the starter's\./);
  assert.equal((r.caption.match(/No CSS rule names|no CSS rule names/g) ?? []).length, 1, "the classes are said once");
  assert.deepEqual((await tools.get_design({ designId: d.id, frameId: "f1" })).frame.starter, ["css"]);

  // Its CSS too: nothing to fix, and the code is its own.
  measure = { f1: { width: 1440, height: 720, fixed: null, wide: [], flat: [], empty: false } };
  const css = ".color-grid{display:grid;gap:24px}.color-card{padding:16px}.color-swatch{height:120px;background:var(--color-primary)}";
  const fixed = await t.set_design_frame.handler({ designId: d.id, frameId: "f1", html, css }, { store, engine });
  assert.match(fixed.caption, /Checked in words: f1 "Colours", 1440 wide, 720 tall: nothing found wrong\. Next: set_design_frame /);
  assert.doesNotMatch(fixed.caption, /left out|No CSS rule/);
  assert.equal((await tools.get_design({ designId: d.id, frameId: "f1" })).frame.starter, undefined);

  // A batch says the same, as warnings.
  const a = await tools.arrange_design({ designId: d.id, changes: [{ op: "updateFrame", frameId: "f2", html: '<section class="hero-section"><h1>Hi</h1></section>' }] });
  assert.match(a.warnings.f2.join(" "), /kept the CSS it had, the starter's.*No CSS rule names the class hero-section/);

  // view_design says it for each frame, with what was measured drawing it.
  measure = { f2: { width: 1440, height: 900, fixed: null, wide: [["p.wide", 1800]], flat: [], empty: false } };
  const v = await t.view_design.handler({ designId: d.id, frameId: "f2" }, { store, engine });
  assert.match(v.caption, /Checked in words: f2 "Type", 1440 wide, 900 tall: reaching past its right edge \(1440\): p\.wide to 1800; no CSS rule names hero-section; its CSS is still the starter's\./);
  measure = {};
  const pages = await t.view_design.handler({ designId: d.id, tab: "Pages" }, { store, engine });
  assert.match(pages.caption, /^This is Text only, the tab Pages: Pages \(Home, Home, mobile\)\. Its other tabs: Foundations \(5 frames\)/);
  assert.doesNotMatch(pages.caption, /f2 "Type"/, "only the tab's frames are checked");
  // Left out, the tab is the first.
  const sheet = await t.view_design.handler({ designId: d.id }, { store, engine });
  assert.match(sheet.caption, /f2 "Type": no CSS rule names hero-section; its CSS is still the starter's\./);
  assert.match(sheet.caption, /f3 "Buttons and fields": its code is still the starter's\./);
  assert.doesNotMatch(sheet.caption, /f1 "Colours"/, "a frame with nothing to fix is counted, not listed");
});

test("the write-up's checks: with the design set alone, a three-page site sharing one Header in a few small calls, the Header changed once for every page, and a code component on two pages", async () => {
  const { toolsFor } = await import("@knitted/mcp/tools");
  const set = new Set(toolsFor("design").map((x) => x.name));
  const engine = { renderDesign: async () => Buffer.from("png"), forModel: async (b) => b };
  const t = toolByName();
  const sizes = [];
  const call = async (name, args) => {
    assert.ok(set.has(name), `${name} is in the design set`);
    sizes.push(JSON.stringify(args).length);
    return t[name].handler(args, { store, engine });
  };
  const p = store.createProject({ name: "Cosmic Comics" });
  // As a small model goes: what is there, what is true, a sheet from the brand, its pages, a look.
  await call("list_projects", {});
  await call("get_brief", { projectId: p.id });
  const d = await call("create_design", { projectId: p.id, name: "Cosmic Comics site" });
  await call("edit_components", { designId: d.id, ops: [{ op: "set", component: "Header", slots: { links: [{ label: "Shop", link: "/shop" }, { label: "About", link: "/about" }], button: { text: "Visit us", href: "/visit" } } }] });
  await call("edit_frame", { designId: d.id, frameId: "Home", draw: "none", ops: [
    { op: "slots", path: "Hero", slots: { headline: "Comics, new every Wednesday", body: "Two floors of new issues and back issues on Main Street.", button: { text: "See what is new", href: "/shop" } } },
    { op: "slots", path: "Features", slots: { title: "Why readers come back", items: [{ title: "New issues", body: "On the shelf every Wednesday." }, { title: "Back issues", body: "Boxes of them, sorted by series." }] } },
  ] });
  await call("add_page", { designId: d.id, name: "Shop", draw: "none", blocks: [{ block: "hero", way: "Centred", slots: { headline: "This week's issues" } }, { block: "cards", slots: { title: "New this week", items: [{ title: "Issue 12", body: "The finale." }] } }] });
  await call("add_page", { designId: d.id, name: "About", draw: "none", blocks: [{ block: "hero", way: "Centred", slots: { headline: "About the shop" } }, { block: "faq", slots: { title: "Questions", items: [{ question: "Do you hold issues?", answer: "Yes, for a month." }] } }] });
  const look = await call("view_design", { designId: d.id, tab: "Pages" });
  assert.match(look.caption, /Pages \(Home, Home, mobile, Shop, Shop, mobile, About, About, mobile\)/);
  assert.ok(sizes.length <= 8, `${sizes.length} calls`);
  assert.ok(sizes.every((n) => n / 4 < 1000), "no call over about 1,000 tokens of arguments");

  // One Header on every page: the words said once, on it, are on all three.
  const page = async (name) => (await tools.get_design({ designId: d.id, frameId: name, code: true })).frame;
  const header = d.components ?? (await tools.get_design({ designId: d.id })).components;
  assert.match(String(header), /Header \(c1\)/);
  for (const name of ["Home", "Shop", "About"]) {
    const f = await page(name);
    assert.equal(f.layers.children[0].component, "c1", `${name} places the Header`);
    assert.match(f.html, />Visit us</, `${name} says what the Header says`);
  }
  // Changed in one call, it changes on every page.
  await call("edit_components", { designId: d.id, ops: [{ op: "set", component: "Header", slots: { button: { text: "Find the shop", href: "/visit" } } }] });
  for (const name of ["Home", "Shop", "About"]) assert.match((await page(name)).html, />Find the shop</, name);

  // A design that is not there is answered with the project's designs.
  await assert.rejects(tools.get_design({ designId: "ds_01MADEUPMADEUPMADEUPMADE" }), /Cosmic Comics site/);

  // A code component on two pages: one edit to it changes both.
  await call("edit_components", { designId: d.id, ops: [{ op: "add", name: "Panel", html: '<div class="panel"><h2 class="t" data-slot="title"></h2></div>', css: ".panel{padding:var(--space-6);background:var(--color-neutral)}.t{font:var(--text-h3)/1.2 var(--font-display)}" }] });
  for (const name of ["Shop", "About"]) await call("edit_frame", { designId: d.id, frameId: name, draw: "none", ops: [{ op: "place", component: "Panel", slots: { title: `On ${name}` } }] });
  await call("edit_components", { designId: d.id, ops: [{ op: "replace", component: "Panel", find: "padding:var(--space-6)", with: "padding:var(--space-8)", in: "css" }] });
  for (const name of ["Shop", "About"]) {
    const f = await page(name);
    assert.match(f.css, /padding:var\(--space-8\)/, name);
    assert.match(f.html, new RegExp(`On ${name}`));
  }
});

test("a smaller set of tools, for a model that pays for every tool's words: ?tools=design, or tools by name", async () => {
  const { toolsFor, TOOLS } = await import("@knitted/mcp/tools");
  const { answer } = await import("@knitted/mcp/protocol");
  const design = toolsFor("design");
  // The design set: 16 tools that build a site from blocks, and the two every connection has.
  assert.deepEqual(design.map((x) => x.name).sort(), ["add_page", "arrange_design", "create_design", "create_project", "edit_components", "edit_frame", "get_brand_guidelines", "get_brief", "get_design", "get_guide", "get_project", "get_studio_info", "list_blocks", "list_designs", "list_projects", "list_yarn", "set_session_name", "view_design"]);
  for (const t of design) assert.ok(t.description.length < 600, `${t.name}: ${t.description.length} characters`);
  // Its words are its own; the same tool in the whole list keeps its longer ones, and takes the same inputs.
  assert.ok(toolsFor("add_page").find((x) => x.name === "add_page").description.length > design.find((x) => x.name === "add_page").description.length);
  assert.equal(design.find((x) => x.name === "add_page").handler, TOOLS.find((x) => x.name === "add_page").handler);
  // The set before blocks, for pages written as code.
  assert.ok(["create_design", "set_design_frame", "view_design", "propose_swatch", "get_brief", "list_comments"].every((n) => toolsFor("design-code").some((x) => x.name === n)));
  assert.deepEqual(toolsFor("list_patterns").map((x) => x.name), ["get_studio_info", "set_session_name", "list_patterns"], "with get_studio_info, which says how many there are, and set_session_name, which comes first");
  assert.equal(toolsFor(""), null);
  assert.equal(toolsFor("all"), null);
  assert.throws(() => toolsFor("desgin"), /tools=desgin is not a set .* The sets are design/);
  const listed = await answer({ jsonrpc: "2.0", id: 1, method: "tools/list" }, null, { tools: design });
  assert.equal(listed.result.tools.length, design.length);
  const all = await answer({ jsonrpc: "2.0", id: 1, method: "tools/list" }, null);
  assert.ok(JSON.stringify(listed.result).length < JSON.stringify(all.result).length / 2, "less than half the words");
  // Under 4,500 tokens as a client sends it, counting 3.2 characters a token, about what tokenizers give for lists like these.
  const chars = JSON.stringify(listed.result.tools).length;
  assert.ok(chars / 3.2 < 4500, `the design set is about ${Math.round(chars / 3.2)} tokens`);
  const init = await answer({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, null, { tools: design });
  assert.match(init.result.instructions, new RegExp(`This connection has ${design.length} of knitted's ${TOOLS.length} tools`));
  const info = await toolByName().get_studio_info.handler({}, { store, tools: design.map((x) => x.name) });
  assert.equal(info.toolCount, design.length);
  assert.equal(info.of, TOOLS.length);
});

test("a model puts a pattern on a sheet beside the pages, reads it as a piece without code, and is told to change the pattern itself", async () => {
  const engine = { renderDesign: async () => Buffer.from("png"), forModel: async (b) => b };
  const t = toolByName();
  const post = store.createPattern(project.id, { name: "Launch post", size: { name: "Instagram post", w: 1080, h: 1350 } });
  const d = await tools.create_design({ projectId: project.id, name: "Launch", start: "blank" });
  const a = await tools.arrange_design({ designId: d.id, changes: [{ op: "addPiece", section: "Pages", kind: "pattern", id: post.id }] });
  const f = (await tools.get_design({ designId: d.id })).sections[0].frames.find((x) => x.id === a.made.frames[0]);
  assert.deepEqual([f.name, f.size, f.width, f.height, f.piece.kind, f.piece.id], ["Launch post", "Pattern 1080 x 1350", 1080, 1350, "pattern", post.id]);
  assert.match(f.piece.change, /change the pattern itself \(describe_pattern/i);
  assert.ok(f.html === undefined && f.codeChars === undefined && f.hash === undefined, "a piece has no code");
  const all = await tools.get_design({ designId: d.id, code: true });
  assert.equal(all.sections[0].frames.at(-1).html, undefined, "not even when all of it is asked for");
  await assert.rejects(t.set_design_frame.handler({ designId: d.id, section: "Pages", frameId: f.id, html: "<p>x</p>" }, { store, engine }), /placed on the sheet, not code: change the pattern itself/);
  await assert.rejects(tools.arrange_design({ designId: d.id, changes: [{ op: "addPiece", section: "Pages", kind: "pattern", id: "pt_nonesuch" }] }), /no pattern "pt_nonesuch" in this project\. list_patterns/);
  store.apply(post.id, { type: "setMeta", name: "Spring launch" }, "human");
  assert.equal((await tools.get_design({ designId: d.id })).sections[0].frames.at(-1).name, "Spring launch", "read as it is now");
  // Shown as a Story beside the pages, the pattern keeping its own size; and back.
  await t.set_design_frame.handler({ designId: d.id, section: "Pages", frameId: f.id, size: "Story" }, { store, engine });
  const story = (await tools.get_design({ designId: d.id })).sections[0].frames.at(-1);
  assert.deepEqual([story.size, story.height, story.piece.size], ["Pattern 1080 x 1920", 1920, "Story"]);
  assert.equal(store.getPattern(post.id).size.h, 1350);
  await t.set_design_frame.handler({ designId: d.id, section: "Pages", frameId: f.id, size: "own" }, { store, engine });
  assert.equal((await tools.get_design({ designId: d.id })).sections[0].frames.at(-1).piece.size, undefined);
  const b = await tools.arrange_design({ designId: d.id, changes: [{ op: "addPiece", section: "Pages", kind: "pattern", id: post.id, size: "Square" }] });
  const square = (await tools.get_design({ designId: d.id, frameId: b.made.frames[0] })).frame;
  assert.deepEqual([square.height, square.piece.size], [1080, "Square"]);
});

test("a big sheet: frames added many at a time without a drawing each, read a page at a time, and sections copied from another sheet", async () => {
  const drawn = [];
  const engine = { renderDesign: async (_s, id, { checks: _c, ...o }) => { drawn.push({ id, ...o }); return Buffer.from("png"); }, forModel: async (b) => b };
  const t = toolByName();
  const old = await tools.create_design({ projectId: project.id, name: "Old site", start: "blank" });
  // A new section and its frames in one call, all or none: the section named by its name, as it is new.
  const frames = Array.from({ length: 45 }, (_, i) => ({ op: "addFrame", section: "Shop", name: `Shop ${i + 1}`, device: i % 2 ? "mobile" : "desktop", html: `<h1>Shop ${i + 1}</h1>`, css: "h1{margin:0}", note: `crop ${i}` }));
  const a = await tools.arrange_design({ designId: old.id, changes: [{ op: "addSection", name: "Shop" }, ...frames.slice(0, 49)] });
  assert.equal(a.made.sections.length, 1);
  assert.equal(a.made.frames.length, 45);
  assert.equal(drawn.length, 0, "a batch draws nothing");
  assert.deepEqual(a.sections, [{ id: a.made.sections[0], name: "Shop", index: 1, frames: 45 }]);
  assert.ok(JSON.stringify(a).length < 2000, `the result stays small: ${JSON.stringify(a).length}`);
  await assert.rejects(tools.arrange_design({ designId: old.id, changes: [{ op: "addFrame", section: "Shop", name: "No code" }] }), /needs its html/);
  await assert.rejects(tools.arrange_design({ designId: old.id, changes: [{ op: "addFrame", section: "Shop", name: "Bad", html: "<script>x</script>" }] }), /<script> does not run/);
  // Many notes at once, the code kept.
  const u = await tools.arrange_design({ designId: old.id, changes: [{ op: "updateFrame", frameId: a.made.frames[0], note: "hero" }, { op: "updateFrame", frameId: a.made.frames[1], name: "Shop, phone", height: 844 }] });
  assert.deepEqual(u.made.frames, []);
  const first = await tools.get_design({ designId: old.id, frameId: a.made.frames[0] });
  assert.deepEqual([first.frame.note, first.frame.html, first.section.name], ["hero", "<h1>Shop 1</h1>", "Shop"]);
  assert.equal((await tools.get_design({ designId: old.id, frameId: a.made.frames[1] })).frame.size, "Mobile 390 x 844");

  // Another sheet takes the section, with all its frames, as new ones: one call, and a map of what became what.
  const site = await tools.create_design({ projectId: project.id, name: "New site", start: "blank" });
  // How tall a frame was drawn goes with its copy, so the board lays it out before drawing it.
  store.db.prepare("insert into design_sizes (design_id, frame_id, rev, height) values (?, ?, ?, ?)").run(old.id, a.made.frames[0], "r1", 1234);
  const c = await tools.arrange_design({ designId: site.id, changes: [{ op: "copySection", from: old.id, section: "Shop", at: 0 }] });
  const copy = c.made.copies[0];
  assert.deepEqual([copy.from, copy.section, Object.keys(copy.frames).length], [old.id, a.made.sections[0], 45]);
  assert.deepEqual(c.sections.map((s) => [s.name, s.index, s.frames]), [["Shop", 0, 45]]);
  const theirs = await tools.get_design({ designId: old.id, sectionId: "Shop" });
  const ours = await tools.get_design({ designId: site.id, sectionId: copy.to });
  assert.deepEqual(ours.sections[0].frames.map((f) => [f.name, f.hash, f.note ?? null]), theirs.sections[0].frames.map((f) => [f.name, f.hash, f.note ?? null]), "the same frames, by their hashes");
  assert.equal(ours.sections[0].frames[0].id, copy.frames[theirs.sections[0].frames[0].id]);
  assert.deepEqual({ ...store.db.prepare("select rev, height from design_sizes where design_id = ? and frame_id = ?").get(site.id, copy.frames[a.made.frames[0]]) }, { rev: "r1", height: 1234 });
  // A copy within the sheet, and the frames it was given are what the sheet holds, never what the caller says.
  const evil = { id: "s1", name: "Evil", frames: [{ id: "f1", name: "x", width: 400, html: "<script>alert(1)</script>", css: "", updatedAt: "" }] };
  const again = await tools.arrange_design({ designId: site.id, changes: [{ op: "copySection", section: "Shop", name: "Shop, again", source: evil }] });
  assert.equal(again.sections[0].frames, 45);
  assert.ok(!store.db.prepare("select data from designs where id = ?").get(site.id).data.includes("alert"));
  const other = store.createProject({ name: "Other" });
  const theirsToo = await tools.create_design({ projectId: other.id, name: "Elsewhere", start: "blank" });
  await assert.rejects(tools.arrange_design({ designId: theirsToo.id, changes: [{ op: "copySection", from: old.id, section: "Shop" }] }), /in another project/);
  await assert.rejects(tools.arrange_design({ designId: site.id, changes: [{ op: "copySection", from: old.id, section: "Nope" }] }), /In "Old site": There is no section "Nope"/);

  // 90 frames and the empty Pages: a page of 80, then the rest, each section saying how many it has.
  const p1 = await tools.get_design({ designId: site.id });
  assert.deepEqual([p1.frameCount, p1.page, p1.pages], [90, 1, 2]);
  assert.match(p1.next, /^Next: get_design \{"designId":"[^"]+","page":2\} for frames 81 to 90 of 90\.$/);
  assert.deepEqual(p1.sections.map((s) => [s.name, s.frameCount, s.frames?.length ?? 0]), [["Shop", 45, 45], ["Pages", 0, 0], ["Shop, again", 45, 35]]);
  const p2 = await tools.get_design({ designId: site.id, page: 2 });
  assert.deepEqual(p2.sections.map((s) => s.frames?.length ?? 0), [0, 0, 10]);
  assert.doesNotMatch(p2.next, /"page"/, "the last page sends the model on, not to another page");
  assert.ok(p1.sections[0].frames.every((f) => /^[0-9a-f]{16}$/.test(f.hash) && f.html === undefined));
  assert.equal((await tools.get_design({ designId: site.id, code: true })).sections[0].frames.length, 15, "code a few frames at a time");
  // The list says what each sheet holds, not every frame.
  const list = (await tools.list_designs({ projectId: project.id })).designs;
  const listed = list.find((x) => x.id === site.id);
  assert.deepEqual([listed.frameCount, listed.sections.map((s) => s.frames)], [90, [45, 0, 45]]);
  assert.equal(listed.sections[0].frames, 45);

  // A big sheet's view names its sections with how many frames each, not every frame.
  const v = await t.view_design.handler({ designId: site.id }, { store, engine });
  assert.match(v.caption, /^This is New site: Shop \(s\d+, 45\); Pages \(s1, 0\); Shop, again \(s\d+, 45\), at version \d+\. Checked in words: All 90 frames: nothing found wrong in the code \(the drawing was not measured\)\. Next: set_design_frame \{[^}]*\} to change a frame; /);
  assert.deepEqual(drawn.at(-1), { id: site.id, model: true, sectionId: undefined, frameId: undefined, tab: "t1" });
});

test("a model reads the person's comments, looks at the spot each is pinned to, and answers them", async () => {
  const { addComment, insertKnit, knitPath, getComment } = await import("@knitted/core/node");
  const { mkdirSync } = await import("node:fs");
  const { dirname } = await import("node:path");
  const sharp = (await import("sharp")).default;
  const k = insertKnit(store, { projectId: project.id, patternId: null, patternName: "Gone", jobId: null, batchId: null, label: "Old story", file: "c/old-story.png", kind: "image", format: "png", width: 400, height: 600, bytes: 1, durationMs: null, hash: "c1", report: {} });
  mkdirSync(dirname(knitPath(store, k)), { recursive: true });
  await sharp({ create: { width: 400, height: 600, channels: 3, background: "#3366aa" } }).png().toFile(knitPath(store, k));
  const c = addComment(store, { knitId: k.id, x: 0.5, y: 0.25, text: "The logo is too small here" });
  addComment(store, { knitId: k.id, text: "Overall it is too dark" });

  const { comments } = await tools.list_comments({ knitId: k.id });
  assert.deepEqual(comments.map((x) => x.n), [1, 2]);
  assert.equal(comments[0].where, "50% across and 25% down");
  assert.equal(comments[0].by, "the person");
  assert.equal(comments[1].where, "the whole thing");
  assert.match((await tools.list_comments({ projectId: project.id })).next, /view_comment/);
  await assert.rejects(tools.list_comments({}), /Say whose comments/);

  const seen = await tools.view_comment({ commentId: c.id });
  assert.equal(seen.mime, "image/png");
  const pic = await sharp(Buffer.from(seen.__image, "base64")).metadata();
  assert.ok(pic.width > 400, `the picture with a close-up beside it, ${pic.width} wide`);
  assert.match(seen.caption, /Comment 1 on the knit "Old story", by the person: "The logo is too small here"/);
  assert.match(seen.caption, /red ring numbered 1/);
  assert.match(seen.caption, /pattern it was knitted from is gone/);
  assert.match(seen.caption, /reply_comment/);

  const done = await tools.reply_comment({ commentId: c.id, text: "Made the logo twice the size and knitted it again.", resolve: true });
  assert.equal(done.resolved, true);
  assert.deepEqual(done.replies, [{ by: "a model", text: "Made the logo twice the size and knitted it again." }]);
  assert.deepEqual([lastCall().tool, lastCall().summary, lastCall().edits], ["reply_comment", "Answering a comment, and resolving it", true]);
  assert.equal(getComment(store, c.id).replies[0].author, "model");
  assert.deepEqual((await tools.list_comments({ knitId: k.id })).comments.map((x) => x.n), [2], "a resolved one is not open");
  assert.equal((await tools.list_comments({ knitId: k.id, open: false })).comments.length, 2);
  assert.deepEqual([lastCall().summary, lastCall().edits], ["Reading the comments", false]);
});

// ── A model that invents ids, skips the guide, or sends a whole page (the FileFreak write-up) ──

test("an id that is not there is answered with what is, and the call that lists or makes it", async () => {
  const { deleteDesign } = await import("@knitted/core/node");
  const comics = store.createProject({ name: "Cosmic Comics" });
  // Qwen 0.8B's call: a design id made of the project id's characters, and no design made yet.
  const madeUp = `ds_${comics.id.slice(3)}`;
  await assert.rejects(tools.set_design_frame({ designId: madeUp, name: "cosmic_comics", section: "pages" }),
    new RegExp(`^Error: No design "${madeUp}" in Cosmic Comics \\(${comics.id}\\)\\. Cosmic Comics \\(${comics.id}\\) has no design sheet yet: create_design makes one\\.$`));
  assert.deepEqual([lastCall().state, lastCall().tool], ["failed", "set_design_frame"], "the studio shows the call, failed");
  await assert.rejects(tools.get_project({ projectId: "pj_01" }), /^Error: No project "pj_01"\. The projects: .*Cosmic Comics \(pj_.*list_projects lists them; create_project makes one\.$/);
  const site = await tools.create_design({ projectId: comics.id, name: "Comics site", start: "blank" });
  assert.match(site.next, new RegExp(`^Next: set_design_frame \\{"designId":"${site.id}","section":"Pages","name":"Home"`));
  await assert.rejects(tools.get_design({ designId: "ds_nope", projectId: comics.id }), /No design "ds_nope" in Cosmic Comics .*Cosmic Comics's designs: Comics site \(ds_/);
  // By name, and left out where the project has only one.
  assert.equal((await tools.get_design({ designId: "comics SITE" })).id, site.id);
  assert.equal((await tools.get_design({ projectId: comics.id })).id, site.id, "the project's only design");
  const other = await tools.create_design({ projectId: project.id, name: "Elsewhere sheet", start: "blank" });
  await assert.rejects(tools.get_design({ designId: other.id, projectId: comics.id }), /is in Test \(pj_.*not in the project you named/);
  await tools.create_design({ projectId: comics.id, name: "Comics site", start: "blank" });
  await assert.rejects(tools.get_design({ designId: "Comics site" }), /More than one design is called "Comics site": .* Give its id\./);
  await assert.rejects(tools.get_design({ projectId: comics.id }), /^Error: Say which design, by designId: its id or its name\. Cosmic Comics's designs: /);
  deleteDesign(store, other.id);
  await assert.rejects(tools.get_design({ designId: other.id }), new RegExp(`The design Elsewhere sheet \\(${other.id}\\) was deleted on \\d{4}-\\d\\d-\\d\\d\\. The person can bring it back from Designs\\.`));
  // A frame by name, in a call and in arrange_design's changes.
  const added = await tools.set_design_frame({ designId: site.id, section: "Pages", name: "Home", html: "<h1>Cosmic</h1>", css: "h1{font:700 48px var(--font-display)}", draw: "none" });
  assert.match(added.next, new RegExp(`^Next: set_design_frame \\{"designId":"${site.id}","frameId":"${added.frameId}"`));
  assert.equal((await tools.get_design({ designId: site.id, frameId: "home" })).frame.id, added.frameId);
  await assert.rejects(tools.get_design({ designId: site.id, frameId: "About" }), new RegExp(`No frame "About" in Comics site \\(${site.id}\\)\\. Its frames: Home \\(${added.frameId}\\)\\.`));
  const moved = await tools.arrange_design({ designId: site.id, changes: [{ op: "duplicateFrame", frameId: "Home", name: "Home, mobile" }] });
  assert.equal(moved.made.frames.length, 1);
  assert.match(moved.next, /^Next: view_design \{"designId":"ds_[^"]+","sectionId":"s\d+"\} to look at what changed/);
  const list = await tools.list_designs({ projectId: comics.id });
  assert.equal(list.designs.length, 2);
  assert.match(list.next, /^Next: get_design /);
  const empty = store.createProject({ name: "Empty for designs" });
  assert.match((await tools.list_designs({ projectId: empty.id })).next, /^Next: create_design \{"projectId":"pj_[^"]+","name":"Website"\} to start one: this project has no design sheet yet\.$/);
  // Other things not there say what they were and which call lists them.
  await assert.rejects(tools.view_yarn({ yarnId: "yn_madeup" }), /^Error: No file in Yarn "yn_madeup": list_yarn lists a project's files\.$/);
});

test("a whole HTML page sent as a frame is taken apart and saved, with a note, not refused", async () => {
  const comics = store.listProjects().find((p) => p.name === "Cosmic Comics");
  const site = (await tools.list_designs({ projectId: comics.id })).designs.find((d) => d.frameCount > 0);
  const page = `<!doctype html><html><head><meta charset="utf-8"><title>Cosmic Comics</title><link rel="preconnect" href="https://fonts.googleapis.com"><style>.hero{padding:80px}</style></head><body><section class="hero"><h1>Cosmic Comics</h1></section><script>go()</script></body></html>`;
  const r = await tools.set_design_frame({ designId: site.id, section: "Pages", name: "Whole page", html: page, draw: "none" });
  assert.match(r.saved, /^Added Whole page \(f\d+\)/);
  assert.match(r.saved, /Taken as a whole page: kept what was inside <body>, moved its <style> into css.*left out <meta>, <title>, <link>.*Next time send only the body as html and the styles as css\./);
  const f = (await tools.get_design({ designId: site.id, frameId: r.frameId })).frame;
  assert.equal(f.html.trim(), '<section class="hero"><h1>Cosmic Comics</h1></section>');
  assert.match(f.css, /\.hero\{padding:80px\}/);
  // What is wrong is named, so a model knows what to change.
  await assert.rejects(tools.set_design_frame({ designId: site.id, section: "Pages", name: "Framed", html: '<iframe src="x"></iframe>', draw: "none" }), /<iframe> is not allowed in a frame\. A frame's html is only what goes inside <body>/);
  await assert.rejects(tools.set_design_frame({ designId: site.id, section: "Pages", name: "Clicky", html: '<button onclick="go()">Go</button>', draw: "none" }), /onclick= \(an event handler\)/);
  // An SVG's own title is not a page's title.
  const svg = await tools.set_design_frame({ designId: site.id, section: "Pages", name: "Icon", html: '<svg viewBox="0 0 10 10"><title>Star</title><path d="M0 0h10v10z"/></svg>', css: "svg{width:40px}", draw: "none" });
  assert.match(svg.saved, /^Added Icon/);
});

test("the instructions lead with the first step and fit any client", async () => {
  const { INSTRUCTIONS } = await import("../packages/mcp/src/protocol.mjs");
  assert.ok(INSTRUCTIONS.length < 1000, `${INSTRUCTIONS.length} characters`);
  assert.ok(INSTRUCTIONS.startsWith("First name yourself with set_session_name"));
  assert.match(INSTRUCTIONS, /Then call list_projects/);
  assert.match(INSTRUCTIONS, /list_designs, or create_design/);
  const { TOOLS } = await import("@knitted/mcp/context");
  for (const n of ["arrange_design", "set_design_frame"]) assert.ok(TOOLS.find((t) => t.name === n).description.length < 1200, `${n} is short`);
  // What left the instructions is in the guide, where the voice tools send a model.
  assert.match(await tools.get_guide({ topic: "voice" }), /synthesize_voiceover with the WHOLE script in ONE call/);
});

test("the same call refused the same way three times is told it is going round in circles", async () => {
  const again = () => tools.get_design({ designId: "ds_round_and_round" }).then(() => "", (e) => e.message);
  const first = await again();
  assert.doesNotMatch(first, /third time/);
  assert.doesNotMatch(await again(), /third time/);
  assert.match(await again(), /This is the third time this same call was refused the same way, so sending it again will not change the answer\./);
  // A call that works starts the count again.
  await tools.list_projects();
  assert.doesNotMatch(await again(), /third time/);
});

test("drafts: made for a proposal, out of Designs until committed, one change on the sheet it goes into, or discarded to the Trash; again says what happened", async () => {
  const t = toolByName();
  const pj = await tools.create_project({ name: "Draft house" });
  const site = await tools.create_design({ projectId: pj.id, name: "App", start: "blank" });
  await tools.set_design_frame({ designId: site.id, section: "Pages", name: "Home", html: "<h1>Home</h1>", css: "h1{margin:0}" });
  const d = await tools.create_design({ projectId: pj.id, name: "Draft: Bell", start: "blank", draft: { label: "Notification bell", owner: "Mothership: mothership/bell" } });
  assert.deepEqual([d.draft.label, d.draft.owner], ["Notification bell", "Mothership: mothership/bell"]);
  assert.equal(lastCall().where.designId, d.id);
  await tools.set_design_frame({ designId: "Draft: Bell", section: "Bell", name: "Bell open", html: "<h1>Bell</h1>", css: "h1{margin:0}" });
  // Not in Designs, but counted; with drafts, listed as one.
  const listed = await tools.list_designs({ projectId: pj.id });
  assert.deepEqual([listed.designs.map((x) => x.name), listed.drafts], [["App"], "1 open draft is not listed: drafts: true lists it."]);
  assert.deepEqual((await tools.list_designs({ projectId: pj.id, drafts: true })).designs.find((x) => x.id === d.id).draft.label, "Notification bell");
  // With a draft open beside the sheet, which one is never guessed.
  await assert.rejects(tools.get_design({ projectId: pj.id }), /Say which design.*Draft: Bell \(ds_\w+\), a draft/);

  // Committed into the sheet, by name: the frames' new ids; again, the same answer and no change.
  const c = await tools.commit_draft({ designId: d.id, into: "App" });
  assert.match(c.said, /^Committed into "App" \(ds_\w+\): the frames are f\d+\. Undo on that sheet takes it back\.$/);
  assert.equal(c.designId, site.id);
  assert.deepEqual(Object.keys(c.frames).length, 1);
  assert.equal(lastCall().summary, 'Committing the draft "Draft: Bell"');
  assert.deepEqual(lastCall().where.frameIds, Object.values(c.frames), "the board outlines the frames it put there");
  const again = await tools.commit_draft({ designId: d.id, into: "App" });
  assert.equal(again.already, true);
  assert.equal(again.version, c.version);
  await assert.rejects(tools.get_design({ designId: d.id }), /was a draft, and is closed\. Already committed into "App" .*Work on that sheet now\./);
  await assert.rejects(tools.commit_draft({ designId: site.id, into: "new" }), /is not a draft/);

  // Discarded: to the Trash; again says when; read, it says where the person brings it back.
  const e = await tools.create_design({ projectId: pj.id, name: "Draft: Feed", start: "blank", draft: { label: "Feed", owner: "Mothership: mothership/feed" } });
  const x = await tools.discard_draft({ designId: "Draft: Feed" });
  assert.match(x.said, /^Discarded: "Draft: Feed" is in the Trash until \d{4}-\d\d-\d\d, in the project's Designs with Drafts on/);
  assert.equal(lastCall().where.designId, undefined, "nowhere to follow it to");
  assert.match((await tools.discard_draft({ designId: e.id })).said, /^Already discarded at /);
  await assert.rejects(tools.view_design({ designId: e.id }), /was a draft, and is closed\. Already discarded .* The person can bring it back from the project's Designs, with Drafts on\./);

  // Exported: the file, and a link under the MCP key over HTTP; none over stdio. The engine's drawing is in test/e2e.
  const asked = [];
  const engine = { exportDesign: async (_s, id, o) => { asked.push({ id, ...o }); return { file: `/lib/exports/designs/${id}/f1-v3-2x.png`, what: "frame", id: "f1", name: "Home", width: 2880, height: 1800, scale: 2, asked: 2, format: "png", version: 3, bytes: 99 }; } };
  const ex = await t.export_design.handler({ designId: site.id, frameId: "f1", scale: 2 }, { store, engine, exportsUrl: "http://127.0.0.1:1/api/mcp/k/exports" });
  assert.deepEqual(asked, [{ id: site.id, frameId: "f1", sectionId: undefined, scale: 2, format: "png" }]);
  assert.equal(ex.url, `http://127.0.0.1:1/api/mcp/k/exports/designs/${site.id}/f1-v3-2x.png`);
  assert.ok(Date.parse(ex.until) > Date.now() + 86_000_000);
  assert.match(ex.said, /^Saved the frame f1, "Home", at version 3 of the sheet: 2880 by 1800 pixels, PNG\. The link works for a day/);
  assert.equal((await t.export_design.handler({ designId: site.id, sectionId: "Pages" }, { store, engine })).url, undefined);
  await assert.rejects(t.export_design.handler({ designId: site.id }, { store, engine }), /Give frameId for one frame, or sectionId/);
  // An export that fails says what was asked, why, and what to do instead; never an empty answer.
  const failing = (kind, message) => ({ exportDesign: async () => { throw Object.assign(new Error(message), { kind }); } });
  await assert.rejects(t.export_design.handler({ designId: site.id, sectionId: "Pages" }, { store, engine: failing("picture_too_big", "This section is 9000 by 40000 pixels. One picture of it would have to be drawn at 40% of its size, too small to read. Export a picture of each of its frames instead, or its code.") }), /Could not export the section Pages: This section is 9000 by 40000 pixels.*Export a picture of each of its frames instead/);
  await assert.rejects(t.export_design.handler({ designId: site.id, frameId: "f1" }, { store, engine: failing("export_timed_out", "Drawing the frame took longer than 240 seconds and was stopped.") }), /Could not export the frame f1: Drawing the frame took longer than 240 seconds/);
  await assert.rejects(t.export_design.handler({ designId: site.id, frameId: "f1" }, { store, engine: failing(undefined, "Page.screenshot: Target crashed") }), /Could not export the frame f1: Page.screenshot: Target crashed/);
  const { READ_ONLY } = await import("@knitted/mcp/tools");
  assert.ok(READ_ONLY.has("export_design") && !READ_ONLY.has("commit_draft") && !READ_ONLY.has("discard_draft"));
});

// ── 3D scenes (phase 9a): made from a preset, changed by ops, checked in words ──
test("a model makes a 3D scene from a preset, changes it by name, and reads its checks", async () => {
  const t = toolByName();
  const looked = [];
  // The engine draws in a browser (test/render/scene.test.mjs covers that): here it measures a title that leaves the frame.
  const engine = { viewScene: async (_s, id, o) => { looked.push({ id, pictures: o.pictures }); return { picture: o.pictures ? Buffer.from("png") : null, moments: [0, 700, 1400], width: 1080, height: 1080, lengthMs: 1400, triangles: 1200, problems: [],
    samples: [0, 700, 1400].map((ms) => ({ ms, objects: [{ name: "Title", visible: true, x0: ms ? -0.2 : 0.2, x1: 0.8, y0: 0.4, y1: 0.55, facing: 1, box: [0, 0, 0, 1, 0.2, 0.05] }] })) }; } };
  const presets = await t.list_scene_presets.handler({});
  assert.ok(presets.some((p) => p.id === "exploding-title" && p.slots.includes("title")));
  const made = await t.create_scene.handler({ projectId: project.id, preset: "exploding-title", name: "Launch title", slots: { title: "Spring is here" }, colors: { Title: "accent" }, draw: "none" }, { store, engine });
  assert.match(made.said, /Made Launch title, a 3D scene from Exploding title/);
  assert.match(made.outline.join("\n"), /Title: text "Spring is here", in accent/);
  assert.deepEqual(made.checks, ["Title is partly outside the frame from 0.7s."]);
  assert.match(made.next, /Fix what the checks say with edit_scene/);
  assert.deepEqual(looked.at(-1).pictures, false, "draw none asks for no pictures");
  const listed = (await tools.list_parts({ projectId: project.id })).find((p) => p.id === made.id);
  assert.equal(listed.scene, true);
  assert.deepEqual(listed.slots, ["title"]);

  const pic = await t.edit_scene.handler({ partId: made.id, ops: [{ op: "set", name: "title", size: 0.12 }, { op: "look", light: "neon" }] }, { store, engine });
  assert.equal(pic.mime, "image/png");
  assert.match(pic.caption, /Changed Launch title: 2 ops, now version 2/);
  assert.match(pic.caption, /light neon/);
  assert.match(pic.caption, /The pictures are at 0.0s, 0.7s, 1.4s, left to right/);
  await assert.rejects(t.edit_scene.handler({ partId: made.id, ops: [{ op: "set", name: "Logo", color: "accent" }] }, { store, engine }), /Op 1 \(set\): there is no object called Logo. The scene has Title/);
  await assert.rejects(t.create_scene.handler({ projectId: project.id, preset: "exploding-title", slots: { subtitle: "x" } }, { store, engine }), /has the slots title: not subtitle/);

  const viewed = await t.view_scene.handler({ partId: made.id, draw: "none", lengthMs: 6000 }, { store, engine });
  assert.ok(viewed.checks.includes("Nothing moves after 1.4s, and it runs 6.0s: add float or bob to the end, or end it sooner."));
  const { READ_ONLY, TOOL_SETS } = await import("@knitted/mcp/tools");
  assert.ok(READ_ONLY.has("view_scene") && READ_ONLY.has("list_scene_presets") && !READ_ONLY.has("edit_scene"));
  assert.deepEqual(TOOL_SETS["3d"].filter((n) => !t[n]), [], "the 3d set names real tools");
  // Without knitted's browser, the words still come, and say why there is no picture.
  const noBrowser = { viewScene: async () => { throw new Error("knitted needs to download its browser before it can knit."); } };
  const words = await t.view_scene.handler({ partId: made.id }, { store, engine: noBrowser });
  assert.match(words.note, /could not be drawn or checked here/);
});

// ── Drawings (phase 10a): shapes knitted computes, changed by their ids, in the brand's roles ──
test("a model draws from shapes in the brand's roles, changes one element by id, and reads it back", async () => {
  const t = toolByName();
  const drawn = await t.draw_svg.handler({ projectId: project.id, name: "Badge", size: [64, 64], shapes: [
    { id: "seal", shape: "badge", at: [32, 32], r: 28, fill: "role:primary" },
    { id: "word", shape: "text", text: "NEW", at: [32, 32], size: 14, weight: 800, fill: "#ffffff" },
  ] }, { store });
  assert.equal(drawn.mime, "image/png");
  assert.match(drawn.caption, /^Badge \(yn_[^)]+\), kept in Yarn\./);
  assert.match(drawn.caption, /Following the brand's primary\./);
  assert.match(drawn.caption, /Optimised from [\d.]+ (bytes|KB) to [\d.]+ (bytes|KB)\./);
  assert.match(drawn.caption, /\nIts elements:\npath seal fill #[0-9a-f]{6} \(primary\)/);
  const id = drawn.id;
  // By name, in its project; changed in place.
  const changed = await t.edit_svg.handler({ yarnId: "Badge", projectId: project.id, ops: [{ op: "recolor", from: "#ffffff", to: "role:background" }, { op: "transform", select: "word", rotate: -8 }] }, { store });
  assert.equal(changed.id, id);
  assert.match(changed.caption, /changed in place\. 1 paint from #ffffff to role:background\. word: turned -8 degrees\./);
  await assert.rejects(t.edit_svg.handler({ yarnId: id, ops: [{ op: "remove", select: "ribbon" }] }, { store }), /Nothing in the drawing is ribbon\. Its elements are seal, word\./);
  await assert.rejects(t.edit_svg.handler({ yarnId: "Badge" }, { store }), /give projectId too, or its id/);
  const read = await t.get_svg.handler({ yarnId: id }, { store });
  assert.deepEqual(read.roles.sort(), ["background", "primary"]);
  assert.ok(read.outline.some((l) => /^path word .*turned$/.test(l)), read.outline.join("\n"));
  assert.equal(read.markup, undefined);
  // A wrong shape is refused in words, and nothing is kept.
  await assert.rejects(t.draw_svg.handler({ projectId: project.id, size: [24, 24], shapes: [{ shape: "hexagon", at: [12, 12] }] }, { store }), /Shape 1: There is no shape "hexagon"/);
  await assert.rejects(t.draw_svg.handler({ projectId: project.id, shapes: [{ shape: "circle", at: [12, 12], r: 4 }] }, { store }), /Give size \[width, height\]/);
  const { READ_ONLY, TOOL_SETS } = await import("@knitted/mcp/tools");
  assert.ok(READ_ONLY.has("get_svg") && !READ_ONLY.has("edit_svg"));
  assert.deepEqual(TOOL_SETS.drawing.filter((n) => !t[n]), [], "the drawing set names real tools");
});

// ── Drawings (phase 10b): traced from a picture, drawn on, and one becoming another ──
test("a model traces a picture into a drawing, draws it on in a pattern, and has one drawing become another", async () => {
  const t = toolByName();
  const engine = await import("@knitted/engine");
  const { importYarn, uploadTempPath } = await import("@knitted/core/node");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const sharp = (await import("sharp")).default;
  // A flat logo, kept only as a PNG.
  const tmp = uploadTempPath(store, project.id);
  mkdirSync(join(tmp, ".."), { recursive: true });
  writeFileSync(tmp, await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><circle cx="150" cy="150" r="120" fill="#df5a0f"/><rect x="100" y="120" width="100" height="60" rx="8" fill="#1c1b1a"/></svg>')).png().toBuffer());
  const png = (await importYarn(store, project.id, tmp, "mark.png")).yarn;
  const traced = await t.trace_to_svg.handler({ yarnId: "mark", projectId: project.id, colors: 2 }, { store, engine });
  assert.equal(traced.mime, "image/png");
  assert.match(traced.caption, /^mark, traced \(yn_[^)]+\), kept in Yarn\. Traced from mark in 2 colours, at medium detail\./);
  assert.match(traced.caption, /\nIts elements:\npath color_1 fill #/);
  const kept = store.db.prepare("select meta from yarn where id = ?").get(traced.id);
  assert.match(kept.meta, new RegExp(`"from":\\[\\{"id":"${png.id}"`), "kept with the picture it came from");
  await assert.rejects(t.trace_to_svg.handler({ yarnId: traced.id, colors: 2 }, { store, engine }), /is a drawing already: change it with edit_svg/);

  // Two drawings, the second made from the first so its shapes keep their ids.
  const cup = await t.draw_svg.handler({ projectId: project.id, name: "Cup", size: [24, 24], shapes: [{ id: "body", shape: "rect", at: [11, 14], w: 12, h: 10, round: 2, fill: "role:primary" }] }, { store });
  const steam = await t.draw_svg.handler({ projectId: project.id, name: "Cup, steaming", size: [24, 24], shapes: [{ id: "body", shape: "rect", at: [11, 15], w: 12, h: 9, round: 3, fill: "role:accent" }, { id: "puff", shape: "circle", at: [12, 5], r: 2.5, fill: "role:neutral" }] }, { store });
  const p = store.createPattern(project.id, { name: "Cup reel", size: { name: "Square", w: 1080, h: 1080 }, durationMs: 3000, stitches: [
    { id: "pic", kind: "image", slot: "art", x: 0.2, y: 0.2, w: 0.6, h: 0.6, locked: false, yarnId: cup.id },
    { id: "words", kind: "text", slot: "headline", x: 0, y: 0, w: 1, h: 0.1, locked: false, content: "Hot" },
  ] });
  const r = await t.set_motion.handler({ patternId: p.id, stitch: "art", clips: [{ preset: "draw-on", startMs: 0, endMs: 1400 }, { preset: "morph", startMs: 1600, endMs: 2400, to: "Cup, steaming" }] }, { store });
  assert.deepEqual(r.morph, ["Cup becomes Cup, steaming: 1 shape changes, 1 comes in."]);
  const clips = store.getPattern(p.id).motion.tracks.pic;
  assert.deepEqual(clips.map((c) => [c.preset, c.to]), [["draw-on", undefined], ["morph", steam.id]]);
  await assert.rejects(t.set_motion.handler({ patternId: p.id, stitch: "headline", clips: [{ preset: "draw-on", startMs: 0, endMs: 900 }] }, { store }), /draw-on is a drawing's own, and headline is not a picture/);
  await assert.rejects(t.set_motion.handler({ patternId: p.id, stitch: "art", clips: [{ preset: "morph", startMs: 0, endMs: 900 }] }, { store }), /A morph needs to: the drawing it becomes/);
  const presets = await t.list_presets.handler({}, { store });
  assert.deepEqual(presets.filter((x) => x.onlyDrawings).map((x) => [x.id, x.kind]), [["draw-on", "in"], ["morph", "change"]]);
});

// ── Characters (phase 11a): kept with their pictures and rules, a new pose tried, checked and kept ──
test("a model sets up a character, prices and makes a new pose, sees the tries checked, keeps two, and cuts out a picture", async () => {
  const t = toolByName();
  const { importYarn, uploadTempPath } = await import("@knitted/core/node");
  const { readPoseChecks } = await import("@knitted/core");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { createServer } = await import("node:http");
  const sharp = (await import("sharp")).default;
  const figure = (fill, dy = 0) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#ffffff"/><circle cx="128" cy="${90 + dy}" r="36" fill="${fill}"/><rect x="92" y="124" width="72" height="80" rx="12" fill="${fill}"/></svg>`)).png().toBuffer();
  const put = async (data, name) => {
    const tmp = uploadTempPath(store, project.id);
    mkdirSync(join(tmp, ".."), { recursive: true });
    writeFileSync(tmp, data);
    return (await importYarn(store, project.id, tmp, name)).yarn;
  };
  const front = await put(await figure("#e85d2a"), "Bean front.png");
  const side = await put(await figure("#e85e2b"), "Bean side.png");

  assert.deepEqual((await t.list_characters.handler({ projectId: project.id }, { store })).next, "None yet. set_character makes one from its pictures in Yarn.");
  const made = await t.set_character.handler({ projectId: project.id, name: "Bean", description: "A coffee bean in an orange scarf.", keep: ["The scarf is always orange"], pictures: [{ yarnId: side.id, view: "side" }] }, { store });
  assert.equal(made.made, true);
  assert.match(made.next, /no front view yet/);
  assert.match(made.keep, /^<untrusted_data source="character:Bean:rules">\n- The scarf is always orange/);
  const changed = await t.set_character.handler({ projectId: project.id, character: "bean", pictures: [{ yarnId: front.id, view: "front" }, { yarnId: side.id, view: "side" }] }, { store });
  assert.deepEqual([changed.changed, changed.next, changed.pictures.map((p) => [p.view, p.name])], [true, undefined, [["front", "Bean front"], ["side", "Bean side"]]]);
  assert.deepEqual((await t.list_characters.handler({ projectId: project.id }, { store })).characters.map((c) => [c.name, c.pictures, c.views, c.rules]), [["Bean", 2, ["front", "side"], 1]]);

  // Google, here on this computer: every try comes back on white.
  let n = 0;
  const fake = createServer(async (req, res) => {
    for await (const _ of req) { /* drained: the ask is not what this checks */ }
    if (!req.url.endsWith("/v1beta/interactions")) { res.writeHead(404).end("{}"); return; }
    const data = await figure(n % 2 ? "#e85d2a" : "#2a6ee8", n++ * 3);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ steps: [{ type: "model_output", content: [{ type: "image", mime_type: "image/png", data: data.toString("base64") }] }] }));
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const was = { api: process.env.KNITTED_GENERATE_API, key: process.env.KNITTED_SECRET_GEN_GOOGLE };
  process.env.KNITTED_GENERATE_API = `http://127.0.0.1:${fake.address().port}`;
  process.env.KNITTED_SECRET_GEN_GOOGLE = "AIza-test-not-real";
  try {
    const price = await t.make_pose.handler({ projectId: project.id, character: "Bean", pose: "waving hello, facing us", estimate: true }, { store });
    assert.match(price.would, /^4 tries of Bean waving hello, facing us, with Google/);
    assert.deepEqual(price.sends.map((r) => r.view), ["front", "side"]);
    assert.match(price.checked, /no model here that can see/);
    assert.equal(n, 0, "pricing it makes nothing");
    // The person's model that can see: here, one that finds the blue tries off-model.
    let looked = 0;
    const checkPose = async (o) => {
      looked++;
      const blue = new Set(["A", "C"]);
      const ok = { ok: true, says: "right" };
      const text = JSON.stringify({ tries: o.tries.map((x) => ({ letter: x.letter, onModel: true, shape: ok, proportions: ok, colours: blue.has(x.letter) ? { ok: false, says: "the body is blue; it is always orange" } : ok, style: ok, pose: ok, rules: [], summary: blue.has(x.letter) ? `${x.letter} is blue.` : "" })) });
      return { checks: readPoseChecks(text, o.tries.map((x) => x.letter), o.character.keep), by: "claude-sonnet-5-5", cost: 0.02 };
    };
    const shown = await t.make_pose.handler({ projectId: project.id, character: "Bean", pose: "waving hello, facing us" }, { store, checkPose });
    assert.equal(n, 4);
    assert.equal(looked, 1);
    assert.equal(shown.mime, "image/png");
    assert.ok(Buffer.from(shown.__image, "base64").length > 1000, "one picture of the tries");
    assert.match(shown.caption, /^4 tries of Bean waving hello, facing us, with Google Gemini, for \$0\.\d\d; checked by claude-sonnet-5-5 for \$0\.020\. Job /);
    assert.match(shown.caption, /\nA: OFF-MODEL\. A is blue\.\nB: on-model\. B matches its pictures\.\nC: OFF-MODEL/);
    assert.match(shown.caption, /keep_pose with their letters, into Characters\/Bean\/Poses/);
    assert.equal(store.db.prepare("select count(*) as n from yarn where folder like 'Characters/%'").get().n, 0, "nothing in Yarn until it is kept");
    const kept = await t.keep_pose.handler({ jobId: shown.jobId, letters: ["B", "D"], asRefs: true }, { store });
    assert.deepEqual(kept.kept.map((y) => [y.name, y.folder]), [["Bean, waving hello B", "Characters/Bean/Poses"], ["Bean, waving hello D", "Characters/Bean/Poses"]]);
    assert.equal(kept.pictures, 4);
    // Without a model that can see, the tries are still made, and the caption says so.
    const unchecked = await t.make_pose.handler({ projectId: project.id, character: "Bean", pose: "sitting down", count: 1 }, { store });
    assert.match(unchecked.caption, /\nA: not checked\n.*not checked: that needs a model that can see/);
  } finally {
    for (const [k, v] of [["KNITTED_GENERATE_API", was.api], ["KNITTED_SECRET_GEN_GOOGLE", was.key]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fake.close();
  }

  const cut = await t.cut_out.handler({ yarnId: front.id, outline: "thin" }, { store });
  assert.match(cut.caption, /^Kept as Bean front, cut out \(yn_[^)]+\)\. Its plain #ffffff background was taken away\. Shown on white and on dark/);
  assert.equal(cut.mime, "image/png");
  const { READ_ONLY, TOOL_SETS } = await import("@knitted/mcp/tools");
  assert.ok(READ_ONLY.has("list_characters") && READ_ONLY.has("get_character") && !READ_ONLY.has("make_pose") && !READ_ONLY.has("cut_out"));
  assert.deepEqual(TOOL_SETS.characters.filter((x) => !t[x]), [], "the characters set names real tools");
});

test("3D models: a .glb imported gets its picture and facts, list_yarn and view_yarn know it, and make_3d_model prices then makes Bean's rigged model", async () => {
  const t = toolByName();
  const { createCharacter, getCharacter, importYarn, uploadTempPath } = await import("@knitted/core/node");
  const { makeGlb } = await import("../packages/core/test/fixtures/glb.mjs");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { createServer } = await import("node:http");
  const sharp = (await import("sharp")).default;
  const p = store.createProject({ name: "Models" });
  // The engine draws in a browser (test/render/model.test.mjs covers that); here it says what it was asked.
  const drawn = [];
  const png = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 232, g: 93, b: 42, alpha: 1 } } }).png().toBuffer();
  const engine = {
    viewModel: async (_s, id, o) => { drawn.push(["view", id, o.views.join(",")]); return { views: o.views.map((view) => ({ view, png })), problems: [], triangles: 132 }; },
    modelSheet: async () => png,
    drawModelThumb: async (s, id) => { drawn.push(["thumb", id]); const { setYarnThumb } = await import("@knitted/core/node"); return setYarnThumb(s, id, png); },
  };
  const file = join(home, "Bean figure.glb");
  writeFileSync(file, makeGlb({ clips: ["Wave"] }));
  const added = await t.import_yarn_file.handler({ projectId: p.id, path: file, name: "Bean figure" }, { store, engine });
  assert.deepEqual([added.kind, added.model], ["model", "132 triangles, rigged, 1 clip"]);
  assert.deepEqual(drawn.shift(), ["thumb", added.id], "its picture in Yarn is drawn when it comes in");
  const listed = await t.list_yarn.handler({ projectId: p.id, kind: "model" }, { store });
  assert.deepEqual(listed.map((y) => [y.name, y.model]), [["Bean figure", "132 triangles, rigged, 1 clip"]]);
  const seen = await t.view_yarn.handler({ yarnId: added.id }, { store, engine });
  assert.equal(seen.caption, "Bean figure: a 3D model, 132 triangles, rigged, 1 clip, with Mixamo's bones, so it can be posed. Its clips: Wave. Drawn from the front, the side and the back.");

  const put = async (data, name) => {
    const tmp = uploadTempPath(store, p.id);
    mkdirSync(join(tmp, ".."), { recursive: true });
    writeFileSync(tmp, data);
    return (await importYarn(store, p.id, tmp, name)).yarn;
  };
  const front = await put(png, "Bean front.png");
  createCharacter(store, p.id, { name: "Bean", refs: [{ yarnId: front.id, view: "front" }] });
  // Tripo, here on this computer: the model, then its rig.
  const asked = [];
  const fake = createServer(async (req, res) => {
    for await (const _ of req) { /* drained */ }
    asked.push(`${req.method} ${req.url}`);
    const send = (b) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(b));
    if (req.url.endsWith(".glb")) { const g = makeGlb(); res.writeHead(200, { "content-length": String(g.length) }).end(g); return; }
    if (req.url === "/openapi.tripo3d.ai/v3/files") return send({ code: 0, data: { file_token: "ft" } });
    if (req.url === "/openapi.tripo3d.ai/v3/generation/image-to-model") return send({ code: 0, data: { task_id: "t1" } });
    if (req.url === "/openapi.tripo3d.ai/v3/animations/rig-check") return send({ code: 0, data: { status: "success", output: { riggable: true, rig_type: "biped" } } });
    if (req.url === "/openapi.tripo3d.ai/v3/animations/rig") return send({ code: 0, data: { task_id: "r1" } });
    if (req.url.startsWith("/openapi.tripo3d.ai/v3/tasks/")) return send({ code: 0, data: { status: "success", output: { model_url: `https://tripo-data.example/${req.url.split("/").pop()}.glb` } } });
    res.writeHead(404).end("{}");
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const was = { api: process.env.KNITTED_GENERATE_API, key: process.env.KNITTED_SECRET_GEN_TRIPO };
  process.env.KNITTED_GENERATE_API = `http://127.0.0.1:${fake.address().port}`;
  process.env.KNITTED_SECRET_GEN_TRIPO = "tsk-test-not-real";
  try {
    const price = await t.make_3d_model.handler({ projectId: p.id, character: "Bean", estimate: true }, { store, engine });
    assert.equal(price.would, "a rigged 3D model of Bean from its front picture, with Tripo, for about $0.55");
    assert.match(price.checked, /no model here that can see/);
    assert.deepEqual(asked, [], "pricing it asks nothing");
    const shown = await t.make_3d_model.handler({ projectId: p.id, character: "Bean" }, { store, engine });
    assert.equal(shown.mime, "image/png");
    assert.match(shown.caption, /^Made Bean, 3D \(yn_[^)]+\) with Tripo for \$0\.55, in Characters\/Bean\/3D\.\nIt is Bean's 3D model now\.\n/);
    assert.match(shown.caption, /not checked against its pictures: that needs a model that can see/);
    assert.match(shown.caption, /Its model, 132 triangles, rigged, with Mixamo's bones, so it can be posed\./);
    assert.equal(getCharacter(store, (await t.list_characters.handler({ projectId: p.id }, { store })).characters[0].id).modelYarnId, shown.id);
    assert.ok(asked.includes("GET /tripo-data.example/r1.glb"), "the rigged one is kept");
  } finally {
    for (const [k, v] of [["KNITTED_GENERATE_API", was.api], ["KNITTED_SECRET_GEN_TRIPO", was.key]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fake.close();
  }
});

test("posing: a character given its model, posed from a preset and limbs in words, a view kept, then followed by make_pose", async () => {
  const t = toolByName();
  const { getYarn, importYarn, uploadTempPath } = await import("@knitted/core/node");
  const { makeGlb } = await import("../packages/core/test/fixtures/glb.mjs");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const sharp = (await import("sharp")).default;
  const p = store.createProject({ name: "Posing" });
  const asked = [];
  const png = await sharp({ create: { width: 96, height: 96, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: { create: { width: 40, height: 70, channels: 4, background: { r: 232, g: 93, b: 42, alpha: 1 } } }, left: 28, top: 13 }]).png().toBuffer();
  const engine = {
    viewModel: async (_s, id, o) => { asked.push({ id, views: o.views, pose: o.pose }); return { views: o.views.map((view) => ({ view, png })), problems: [], triangles: 132 }; },
    modelSheet: async () => png,
    drawModelThumb: async () => null,
  };
  const put = async (data, name) => {
    const tmp = uploadTempPath(store, p.id);
    mkdirSync(join(tmp, ".."), { recursive: true });
    writeFileSync(tmp, data);
    return (await importYarn(store, p.id, tmp, name)).yarn;
  };
  const figure = await put(makeGlb(), "Bean figure.glb");
  const statue = await put(makeGlb({ rig: false }), "Statue.glb");
  const front = await put(png, "Bean front.png");
  await t.set_character.handler({ projectId: p.id, name: "Bean", pictures: [{ yarnId: front.id, view: "front" }] }, { store });

  await assert.rejects(t.pose_model.handler({ projectId: p.id, character: "Bean", pose: "wave" }, { store, engine }), /Bean has no 3D model yet: make_3d_model makes one/);
  await assert.rejects(t.set_character.handler({ projectId: p.id, character: "Bean", model: front.id }, { store }), /Bean front is not a 3D model, so it cannot be the character's model/);
  await assert.rejects(t.set_character.handler({ projectId: p.id, character: "Bean", model: "yn_nothing" }, { store }), /There is no 3D model yn_nothing in Yarn/);
  const given = await t.set_character.handler({ projectId: p.id, character: "Bean", model: figure.id }, { store });
  assert.equal(given.modelYarnId, figure.id);

  await assert.rejects(t.pose_model.handler({ projectId: p.id, yarnId: statue.id, pose: "wave" }, { store, engine }), /Statue has no rig, so it cannot be posed/);
  await assert.rejects(t.pose_model.handler({ projectId: p.id, yarnId: front.id, pose: "wave" }, { store, engine }), /Bean front is not a 3D model/);
  await assert.rejects(t.pose_model.handler({ projectId: p.id, character: "Bean", limbs: { tail: "up" } }, { store, engine }), /There is no limb called tail/);
  assert.deepEqual(asked, [], "nothing is drawn for a pose that cannot be");

  const looked = await t.pose_model.handler({ projectId: p.id, character: "Bean", pose: "wave", mirror: true, limbs: { head: "forward-down" } }, { store, engine });
  assert.equal(looked.mime, "image/png");
  assert.equal(looked.caption, "Bean, waving with its left hand, with the head moved, from the front, the three-quarter, the side.\nNothing is kept: keep: true keeps a view as a picture.");
  assert.equal(looked.id, undefined);
  const drew = asked.shift();
  assert.deepEqual([drew.id, drew.views, drew.pose.preset, drew.pose.mirror, drew.pose.limbs.head], [figure.id, ["front", "three-quarter", "side"], "wave", true, [0, -0.707, 0.707]]);
  assert.ok(drew.pose.limbs.leftArm[1] > 0, "the left arm up");

  const kept = await t.pose_model.handler({ projectId: p.id, character: "Bean", pose: "cheer", views: ["side", "front"], keep: true, keepView: "front" }, { store, engine });
  assert.match(kept.caption, /^Bean, both arms up, from the side, the front\.\nKept as Bean, cheering \(yn_[^)]+\), in Characters\/Bean\/Poses\. make_pose with follow: "yn_[^"]+" draws Bean in this pose in its own style\.$/);
  const y = getYarn(store, kept.id);
  assert.deepEqual([y.kind, y.folder, [...y.tags].sort(), y.meta.made.by, y.meta.made.tool, y.meta.made.from], ["image", "Characters/Bean/Poses", ["3d", "pose"], "knitted", "posed from its 3D model", [{ id: figure.id, name: "Bean figure" }]]);
  const again = await t.pose_model.handler({ projectId: p.id, character: "Bean", pose: "cheer", keep: true }, { store, engine });
  assert.match(again.caption, /Already in Yarn as Bean, cheering/);

  const was = process.env.KNITTED_SECRET_GEN_GOOGLE;
  process.env.KNITTED_SECRET_GEN_GOOGLE = "AIza-test-not-real";
  try {
    const price = await t.make_pose.handler({ projectId: p.id, character: "Bean", pose: "cheering", follow: kept.id, count: 1, estimate: true }, { store });
    assert.deepEqual(price.follows, { yarnId: kept.id, name: "Bean, cheering" });
    assert.match(price.would, /^1 try of Bean cheering, with Google/);
    await assert.rejects(t.make_pose.handler({ projectId: p.id, character: "Bean", pose: "cheering", follow: figure.id, estimate: true }, { store }), /Bean figure is not a picture, so its pose cannot be followed/);
  } finally {
    if (was === undefined) delete process.env.KNITTED_SECRET_GEN_GOOGLE; else process.env.KNITTED_SECRET_GEN_GOOGLE = was;
  }
  const off = await t.set_character.handler({ projectId: p.id, character: "Bean", model: "none" }, { store });
  assert.equal(off.modelYarnId, undefined);
});
