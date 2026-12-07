// Ids, or names, made into ids before a tool runs: and when nothing matches, an answer that
// says what does exist and which call lists or makes it.
//
// A small model invents ids: "pj_01", or a design id made of the project's characters with
// "ds_" in front. "That design is not here any more" leaves it nowhere to go; "No design
// ds_... in Cosmic Comics: create_design makes one" puts it on the next step. So does taking a
// name where one is unique ("Website", "Home"), which spares it carrying ids from call to call.

import { NotFoundError, agentState, draftDone, getDesign, listDesigns } from "@knitted/core/node";

/** A problem with an id or a name: said to the model as it is, never as the studio says it to a person. */
export class RefProblem extends Error { constructor(m) { super(m); this.kind = "not_found"; } }

const norm = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const tryGet = (f) => { try { return f(); } catch (e) { if (e instanceof NotFoundError || e?.kind === "not_found") return null; throw e; } };
/** "a, b and c", at most `most`, then how many more. */
const listOf = (xs, most = 8) => {
  const shown = xs.slice(0, most);
  const more = xs.length - shown.length;
  const body = shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0] ?? "";
  return more > 0 ? `${shown.join(", ")} and ${more} more` : body;
};
const named = (x) => `${x.name} (${x.id})`;
// A project's sheets as a model may name them: its drafts too, which only a draft's own work uses.
const sheetsOf = (store, projectId) => listDesigns(store, projectId, { drafts: true });
const sheetNamed = (x) => `${named(x)}${x.draft && !x.draft.committedAt ? ", a draft" : ""}`;
// The id's own characters, without its kind: a model that makes up a design id often does it from the project's.
const tail = (id) => String(id ?? "").replace(/^[a-z]{2}_/, "");

const projects = (store) => store.listProjects();
/** The project a call is most likely about, when it named none that exists: one whose id the made-up id copies, or the one this model last worked in. */
function guessProject(store, args, session) {
  const all = projects(store);
  for (const v of [args.designId, args.patternId, args.projectId]) {
    const t = tail(v);
    const hit = t.length >= 8 && all.find((p) => tail(p.id) === t);
    if (hit) return hit;
  }
  const last = session && agentState(store).sessions?.find((s) => s.id === session)?.last?.where?.projectId;
  return (last && all.find((p) => p.id === last)) || (all.length === 1 ? all[0] : null);
}

/** A project by id or by its name. */
export function resolveProject(store, ref) {
  const p = tryGet(() => store.getProject(ref));
  if (p && !p.deletedAt) return p;
  const all = projects(store);
  const byName = all.filter((x) => norm(x.name) === norm(ref));
  if (byName.length === 1) return byName[0];
  if (p?.deletedAt) throw new RefProblem(`The project ${named(p)} was deleted. The person can bring it back from Projects; list_projects lists the others.`);
  if (byName.length > 1) throw new RefProblem(`More than one project is called "${ref}": ${listOf(byName.map(named))}. Give its id.`);
  throw new RefProblem(all.length
    ? `No project ${JSON.stringify(String(ref))}. The projects: ${listOf(all.map(named))}. list_projects lists them; create_project makes one.`
    : `No project ${JSON.stringify(String(ref))}: this studio has no projects yet. create_project makes one.`);
}

/** What a project's designs are, in words, and what to do when it has none. */
function designsIn(store, p) {
  const ds = sheetsOf(store, p.id);
  return ds.length ? `${p.name}'s designs: ${listOf(ds.map(sheetNamed))}.` : `${p.name} (${p.id}) has no design sheet yet: create_design makes one.`;
}

/**
 * A design by id, or by its name in the project (or in any project, when that name is only one's).
 * Drafts are found too. `closed`: a draft already committed or discarded is given by its id as it
 * is, for commit_draft and discard_draft, which say what happened to it.
 */
export function resolveDesign(store, ref, { projectId, session, closed } = {}) {
  const d = tryGet(() => getDesign(store, ref));
  if (d && !d.deletedAt && (!projectId || d.projectId === projectId)) return d;
  if (d?.deletedAt && d.draft && closed && (!projectId || d.projectId === projectId)) return d;
  const pool = projectId ? sheetsOf(store, projectId) : projects(store).flatMap((p) => sheetsOf(store, p.id));
  const byName = pool.filter((x) => norm(x.name) === norm(ref));
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) throw new RefProblem(`More than one design is called "${ref}": ${listOf(byName.map((x) => `${named(x)} in ${store.getProject(x.projectId).name}`))}. Give its id.`);
  if (d && projectId && d.projectId !== projectId) throw new RefProblem(`The design ${named(d)} is in ${store.getProject(d.projectId).name} (${d.projectId}), not in the project you named.`);
  if (d?.deletedAt && d.draft) throw new RefProblem(`${named(d)} was a draft, and is closed. ${draftDone(store, d) ?? ""}${d.draft.discardedAt ? " The person can bring it back from the project's Designs, with Drafts on." : " Work on that sheet now."}`);
  if (d?.deletedAt) throw new RefProblem(`The design ${named(d)} was deleted${d.deletedAt ? ` on ${d.deletedAt.slice(0, 10)}` : ""}. The person can bring it back from Designs. ${designsIn(store, store.getProject(d.projectId))}`);
  const p = projectId ? store.getProject(projectId) : guessProject(store, { designId: ref }, session);
  if (p) throw new RefProblem(`No design ${JSON.stringify(String(ref))} in ${named(p)}. ${designsIn(store, p)}`);
  const withDesigns = projects(store).map((x) => ({ x, n: sheetsOf(store, x.id).length })).filter((y) => y.n);
  throw new RefProblem(`No design ${JSON.stringify(String(ref))}. ${withDesigns.length ? `Projects with designs: ${listOf(withDesigns.map(({ x, n }) => `${named(x)}, ${n}`))}. list_designs lists a project's.` : "No project has a design sheet yet: create_design makes one."}`);
}

/** A frame of a design by id, or by its name when only one frame has it. */
export function resolveFrame(design, ref) {
  const frames = design.sections.flatMap((s) => s.frames.map((f) => ({ f, s })));
  if (frames.some(({ f }) => f.id === ref)) return ref;
  const byName = frames.filter(({ f }) => norm(f.name) === norm(ref));
  if (byName.length === 1) return byName[0].f.id;
  if (byName.length > 1) throw new RefProblem(`More than one frame of ${design.name} is called "${ref}": ${listOf(byName.map(({ f, s }) => `${f.id} in ${s.name}`))}. Give its id.`);
  // A section given as a frame: what to send instead, to add a frame to it or change one of its own.
  const sec = design.sections.find((s) => s.id === ref || norm(s.name) === norm(ref));
  if (sec) throw new RefProblem(`"${ref}" is a section (${sec.name}, ${sec.id}), not a frame. To add a frame to it, leave out frameId and give section: "${sec.id}" and a name. ${sec.frames.length ? `To change one of its frames, give its frameId: ${listOf(sec.frames.map(({ id, name }) => `${name} (${id})`), 20)}.` : "It has no frames yet."}`);
  throw new RefProblem(frames.length
    ? `No frame ${JSON.stringify(String(ref))} in ${named(design)}. Its frames: ${listOf(frames.map(({ f }) => named(f)), 20)}.`
    : `${named(design)} has no frames yet. set_design_frame adds one to a section.`);
}

/** A pattern by id, or by name in the project (or in any project, when that name is only one's). */
export function resolvePattern(store, ref, { projectId, session } = {}) {
  const p = tryGet(() => store.getPattern(ref));
  if (p) return p;
  const pool = projectId ? store.listPatterns(projectId) : projects(store).flatMap((x) => store.listPatterns(x.id));
  const byName = pool.filter((x) => norm(x.name) === norm(ref));
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) throw new RefProblem(`More than one pattern is called "${ref}": ${listOf(byName.map(named))}. Give its id.`);
  const pj = projectId ? store.getProject(projectId) : guessProject(store, { patternId: ref }, session);
  if (pj) {
    const ps = store.listPatterns(pj.id);
    throw new RefProblem(`No pattern ${JSON.stringify(String(ref))} in ${named(pj)}. ${ps.length ? `Its patterns: ${listOf(ps.map(named), 12)}.` : "It has no patterns yet: create_pattern makes one."}`);
  }
  throw new RefProblem(`No pattern ${JSON.stringify(String(ref))}. list_patterns lists a project's patterns.`);
}

/** The tools that answer for a draft already committed or discarded, by saying what happened. */
const CLOSED_OK = new Set(["commit_draft", "discard_draft"]);

/**
 * The arguments with every project, design, frame and pattern made an id, and a design filled in
 * when it was left out of a call that needs one and the project has only one. Throws a RefProblem
 * that says what exists when one is not there.
 */
export function resolveArgs(schema, args, { store, session, tool } = {}) {
  const props = schema?.properties ?? {};
  const out = { ...args };
  const has = (k) => k in props && out[k] !== undefined && out[k] !== null && out[k] !== "";
  if (has("projectId")) out.projectId = resolveProject(store, out.projectId).id;
  // A projectId sent to a tool that takes none still says which project the model means: where
  // it names one, names are looked for there, and a design from another project is said to be.
  const hint = !("projectId" in props) && out.projectId ? tryGet(() => resolveProject(store, out.projectId))?.id : undefined;
  const scope = has("projectId") ? out.projectId : hint;
  if (has("designId")) {
    const d = resolveDesign(store, out.designId, { projectId: scope, session, closed: CLOSED_OK.has(tool) });
    out.designId = d.id;
    if (has("frameId")) out.frameId = resolveFrame(getDesign(store, d.id), out.frameId);
  } else if ("designId" in props && schema.required?.includes("designId")) {
    // Left out: the project's only design, or what to do next.
    const pj = scope ? store.getProject(scope) : guessProject(store, out, session);
    // A draft counts: with one open beside the sheet, which one is never guessed.
    const ds = pj ? sheetsOf(store, pj.id) : [];
    if (ds.length === 1) { out.designId = ds[0].id; if (has("frameId")) out.frameId = resolveFrame(getDesign(store, ds[0].id), out.frameId); }
    else throw new RefProblem(`Say which design, by designId: its id or its name. ${pj ? designsIn(store, pj) : "list_designs lists a project's designs; create_design makes one."}`);
  }
  if (has("patternId") && !("designId" in props)) out.patternId = resolvePattern(store, out.patternId, { projectId: scope, session }).id;
  return out;
}

// What the studio says of a thing that is not there, put the way a model can act on: what it
// was, and the call that lists them.
const LISTS = {
  yarnId: ["file in Yarn", "list_yarn lists a project's files"],
  partId: ["part", "list_parts lists them"],
  knitId: ["knit", "list_knits lists a project's knits"],
  jobId: ["job", "a job's id comes from the call that started it"],
  commentId: ["comment", "list_comments lists them"],
  postId: ["post", "list_posts lists them"],
  stitchId: ["stitch", "describe_pattern lists a pattern's stitches"],
};
/** A not-found error from deeper in, said with what it was and the call that lists them. */
export function notFoundForModel(e, args) {
  if (!(e instanceof NotFoundError || e?.kind === "not_found") || e instanceof RefProblem) return e;
  for (const [k, [what, how]] of Object.entries(LISTS)) {
    if (args?.[k] && /not (here|in yarn|connected)|any more/i.test(e.message)) return new RefProblem(`No ${what} ${JSON.stringify(String(args[k]))}: ${how}.`);
  }
  return e;
}
