// A 3D scene, as a description: what is in it, where, in which of the brand's colours, how it is
// lit and framed, and how it moves on the pattern's timeline. Models and people change the
// description; knitted's runtime (packages/scene) draws it, so nobody writes WebGL. Layout and
// framing are knitted's: objects are laid out in a row, a circle, a grid or a stack, set on the
// floor, sized as a share of the frame, and the camera fits what it is told to. Pure: the
// studio, the engine and the model tools all use it.

import { COLOR_ROLES, type ColorRole, type Ease, type PartSlot } from "./types.ts";
import { PoseProblem, cleanPose, poseWords, type ScenePose } from "./pose-pure.ts";

export const SCENE_SHAPES = ["box", "sphere", "cylinder", "cone", "torus", "capsule", "plane", "blob", "group"] as const;
export type SceneShapeName = (typeof SCENE_SHAPES)[number];
export type SceneFont = "display" | "body";
export type SceneShape =
  | SceneShapeName
  | { text: string; font?: SceneFont; depth?: number; slot?: string }
  | { logo: true; depth?: number }
  | { svg: string; depth?: number }
  | { model: string }
  | { picture: string; slot?: string; card?: boolean }
  | { device: "phone" | "laptop" | "tablet"; screen: string; slot?: string }
  | { particles: "confetti" | "sparkles" | "dust"; count?: number; seed?: number };

export const SCENE_FINISHES = ["matte", "gloss", "metal", "glass", "clay", "toon", "glow"] as const;
export type SceneFinish = (typeof SCENE_FINISHES)[number];
export const SCENE_ARRANGE = ["row", "circle", "grid", "stack"] as const;
export type SceneArrange = (typeof SCENE_ARRANGE)[number];

export interface SceneObject {
  /** Unique in its scene; ops name objects by `name`, which is unique too. */
  id: string;
  name: string;
  shape: SceneShape;
  place?: { at?: [number, number, number]; on?: "floor" };
  /** Degrees about x, y and z. */
  turn?: [number, number, number];
  /** Its height as a share of the frame's height, 0.02 to 1. Absent: the shape's own size. */
  size?: number;
  /** Drawn wider, taller or deeper than its shape, by these factors (0.05 to 20): a flat stand is a cylinder stretched [8, 1, 8]. */
  stretch?: [number, number, number];
  material?: { color?: ColorRole | string; finish?: SceneFinish };
  /** A rigged model's pose: which way each limb points (pose-pure.ts). */
  pose?: ScenePose;
  children?: SceneObject[];
}

export const CAMERA_PRESETS = ["front", "three-quarter", "top", "low", "close"] as const;
export const LIGHTS = ["studio", "soft", "dramatic", "neon", "sunset", "night"] as const;
export const FLOORS = ["none", "shadow", "reflective"] as const;
export const SCENE_CLIPS = ["spin", "float", "bob", "pop-in", "assemble", "explode", "orbit-camera", "dolly-in", "wave", "follow-path", "play"] as const;
export type SceneClipPreset = (typeof SCENE_CLIPS)[number];
const EASES: Ease[] = ["linear", "ease-out", "ease-in", "ease-in-out", "back-out", "spring-soft"];

export interface SceneClip {
  /** An object's name, or "camera" for orbit-camera and dolly-in. */
  target: string;
  preset: SceneClipPreset;
  startMs: number;
  endMs: number;
  ease?: Ease;
  /** play: { clip: a GLB's animation name }; spin: { turns }; float and bob: { height }. */
  params?: Record<string, number | string>;
}

export interface Scene {
  camera: { preset: (typeof CAMERA_PRESETS)[number]; fov?: number; frame?: "fit" | string[] };
  look: { light: (typeof LIGHTS)[number]; background: ColorRole | "transparent" | `yarn:${string}`; floor?: (typeof FLOORS)[number] };
  /** Arrangements, laid out by knitted: these objects in a row, a circle, a grid or a stack. */
  arrange?: { as: SceneArrange; names: string[]; gap?: number }[];
  objects: SceneObject[];
  animate: SceneClip[];
}

export class SceneProblem extends Error {}
const fail = (m: string): never => { throw new SceneProblem(m); };

// ── reading what a scene holds ───────────────────────────────────────────────

/** Every object, children too, depth first. */
export function sceneObjects(scene: Pick<Scene, "objects">): SceneObject[] {
  const out: SceneObject[] = [];
  const walk = (list: SceneObject[]) => { for (const o of list) { out.push(o); if (o.children) walk(o.children); } };
  walk(scene.objects);
  return out;
}
const shapeOf = (o: SceneObject) => (typeof o.shape === "string" ? o.shape : Object.keys(o.shape).find((k) => k !== "slot" && k !== "font" && k !== "depth" && k !== "card" && k !== "count" && k !== "seed" && k !== "screen") ?? "group");
const slotOf = (o: SceneObject) => (typeof o.shape === "object" && "slot" in o.shape ? o.shape.slot : undefined);

/** Its slots: each text, picture or screen an instance fills its own way, by name. */
export function sceneSlots(scene: Scene, locked: string[] = []): PartSlot[] {
  const seen = new Set<string>();
  const out: PartSlot[] = [];
  for (const o of sceneObjects(scene)) {
    const slot = slotOf(o);
    if (!slot || seen.has(slot) || typeof o.shape !== "object") continue;
    seen.add(slot);
    const s = o.shape as Record<string, unknown>;
    out.push("text" in s ? { name: slot, kind: "text", default: String(s.text), locked: locked.includes(slot) }
      : { name: slot, kind: "image", default: String(s.picture ?? s.screen ?? ""), locked: locked.includes(slot) });
  }
  return out;
}

/** The scene with its slots filled: text for a text slot, a yarn: picture (or a knit's) for the others. */
export function fillScene(scene: Scene, values: Record<string, string | undefined>): Scene {
  const copy = structuredClone(scene);
  for (const o of sceneObjects(copy)) {
    const slot = slotOf(o);
    const v = slot ? values[slot] : undefined;
    if (v == null || v === "" || typeof o.shape !== "object") continue;
    const s = o.shape as Record<string, unknown>;
    // A picture slot of a part holds a Yarn id; a scene names Yarn as yarn:<id>.
    const pic = /^yarn:/.test(v) ? v : `yarn:${v}`;
    if ("text" in s) s.text = v;
    else if ("picture" in s) s.picture = pic;
    else if ("screen" in s) s.screen = pic;
  }
  return copy;
}

/** How long it moves: the end of its last clip. */
export const sceneDuration = (scene: Scene) => scene.animate.reduce((m, c) => Math.max(m, c.endMs), 0);

/** Every yarn: it needs, to load before it draws. */
export function sceneYarn(scene: Scene): string[] {
  const out = new Set<string>();
  const add = (v: unknown) => { if (typeof v === "string" && v.startsWith("yarn:")) out.add(v.slice(5)); };
  add(scene.look.background);
  for (const o of sceneObjects(scene)) if (typeof o.shape === "object") for (const k of ["svg", "model", "picture", "screen"]) add((o.shape as Record<string, unknown>)[k]);
  return [...out];
}

/** A line an object, for a model or a person to read. */
export function outlineScene(scene: Scene): string[] {
  const lines = [`camera ${scene.camera.preset}${scene.camera.frame && scene.camera.frame !== "fit" ? `, framing ${scene.camera.frame.join(", ")}` : ""}; light ${scene.look.light}; background ${scene.look.background}; floor ${scene.look.floor ?? "shadow"}`];
  const walk = (list: SceneObject[], depth: number) => {
    for (const o of list) {
      const s = o.shape as Record<string, unknown>;
      const what = typeof o.shape === "string" ? o.shape : "text" in s ? `text "${s.text}"` : "logo" in s ? "the logo" : "picture" in s ? `picture ${s.picture}` : "model" in s ? `model ${s.model}` : "device" in s ? `${s.device}, screen ${s.screen}` : "particles" in s ? `${s.particles}` : "svg" in s ? `drawing ${s.svg}` : "group";
      const bits = [what, o.material?.color && `in ${o.material.color}`, o.material?.finish, o.size && `${Math.round(o.size * 100)}% of the frame`, o.stretch && `stretched ${o.stretch.join(" x ")}`, o.place?.at && `at ${o.place.at.join(", ")}`, o.place?.on === "floor" && "on the floor", o.turn && `turned ${o.turn.join(", ")} degrees`, o.pose && `posed ${poseWords(o.pose)}`, slotOf(o) && `slot "${slotOf(o)}"`].filter(Boolean);
      lines.push(`${"  ".repeat(depth)}- ${o.name}: ${bits.join(", ")}`);
      if (o.children) walk(o.children, depth + 1);
    }
  };
  walk(scene.objects, 0);
  for (const a of scene.arrange ?? []) lines.push(`arranged as a ${a.as}: ${a.names.join(", ")}`);
  for (const c of scene.animate) lines.push(`${c.target}: ${c.preset} ${(c.startMs / 1000).toFixed(1)}s to ${(c.endMs / 1000).toFixed(1)}s${c.params?.clip ? ` (${c.params.clip})` : ""}`);
  return lines;
}

// ── checked ──────────────────────────────────────────────────────────────────

const num = (v: unknown, lo: number, hi: number, what: string) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) fail(`${what} is a number from ${lo} to ${hi}.`);
  return n;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], what: string): T => (list.includes(v as T) ? (v as T) : fail(`${what} is one of ${list.join(", ")}: "${String(v)}" is not.`));
const color = (v: unknown, what: string): ColorRole | string => {
  if (COLOR_ROLES.includes(v as ColorRole) || /^#[0-9a-f]{6}$/i.test(String(v))) return v as string;
  return fail(`${what} is a colour of the brand (${COLOR_ROLES.join(", ")}) or a colour like #df5a0f: "${String(v)}" is neither.`);
};
const yarnRef = (v: unknown, what: string) => (/^yarn:[\w-]{4,}$/.test(String(v)) ? String(v) : fail(`${what} is a Yarn file, given as yarn:<id>: "${String(v)}" is not.`));
const vec = (v: unknown, what: string): [number, number, number] => {
  if (!Array.isArray(v) || v.length !== 3) fail(`${what} is three numbers, [x, y, z].`);
  return (v as unknown[]).map((n, i) => num(n, -1000, 1000, `${what}[${i}]`)) as [number, number, number];
};

/** A slot's name as a Part has them: headline, picture_1. */
function slotName(v: unknown, name: string): string {
  const n = String(v).trim().toLowerCase().replace(/[\s-]+/g, "_");
  return /^[a-z][a-z0-9_]{0,40}$/.test(n) ? n : fail(`${name}'s slot is a name like title or picture_1 (lowercase letters, numbers and _): "${String(v)}" is not.`);
}

function cleanShape(v: unknown, name: string): SceneShape {
  if (typeof v === "string") return oneOf(v, SCENE_SHAPES, `${name}'s shape`);
  if (!v || typeof v !== "object") fail(`${name} needs a shape: one of ${SCENE_SHAPES.join(", ")}, or {text}, {logo: true}, {svg}, {model}, {picture}, {device, screen} or {particles}.`);
  const s = v as Record<string, unknown>;
  const depth = s.depth == null ? undefined : num(s.depth, 0, 2, `${name}'s depth`);
  const slot = s.slot == null || s.slot === "" ? undefined : slotName(s.slot, name);
  if ("text" in s) {
    const text = String(s.text ?? "").slice(0, 200);
    if (!text.trim() && !slot) fail(`${name}'s text is empty: give it words, or a slot for each pattern to fill.`);
    return { text, ...(s.font ? { font: oneOf(s.font, ["display", "body"] as const, `${name}'s font`) } : {}), ...(depth != null ? { depth } : {}), ...(slot ? { slot } : {}) };
  }
  if ("logo" in s) return { logo: true, ...(depth != null ? { depth } : {}) };
  if ("svg" in s) return { svg: yarnRef(s.svg, `${name}'s drawing`), ...(depth != null ? { depth } : {}) };
  if ("model" in s) return { model: yarnRef(s.model, `${name}'s model`) };
  if ("picture" in s) return { picture: s.picture === "" && slot ? "" : yarnRef(s.picture, `${name}'s picture`), ...(slot ? { slot } : {}), ...(s.card === false ? { card: false } : {}) };
  if ("device" in s) return { device: oneOf(s.device, ["phone", "laptop", "tablet"] as const, `${name}'s device`), screen: s.screen === "" && slot ? "" : yarnRef(s.screen, `${name}'s screen`), ...(slot ? { slot } : {}) };
  if ("particles" in s) return { particles: oneOf(s.particles, ["confetti", "sparkles", "dust"] as const, `${name}'s particles`), ...(s.count != null ? { count: Math.round(num(s.count, 1, 2000, `${name}'s count`)) } : {}), ...(s.seed != null ? { seed: Math.round(num(s.seed, 0, 2 ** 31, `${name}'s seed`)) } : {}) };
  return fail(`${name}'s shape is not one knitted draws: give one of ${SCENE_SHAPES.join(", ")}, or {text}, {logo: true}, {svg}, {model}, {picture}, {device, screen} or {particles}.`);
}

let made = 0;
const newId = () => `o${Date.now().toString(36)}${(made++).toString(36)}`;

function cleanObject(v: unknown, names: Set<string>): SceneObject {
  if (!v || typeof v !== "object") fail("An object is { name, shape, ... }.");
  const o = v as Record<string, unknown>;
  const name = String(o.name ?? "").trim().slice(0, 60);
  if (!name) fail("Every object needs a name, such as Title or Logo: ops find it by its name.");
  if (name === "camera") fail(`"camera" is the camera's name: call the object something else.`);
  if (names.has(name.toLowerCase())) fail(`Two objects are called ${name}: each needs a name of its own.`);
  names.add(name.toLowerCase());
  const out: SceneObject = { id: typeof o.id === "string" && o.id ? o.id : newId(), name, shape: cleanShape(o.shape, name) };
  const place = o.place as Record<string, unknown> | undefined;
  if (place) out.place = { ...(place.at != null ? { at: vec(place.at, `${name}'s place`) } : {}), ...(place.on === "floor" ? { on: "floor" as const } : {}) };
  if (o.turn != null) out.turn = vec(o.turn, `${name}'s turn`);
  if (o.size != null) out.size = num(o.size, 0.02, 1, `${name}'s size (a share of the frame's height)`);
  if (o.stretch != null) {
    const st = vec(o.stretch, `${name}'s stretch`).map((n, i) => num(n, 0.05, 20, `${name}'s stretch[${i}]`)) as [number, number, number];
    if (st.some((n) => n !== 1)) out.stretch = st;
  }
  const m = o.material as Record<string, unknown> | undefined;
  if (m) out.material = { ...(m.color != null ? { color: color(m.color, `${name}'s colour`) } : {}), ...(m.finish != null ? { finish: oneOf(m.finish, SCENE_FINISHES, `${name}'s finish`) } : {}) };
  if (o.pose != null) {
    if (typeof out.shape !== "object" || !("model" in out.shape)) fail(`Only a 3D model can be posed, and ${name} is not one.`);
    try { out.pose = cleanPose(o.pose); } catch (e) { fail(`${name}'s pose: ${(e as PoseProblem).message}`); }
  }
  if (Array.isArray(o.children) && o.children.length) out.children = o.children.map((c) => cleanObject(c, names));
  return out;
}

/** A scene as knitted keeps it, or a SceneProblem that says what to change. */
export function cleanScene(input: unknown): Scene {
  if (!input || typeof input !== "object") fail("A scene is { camera, look, objects, animate }.");
  const s = input as Record<string, unknown>;
  const cam = (s.camera ?? {}) as Record<string, unknown>;
  const look = (s.look ?? {}) as Record<string, unknown>;
  const names = new Set<string>();
  const objects = (Array.isArray(s.objects) ? s.objects : []).map((o) => cleanObject(o, names));
  if (objects.length > 400) fail("A scene holds at most 400 objects; use particles for many small things.");
  const all = sceneObjects({ objects });
  const byName = (n: string, what: string) => all.find((o) => o.name.toLowerCase() === String(n).toLowerCase())?.name ?? fail(`${what} names ${n}, which is not in the scene. It has ${all.map((o) => o.name).join(", ") || "nothing yet"}.`);
  const frame = cam.frame == null || cam.frame === "fit" ? "fit" : Array.isArray(cam.frame) ? cam.frame.map((n) => byName(String(n), "The camera's frame")) : fail('The camera\'s frame is "fit", or the names of the objects to fit.');
  const bg = look.background ?? "background";
  const background = bg === "transparent" ? "transparent" : String(bg).startsWith("yarn:") ? yarnRef(bg, "The background") as `yarn:${string}` : color(bg, "The background") as ColorRole;
  if (!COLOR_ROLES.includes(background as ColorRole) && background !== "transparent" && !String(background).startsWith("yarn:")) fail("The background is a colour of the brand, transparent, or a picture from Yarn.");
  const arrange = (Array.isArray(s.arrange) ? s.arrange : []).map((a: Record<string, unknown>) => {
    const as = oneOf(a.as, SCENE_ARRANGE, "An arrangement");
    const list = (Array.isArray(a.names) ? a.names : []).map((n) => byName(String(n), `The ${as}`));
    if (list.length < 2) fail(`A ${as} needs at least two objects.`);
    return { as, names: list, ...(a.gap != null ? { gap: num(a.gap, 0, 5, `The ${as}'s gap`) } : {}) };
  });
  const animate = (Array.isArray(s.animate) ? s.animate : []).map((c: Record<string, unknown>) => {
    const preset = oneOf(c.preset, SCENE_CLIPS, "A clip's preset");
    const target = String(c.target ?? "");
    const cameraOnly = preset === "orbit-camera" || preset === "dolly-in";
    const t = cameraOnly ? (target && target !== "camera" ? fail(`${preset} moves the camera: its target is "camera".`) : "camera") : byName(target, `The ${preset} clip`);
    const startMs = Math.round(num(c.startMs ?? 0, 0, 600_000, `The ${preset} clip's start (ms)`));
    const endMs = Math.round(num(c.endMs, 0, 600_000, `The ${preset} clip's end (ms)`));
    if (endMs <= startMs) fail(`The ${preset} clip on ${t} ends at ${endMs} ms, before it starts at ${startMs} ms.`);
    if (preset === "play") {
      const target = all.find((o) => o.name === t)!;
      if (typeof target.shape !== "object" || !("model" in target.shape)) fail(`play runs a model's own animation, and ${t} is not a model.`);
      if (!c.params || typeof (c.params as Record<string, unknown>).clip !== "string") fail(`play needs params.clip, the name of one of ${t}'s animations.`);
    }
    const params = c.params && typeof c.params === "object" ? Object.fromEntries(Object.entries(c.params as Record<string, unknown>).filter(([, v]) => typeof v === "number" || typeof v === "string").map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 80) : v])) as Record<string, number | string> : undefined;
    return { target: t, preset, startMs, endMs, ...(c.ease ? { ease: oneOf(c.ease, EASES, "A clip's ease") } : {}), ...(params && Object.keys(params).length ? { params } : {}) };
  });
  return {
    camera: { preset: oneOf(cam.preset ?? "front", CAMERA_PRESETS, "The camera"), ...(cam.fov != null ? { fov: num(cam.fov, 15, 90, "The camera's fov (degrees)") } : {}), frame },
    look: { light: oneOf(look.light ?? "studio", LIGHTS, "The light"), background: background as Scene["look"]["background"], floor: oneOf(look.floor ?? "shadow", FLOORS, "The floor") },
    ...(arrange.length ? { arrange } : {}),
    objects,
    animate,
  };
}

// ── laid out by knitted ──────────────────────────────────────────────────────

/** Where n objects go, centred on 0, in world units of about an object's size apart. */
export function arrangePositions(as: SceneArrange, n: number, gap = 1.25): [number, number, number][] {
  if (as === "row") return Array.from({ length: n }, (_, i) => [(i - (n - 1) / 2) * gap, 0, 0]);
  if (as === "stack") return Array.from({ length: n }, (_, i) => [0, (i - (n - 1) / 2) * gap * 0.8, 0]);
  if (as === "circle") {
    // Neighbours a step apart round the circle (each faces out, as drawn).
    const r = n > 1 ? gap / (2 * Math.sin(Math.PI / n)) : 0;
    return Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [round(Math.sin(a) * r), 0, round(Math.cos(a) * r)]; });
  }
  const cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols);
  return Array.from({ length: n }, (_, i) => [((i % cols) - (cols - 1) / 2) * gap, ((rows - 1) / 2 - Math.floor(i / cols)) * gap, 0]);
}
const round = (n: number) => Math.round(n * 1e6) / 1e6;

// ── changed by ops ───────────────────────────────────────────────────────────

export type SceneOp =
  | { op: "add"; object: Record<string, unknown>; parent?: string }
  | { op: "set"; name: string; [k: string]: unknown }
  | { op: "remove"; name: string }
  | { op: "arrange"; names: string[]; as: SceneArrange; gap?: number }
  | { op: "camera"; preset?: string; fov?: number; frame?: "fit" | string[] }
  | { op: "look"; light?: string; background?: string; floor?: string }
  | { op: "animate"; target: string; preset: string; startMs: number; endMs: number; ease?: string; params?: Record<string, unknown> }
  | { op: "clear"; target: string };
export const SCENE_OPS = ["add", "set", "remove", "arrange", "camera", "look", "animate", "clear"] as const;

/** The scene after the ops, all or none: a SceneProblem names the op and what exists. */
export function applySceneOps(scene: Scene, ops: SceneOp[]): Scene {
  let s: Scene = structuredClone(scene);
  ops.forEach((raw, i) => {
    try {
      const op = raw as Record<string, unknown>;
      const all = sceneObjects(s);
      const find = (n: unknown) => all.find((o) => o.name.toLowerCase() === String(n ?? "").toLowerCase()) ?? fail(`there is no object called ${String(n)}. The scene has ${all.map((o) => o.name).join(", ") || "nothing yet"}.`);
      switch (op.op) {
        case "add": {
          const obj = (op.object ?? {}) as Record<string, unknown>;
          if (op.parent) { const p = find(op.parent); p.children = [...(p.children ?? []), obj as unknown as SceneObject]; }
          else s.objects.push(obj as unknown as SceneObject);
          break;
        }
        case "set": {
          const o = find(op.name);
          const { op: _o, name: _n, rename, ...rest } = op;
          if (rename) o.name = String(rename);
          for (const [k, v] of Object.entries(rest)) {
            if (k === "material") o.material = { ...o.material, ...(v as object) };
            else if (k === "place") o.place = { ...o.place, ...(v as object) };
            else if (["shape", "turn", "size", "stretch"].includes(k)) (o as unknown as Record<string, unknown>)[k] = v;
            else if (k === "pose") { if (v == null || v === "none") delete o.pose; else o.pose = v as ScenePose; }
            else if (k === "color" || k === "finish") o.material = { ...o.material, [k]: v };
            else if (k === "at") o.place = { ...o.place, at: v as [number, number, number] };
            else fail(`set changes name (as rename), shape, place, at, turn, size, stretch, material, color, finish or pose, not ${k}.`);
          }
          if (rename) {
            const was = String(op.name).toLowerCase();
            for (const c of s.animate) if (c.target.toLowerCase() === was) c.target = String(rename);
            for (const a of s.arrange ?? []) a.names = a.names.map((n) => (n.toLowerCase() === was ? String(rename) : n));
          }
          break;
        }
        case "remove": {
          const o = find(op.name);
          const drop = (list: SceneObject[]): SceneObject[] => list.filter((x) => x !== o).map((x) => (x.children ? { ...x, children: drop(x.children) } : x));
          s.objects = drop(s.objects);
          const gone = new Set(sceneObjects({ objects: [o] }).map((x) => x.name.toLowerCase()));
          s.animate = s.animate.filter((c) => !gone.has(c.target.toLowerCase()));
          s.arrange = (s.arrange ?? []).map((a) => ({ ...a, names: a.names.filter((n) => !gone.has(n.toLowerCase())) })).filter((a) => a.names.length >= 2);
          if (Array.isArray(s.camera.frame)) { const left = s.camera.frame.filter((n) => !gone.has(n.toLowerCase())); s.camera.frame = left.length ? left : "fit"; }
          break;
        }
        case "arrange": {
          const names = (Array.isArray(op.names) ? op.names : []).map((n) => find(n).name);
          const taken = new Set(names.map((n) => n.toLowerCase()));
          s.arrange = [...(s.arrange ?? []).map((a) => ({ ...a, names: a.names.filter((n) => !taken.has(n.toLowerCase())) })).filter((a) => a.names.length >= 2), { as: op.as as SceneArrange, names, ...(op.gap != null ? { gap: Number(op.gap) } : {}) }];
          break;
        }
        case "camera": { const { op: _o, ...rest } = op; s.camera = { ...s.camera, ...rest } as Scene["camera"]; break; }
        case "look": { const { op: _o, ...rest } = op; s.look = { ...s.look, ...rest } as Scene["look"]; break; }
        case "animate": { const { op: _o, ...rest } = op; s.animate.push(rest as unknown as SceneClip); break; }
        case "clear": {
          const t = String(op.target ?? "");
          const target = t === "camera" ? "camera" : find(t).name;
          s.animate = s.animate.filter((c) => c.target.toLowerCase() !== target.toLowerCase());
          break;
        }
        default: fail(`"${String(op.op)}" is not an op: they are ${SCENE_OPS.join(", ")}.`);
      }
      s = cleanScene(s);
    } catch (e) {
      if (e instanceof SceneProblem && !/^Op \d/.test(e.message)) throw new SceneProblem(`Op ${i + 1} (${(raw as { op?: string }).op}): ${e.message}`);
      throw e;
    }
  });
  return s;
}

// ── presets ──────────────────────────────────────────────────────────────────

export interface ScenePreset { id: string; name: string; about: string; slots: string[]; scene: Scene }
/** A preset as written: objects without ids (cleanScene gives them theirs). */
const S = (o: { camera: Record<string, unknown>; look: Record<string, unknown>; objects: object[]; arrange?: object[]; animate?: object[] }): Scene => cleanScene({ animate: [], ...o });

/** The starting points, each in the brand's colours by role, so it looks like the brand at once. */
export const SCENE_PRESETS: ScenePreset[] = [
  { id: "turntable", name: "Product turntable", about: "A picture of the product on a card, on a stand, turning. Swap the card for a model with set {name: \"Product\", shape: {model: \"yarn:...\"}}.", slots: ["product"],
    scene: S({ camera: { preset: "three-quarter", frame: "fit" }, look: { light: "studio", background: "background", floor: "shadow" },
      objects: [{ name: "Stand", shape: "cylinder", place: { on: "floor" }, size: 0.06, stretch: [8, 1, 8], material: { color: "neutral", finish: "matte" } }, { name: "Product", shape: { picture: "", slot: "product" }, size: 0.55, place: { at: [0, -0.06, 0] } }],
      animate: [{ target: "Product", preset: "spin", startMs: 0, endMs: 6000, ease: "linear", params: { turns: 1 } }] }) },
  { id: "floating-logo", name: "Floating logo", about: "The logo, given depth, bobbing and catching the light.", slots: [],
    scene: S({ camera: { preset: "front", frame: "fit" }, look: { light: "dramatic", background: "background", floor: "none" },
      objects: [{ name: "Logo", shape: { logo: true, depth: 0.25 }, size: 0.4, material: { color: "primary", finish: "gloss" } }],
      animate: [{ target: "Logo", preset: "bob", startMs: 0, endMs: 4000, ease: "ease-in-out", params: { height: 0.15 } }, { target: "Logo", preset: "spin", startMs: 0, endMs: 4000, ease: "ease-in-out", params: { turns: 0.15 } }] }) },
  { id: "hero-shapes", name: "Hero shapes", about: "Soft shapes in the brand's colours, drifting. Room above or below for words.", slots: [],
    scene: S({ camera: { preset: "front", frame: "fit" }, look: { light: "soft", background: "background", floor: "none" },
      objects: [{ name: "Blob", shape: "blob", size: 0.3, material: { color: "primary", finish: "clay" } }, { name: "Ring", shape: "torus", size: 0.2, material: { color: "accent", finish: "gloss" } }, { name: "Ball", shape: "sphere", size: 0.14, material: { color: "secondary", finish: "matte" } }, { name: "Pill", shape: "capsule", size: 0.18, material: { color: "neutral", finish: "clay" } }],
      arrange: [{ as: "grid", names: ["Blob", "Ring", "Ball", "Pill"] }],
      animate: ["Blob", "Ring", "Ball", "Pill"].map((t, i) => ({ target: t, preset: "float" as const, startMs: i * 150, endMs: 5000, ease: "ease-in-out" as const, params: { height: 0.12 } })) }) },
  { id: "orbiting-cards", name: "Orbiting cards", about: "Four pictures from Yarn on cards, circling.", slots: ["picture_1", "picture_2", "picture_3", "picture_4"],
    scene: S({ camera: { preset: "three-quarter", frame: "fit" }, look: { light: "studio", background: "background", floor: "shadow" },
      objects: [{ name: "Cards", shape: "group", children: [1, 2, 3, 4].map((n) => ({ name: `Card ${n}`, shape: { picture: "", slot: `picture_${n}` }, size: 0.3 })) }],
      arrange: [{ as: "circle", names: ["Card 1", "Card 2", "Card 3", "Card 4"] }],
      animate: [{ target: "Cards", preset: "spin", startMs: 0, endMs: 8000, ease: "linear", params: { turns: 1 } }] }) },
  { id: "exploding-title", name: "Exploding title", about: "Words in 3D that fly together and settle.", slots: ["title"],
    scene: S({ camera: { preset: "front", frame: "fit" }, look: { light: "studio", background: "background", floor: "none" },
      objects: [{ name: "Title", shape: { text: "", font: "display", depth: 0.2, slot: "title" }, size: 0.18, material: { color: "primary", finish: "gloss" } }],
      animate: [{ target: "Title", preset: "assemble", startMs: 0, endMs: 1400, ease: "back-out" }] }) },
  { id: "phone-mockup", name: "Phone mockup", about: "A phone with a knit or a screenshot on its screen, turning into view.", slots: ["screen"],
    scene: S({ camera: { preset: "three-quarter", frame: "fit" }, look: { light: "studio", background: "background", floor: "shadow" },
      objects: [{ name: "Phone", shape: { device: "phone", screen: "", slot: "screen" }, size: 0.7, turn: [0, -14, 0], material: { color: "text", finish: "metal" } }],
      animate: [{ target: "Phone", preset: "pop-in", startMs: 0, endMs: 900, ease: "back-out" }, { target: "Phone", preset: "spin", startMs: 0, endMs: 2400, ease: "ease-out", params: { turns: 0.12 } }] }) },
  { id: "laptop-mockup", name: "Laptop mockup", about: "A laptop with a page or a screenshot on its screen, the camera moving in.", slots: ["screen"],
    scene: S({ camera: { preset: "three-quarter", frame: "fit" }, look: { light: "studio", background: "background", floor: "shadow" },
      objects: [{ name: "Laptop", shape: { device: "laptop", screen: "", slot: "screen" }, size: 0.5, place: { on: "floor" }, material: { color: "neutral", finish: "metal" } }],
      animate: [{ target: "camera", preset: "dolly-in", startMs: 0, endMs: 2500, ease: "ease-out" }] }) },
  { id: "mascot-stage", name: "Mascot stage", about: "A rigged character from Yarn (a .glb) on a floor with a shadow, playing one of its own animations. Give its model with set {name: \"Mascot\", shape: {model: \"yarn:...\"}}, then animate play with params.clip.", slots: [],
    scene: S({ camera: { preset: "front", frame: "fit" }, look: { light: "soft", background: "background", floor: "shadow" },
      objects: [{ name: "Mascot", shape: "capsule", size: 0.6, place: { on: "floor" }, material: { color: "primary", finish: "clay" } }] }) },
  { id: "confetti", name: "Confetti", about: "Confetti in the brand's colours falling around a title.", slots: ["title"],
    scene: S({ camera: { preset: "front", frame: "fit" }, look: { light: "soft", background: "background", floor: "none" },
      objects: [{ name: "Title", shape: { text: "", font: "display", depth: 0.12, slot: "title" }, size: 0.14, material: { color: "text", finish: "matte" } }, { name: "Confetti", shape: { particles: "confetti", count: 240, seed: 7 } }],
      animate: [{ target: "Title", preset: "pop-in", startMs: 0, endMs: 800, ease: "back-out" }] }) },
];

/** A preset, filled: its slots given, and the scene's own copy. */
export function sceneFromPreset(id: string, slots: Record<string, string> = {}): Scene {
  const p = SCENE_PRESETS.find((x) => x.id === id) ?? fail(`There is no preset called ${id}: they are ${SCENE_PRESETS.map((x) => x.id).join(", ")}.`);
  const unknown = Object.keys(slots).filter((k) => !p.slots.includes(k));
  if (unknown.length) fail(`${p.name} has ${p.slots.length ? `the slots ${p.slots.join(", ")}` : "no slots"}: not ${unknown.join(", ")}.`);
  const s = fillScene(p.scene, slots);
  for (const o of sceneObjects(s)) o.id = newId();
  return s;
}

// ── checked as drawn ─────────────────────────────────────────────────────────

/** One moment of a drawn scene, as the runtime measures it (packages/scene runtime.mjs measure). */
export interface SceneSample {
  ms: number;
  objects: {
    name: string; visible: boolean;
    /** Its box on the frame, 0 to 1 from the left and the top. */
    x0: number; x1: number; y0: number; y1: number;
    /** 1 when its front faces the camera, -1 when its back does. */
    facing: number;
    /** Its box in the scene: min x, y, z, then max x, y, z. */
    box: [number, number, number, number, number, number];
  }[];
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/**
 * What is wrong with a scene as drawn, in words a model without eyes can act on: what leaves the
 * frame and when, words too small to read or turned away at the end, objects inside each other,
 * a scene that stops moving long before it ends, and too many triangles to knit quickly.
 */
export function sceneChecks(scene: Scene, samples: SceneSample[], o: { triangles?: number; problems?: string[]; lengthMs?: number } = {}): string[] {
  const out = [...(o.problems ?? [])];
  const all = sceneObjects(scene);
  const byName = new Map(all.map((x) => [x.name, x]));
  const kind = (n: string) => { const x = byName.get(n); return x ? shapeOf(x) : "group"; };
  const readable = (n: string) => ["text", "logo", "svg"].includes(kind(n));
  const checked = (n: string) => !["group", "particles"].includes(kind(n));
  const sorted = [...samples].sort((a, b) => a.ms - b.ms);
  const last = sorted.at(-1);

  // Leaving the frame: from when, and until when if it comes back.
  for (const x of all) {
    if (!checked(x.name)) continue;
    let from: number | null = null, to: number | null = null, whole = false;
    for (const s of sorted) {
      const m = s.objects.find((y) => y.name === x.name);
      const off = !!m && m.visible && (m.x0 < -0.01 || m.x1 > 1.01 || m.y0 < -0.01 || m.y1 > 1.01);
      if (off && to == null) { from ??= s.ms; if (m.x1 < 0 || m.x0 > 1 || m.y1 < 0 || m.y0 > 1) whole = true; }
      if (!off && from != null && to == null) to = s.ms;
    }
    if (from == null) continue;
    const where = whole ? "outside the frame" : "partly outside the frame";
    out.push(from === sorted[0]?.ms && to == null ? `${x.name} is ${where} the whole time.` : to == null ? `${x.name} is ${where} from ${secs(from)}.` : `${x.name} is ${where} from ${secs(from)} to ${secs(to)}.`);
  }

  // Words and the logo: big enough to read, and facing the camera when it settles.
  for (const x of all) {
    if (!readable(x.name)) continue;
    const seen = sorted.map((s) => s.objects.find((y) => y.name === x.name)).filter((m) => m?.visible);
    if (!seen.length) continue;
    const tallest = Math.max(...seen.map((m) => m!.y1 - m!.y0));
    if (tallest < 0.05) out.push(`${x.name} is ${Math.max(1, Math.round(tallest * 100))}% of the frame: too small to read. Give it a size of 0.08 or more.`);
    const end = last?.objects.find((y) => y.name === x.name);
    if (end?.visible && end.facing < 0) out.push(`${x.name} faces away from the camera at the end: turn it, or end its spin on a whole turn.`);
    else if (end?.visible && end.facing < 0.35) out.push(`${x.name} is seen almost edge on at the end: turn it toward the camera.`);
  }

  // Objects inside each other at the end (a child is meant to be inside its group).
  const family = (a: string, b: string) => {
    const has = (p: string, c: string) => { const o = byName.get(p); return !!o?.children && sceneObjects({ objects: o.children }).some((k) => k.name === c); };
    return has(a, b) || has(b, a);
  };
  const vol = (b: number[]) => Math.max(0, b[3] - b[0]) * Math.max(0, b[4] - b[1]) * Math.max(0, b[5] - b[2]);
  const ends = (last?.objects ?? []).filter((m) => m.visible && checked(m.name));
  const said = new Set<string>();
  for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
    const a = ends[i], b = ends[j];
    if (family(a.name, b.name)) continue;
    const meet = [Math.max(a.box[0], b.box[0]), Math.max(a.box[1], b.box[1]), Math.max(a.box[2], b.box[2]), Math.min(a.box[3], b.box[3]), Math.min(a.box[4], b.box[4]), Math.min(a.box[5], b.box[5])];
    const small = Math.min(vol(a.box), vol(b.box));
    if (small > 0 && vol(meet) / small > 0.35 && !said.has(a.name) && !said.has(b.name)) {
      said.add(a.name); said.add(b.name);
      out.push(`${a.name} and ${b.name} are inside each other at the end: arrange them, or move one with set {name, at}.`);
    }
  }

  // Still for too long.
  const moves = all.some((x) => kind(x.name) === "particles");
  const stops = sceneDuration(scene);
  if (!scene.animate.length && !moves) out.push("Nothing moves: it is a still. Add spin, float or bob for it to move in a video.");
  else if (!moves && o.lengthMs && stops > 0 && o.lengthMs - stops > 1000) out.push(`Nothing moves after ${secs(stops)}, and it runs ${secs(o.lengthMs)}: add float or bob to the end, or end it sooner.`);

  if ((o.triangles ?? 0) > 1_000_000) out.push(`${(o.triangles! / 1e6).toFixed(1)} million triangles: slow to knit. Use a lighter model.`);
  return out;
}
