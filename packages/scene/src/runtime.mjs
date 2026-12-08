// knitted's 3D runtime: draws a scene description (core scene-pure.ts) into a canvas, in the
// brand's colours, and sets it to any moment on the pattern's clock. It is the only script a
// pattern page with a scene runs besides knitted's own stage; the description is data. Bundled
// with three.js into files/scene-runtime.js (build.mjs), served locally, never from a CDN.
//
// Same pixels every time: no Math.random (every scatter is seeded), no clock of its own (seek
// sets every object, the camera and a model's animations to that moment, then draws once), and
// the drawing buffer kept, so a frame grab reads what was drawn.
//
// Sizes are shares of the frame: the camera sees one unit of height at the scene's centre, so an
// object of size 0.4 stands 40% of the frame's height. "fit" centres the camera on what is in
// the scene and backs off only when it would not fit. Text and pictures with depth (a title, the
// logo, a drawing) are drawn with the page's own fonts and given depth by thin slices, so every
// font the brand has works, and the word looks as it does everywhere else.

import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { arrangePositions } from "../../core/src/scene-pure.ts";

const FRAME = 1;
const FLOOR_Y = -0.42;
const DEFAULT_SIZE = { box: 0.3, sphere: 0.3, cylinder: 0.3, cone: 0.3, torus: 0.3, capsule: 0.35, plane: 0.4, blob: 0.35, text: 0.14, logo: 0.3, svg: 0.3, picture: 0.4, device: 0.6, model: 0.5 };

// ── numbers that are the same every time ──
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const hash = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const clamp01 = (p) => (p < 0 ? 0 : p > 1 ? 1 : p);
const EASE = {
  linear: (p) => p,
  "ease-in": (p) => p * p * p,
  "ease-out": (p) => 1 - (1 - p) ** 3,
  "ease-in-out": (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2),
  "back-out": (p) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * (p - 1) ** 3 + c1 * (p - 1) ** 2; },
  "spring-soft": (p) => (p >= 1 ? 1 : 1 - Math.exp(-6 * p) * Math.cos(p * 9)),
};
const ease = (name, p) => (EASE[name] ?? EASE["ease-in-out"])(clamp01(p));

// ── the brand's look ──
function material(finish, hex) {
  const color = new THREE.Color(hex);
  switch (finish) {
    case "matte": return new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0 });
    case "metal": return new THREE.MeshStandardMaterial({ color, roughness: 0.28, metalness: 1 });
    case "glass": return new THREE.MeshPhysicalMaterial({ color, roughness: 0.05, metalness: 0, transmission: 1, thickness: 0.4, ior: 1.45 });
    case "clay": return new THREE.MeshPhysicalMaterial({ color, roughness: 1, metalness: 0, sheen: 0.6, sheenRoughness: 0.8, sheenColor: new THREE.Color("#ffffff") });
    case "toon": return new THREE.MeshToonMaterial({ color });
    case "glow": return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.3, roughness: 0.6 });
    default: return new THREE.MeshPhysicalMaterial({ color, roughness: 0.3, metalness: 0, clearcoat: 0.8, clearcoatRoughness: 0.15 });
  }
}

const LIGHTS = {
  studio: { env: 0.9, key: ["#ffffff", 2.2, [3, 5, 4]], fill: ["#ffffff", "#8a8178", 0.5] },
  soft: { env: 1.1, key: ["#ffffff", 1.2, [2, 6, 5]], fill: ["#ffffff", "#9a9188", 0.9], radius: 8 },
  dramatic: { env: 0.25, key: ["#ffffff", 3.6, [5, 3, 2]], fill: ["#ffffff", "#000000", 0.15], rim: ["#ffffff", 2.4, [-4, 3, -5]] },
  neon: { env: 0.15, key: ["#ffffff", 0.6, [0, 5, 4]], fill: ["#ffffff", "#000000", 0.1], neon: true },
  sunset: { env: 0.5, key: ["#ffb27a", 2.6, [-5, 2, 3]], fill: ["#ffd1a8", "#5b3a6b", 0.7] },
  night: { env: 0.2, key: ["#8fb4ff", 1.2, [2, 6, 3]], fill: ["#3d5a99", "#0b0f1a", 0.5] },
};

// ── pictures and words, drawn by the page ──
const loadImage = (url) => new Promise((ok, no) => { const i = new Image(); i.decoding = "sync"; i.onload = () => ok(i); i.onerror = () => no(new Error(`Could not load ${url}`)); i.src = url; });
async function texture(url) {
  const img = await loadImage(url);
  const t = new THREE.Texture(img);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.needsUpdate = true;
  return { t, aspect: (img.naturalWidth || 1) / (img.naturalHeight || 1) };
}
/** Words drawn on a canvas in the brand's font: the page has loaded it already. */
function wordsCanvas(text, family, weight) {
  const px = 220, lines = String(text || " ").split("\n");
  const c = document.createElement("canvas"), g = c.getContext("2d");
  const font = `${weight} ${px}px "${family}", system-ui, sans-serif`;
  g.font = font;
  const w = Math.ceil(Math.max(...lines.map((l) => g.measureText(l).width), 1)) + px * 0.2;
  const lh = px * 1.08, h = Math.ceil(lh * lines.length + px * 0.25);
  c.width = Math.min(8192, w); c.height = Math.min(4096, h);
  g.font = font; g.fillStyle = "#fff"; g.textBaseline = "middle"; g.textAlign = "center";
  lines.forEach((l, i) => g.fillText(l, c.width / 2, px * 0.12 + lh * (i + 0.5)));
  return c;
}
/** Its outline in white on clear: what an alpha map reads (its green), whatever its colours. */
function silhouette(source) {
  const c = document.createElement("canvas"); c.width = source.width; c.height = source.height;
  const g = c.getContext("2d"); g.drawImage(source, 0, 0); g.globalCompositeOperation = "source-in"; g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  return c;
}
/** A flat picture made solid: the front in colour (or its own colours), the depth as thin slices of its outline. */
function sliced(source, { hex, depth, finish, keepColors }) {
  const shape = new THREE.CanvasTexture(silhouette(source));
  const aspect = source.width / source.height;
  const geo = new THREE.PlaneGeometry(aspect, 1);
  const g = new THREE.Group();
  let front;
  if (keepColors) {
    const own = new THREE.CanvasTexture(source); own.colorSpace = THREE.SRGBColorSpace; own.anisotropy = 4;
    front = new THREE.MeshStandardMaterial({ map: own, roughness: 0.45, alphaTest: 0.5 });
  } else { front = material(finish, hex); front.alphaMap = shape; front.alphaTest = 0.5; }
  front.side = THREE.DoubleSide;
  const side = material(finish === "glass" ? "gloss" : finish, hex); side.color.multiplyScalar(0.62); side.alphaMap = shape; side.alphaTest = 0.5; side.side = THREE.DoubleSide;
  const d = Math.max(0, depth ?? 0.15), n = d > 0 ? Math.max(4, Math.min(28, Math.round(d * 90))) : 0;
  for (let i = n; i >= 1; i--) { const m = new THREE.Mesh(geo, side); m.position.z = -(i / n) * d; m.castShadow = true; g.add(m); }
  const f = new THREE.Mesh(geo, front); f.castShadow = true; g.add(f);
  // The back, the same outline (turned round, it reads mirrored, as a solid word does); the
  // slices fill the depth between. Turned to face back, its letters fell in the front's gaps.
  if (n) { const b = new THREE.Mesh(geo, side); b.position.z = -d; g.add(b); }
  return g;
}

// ── shapes, each made one unit tall and centred, then sized by the scene ──
function blobGeometry(seed) {
  const geo = new THREE.IcosahedronGeometry(0.5, 20);
  const r = rng(seed), waves = Array.from({ length: 5 }, () => ({ d: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), f: 2 + r() * 3, p: r() * 6.28, a: 0.03 + r() * 0.05 }));
  const p = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const n = v.clone().normalize(); let k = 1; for (const w of waves) k += Math.sin(n.dot(w.d) * w.f * 3.14 + w.p) * w.a; v.copy(n).multiplyScalar(0.5 * k); p.setXYZ(i, v.x, v.y, v.z); }
  geo.computeVertexNormals();
  return geo;
}
function centred(inner) {
  const box = new THREE.Box3().setFromObject(inner), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  inner.position.sub(c);
  const pivot = new THREE.Group(); pivot.add(inner);
  pivot.scale.setScalar(1 / (size.y || 1));
  return pivot;
}

async function shapeNode(o, ctx) {
  const s = o.shape, hex = ctx.color(o.material?.color), finish = o.material?.finish ?? "gloss";
  const mesh = (geo) => { const m = new THREE.Mesh(geo, material(finish, hex)); m.castShadow = true; m.receiveShadow = true; return m; };
  if (typeof s === "string") {
    if (s === "group") return { node: new THREE.Group(), group: true };
    const geo = s === "box" ? new RoundedBoxGeometry(1, 1, 1, 4, 0.08)
      : s === "sphere" ? new THREE.SphereGeometry(0.5, 64, 32)
      : s === "cylinder" ? new THREE.CylinderGeometry(0.5, 0.5, 1, 72)
      : s === "cone" ? new THREE.ConeGeometry(0.5, 1, 72)
      : s === "torus" ? new THREE.TorusGeometry(0.35, 0.15, 48, 128)
      : s === "capsule" ? new THREE.CapsuleGeometry(0.3, 0.4, 16, 48)
      : s === "plane" ? new THREE.PlaneGeometry(1, 1)
      : blobGeometry(hash(o.id));
    const m = mesh(geo);
    if (s === "plane") m.material.side = THREE.DoubleSide;
    return { node: centred(m) };
  }
  if ("text" in s) {
    const family = ctx.fonts[s.font ?? "display"] ?? ctx.fonts.display;
    // A font only a canvas uses is not loaded by the page on its own.
    if (document.fonts) await document.fonts.load(`${s.font === "body" ? 500 : 700} 100px "${family}"`, s.text || " ").catch(() => {});
    return { node: centred(sliced(wordsCanvas(s.text, family, s.font === "body" ? 500 : 700), { hex, depth: s.depth ?? 0.15, finish })) };
  }
  if ("logo" in s || "svg" in s) {
    const url = "logo" in s ? ctx.logo : ctx.yarn(s.svg);
    if (!url) return { node: centred(mesh(new RoundedBoxGeometry(1.6, 1, 0.12, 4, 0.05))), missing: "logo" in s ? "the brand has no logo in its Swatch" : `${s.svg} is not in Yarn` };
    const img = await loadImage(url);
    const c = document.createElement("canvas"), k = 1024 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
    c.width = Math.max(1, Math.round((img.naturalWidth || 1) * k)); c.height = Math.max(1, Math.round((img.naturalHeight || 1) * k));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    // A logo keeps its own colours unless the scene gives it one.
    return { node: centred(sliced(c, { hex, depth: s.depth ?? 0.2, finish, keepColors: !o.material?.color })) };
  }
  if ("picture" in s) {
    const url = s.picture ? ctx.yarn(s.picture) : null;
    const tex = url ? await texture(url).catch(() => null) : null;
    const aspect = tex?.aspect ?? 0.8;
    const g = new THREE.Group();
    const face = new THREE.MeshStandardMaterial({ map: tex?.t ?? null, color: tex ? "#ffffff" : ctx.color("neutral"), roughness: 0.55 });
    if (s.card === false) { const p = new THREE.Mesh(new THREE.PlaneGeometry(aspect, 1), face); p.material.side = THREE.DoubleSide; p.castShadow = true; g.add(p); }
    else {
      const card = mesh(new RoundedBoxGeometry(aspect + 0.06, 1.06, 0.03, 3, 0.02)); card.material = material("matte", ctx.color(o.material?.color ?? "background"));
      const p = new THREE.Mesh(new THREE.PlaneGeometry(aspect, 1), face); p.position.z = 0.0155;
      const back = p.clone(); back.position.z = -0.0155; back.rotation.y = Math.PI;
      g.add(card, p, back);
    }
    return { node: centred(g), missing: s.picture && !tex ? `${s.picture} could not be loaded` : undefined };
  }
  if ("device" in s) {
    const url = s.screen ? ctx.yarn(s.screen) : null;
    const tex = url ? await texture(url).catch(() => null) : null;
    const screenMat = new THREE.MeshStandardMaterial({ map: tex?.t ?? null, color: tex ? "#ffffff" : "#0b0b0d", roughness: 0.25, emissive: tex ? "#ffffff" : "#000000", emissiveMap: tex?.t ?? null, emissiveIntensity: tex ? 0.35 : 0 });
    const g = new THREE.Group();
    if (s.device === "laptop") {
      const lid = new THREE.Group();
      const shell = mesh(new RoundedBoxGeometry(1.6, 1, 0.04, 3, 0.02)); shell.position.y = 0.5;
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.9), screenMat); scr.position.set(0, 0.5, 0.021);
      if (tex) fitCover(tex, 1.5 / 0.9);
      lid.add(shell, scr); lid.rotation.x = -0.18;
      const base = mesh(new RoundedBoxGeometry(1.6, 0.05, 1.1, 3, 0.02)); base.position.set(0, -0.025, 0.55);
      g.add(lid, base);
    } else {
      const w = s.device === "tablet" ? 0.72 : 0.49, d = s.device === "tablet" ? 0.035 : 0.05;
      const body = mesh(new RoundedBoxGeometry(w, 1, d, 6, w * 0.12));
      const sw = w - 0.045, sh = 1 - 0.05;
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), screenMat); scr.position.z = d / 2 + 0.0008;
      if (tex) fitCover(tex, sw / sh);
      g.add(body, scr);
    }
    return { node: centred(g), missing: s.screen && !tex ? `${s.screen} could not be loaded` : undefined };
  }
  if ("model" in s) {
    const url = ctx.yarn(s.model);
    if (!url) return { node: centred(mesh(new THREE.CapsuleGeometry(0.3, 0.4, 16, 48))), missing: `${s.model} is not in Yarn` };
    const gltf = await new GLTFLoader().loadAsync(url);
    gltf.scene.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    // Posed before it is measured, so it is framed as it stands.
    let missing;
    if (o.pose?.limbs) {
      const r = poseModel(gltf.scene, o.pose.limbs);
      if (!r.rigged) missing = "it has no rig, so it cannot be posed";
      else if (r.missing.length) missing = `its rig has no bone for ${r.missing.map((l) => LIMB_SAID[l]).join(", ")}, so that part of the pose was left out`;
    }
    return { node: centred(gltf.scene), model: gltf, ...(missing ? { missing } : {}) };
  }
  return { node: new THREE.Group() };
}
// ── a rigged model posed: each limb pointed in the character's own space ──
// (+y up, +z its front, +x its own left), by turning its bone the shortest way. Bones are found
// by Mixamo's names without their prefix ("mixamorig:LeftArm" is leftarm); a limb with no bone
// past it (a forearm with no hand) is measured along the line it carries on from its parent.
const BONE_KEY = (n) => String(n).replace(/^.*[:|]/, "").replace(/^mixamorig_?/i, "").toLowerCase();
const LIMB_BONE = { spine: "spine", head: "head", leftArm: "leftarm", leftForeArm: "leftforearm", rightArm: "rightarm", rightForeArm: "rightforearm", leftUpLeg: "leftupleg", leftLeg: "leftleg", rightUpLeg: "rightupleg", rightLeg: "rightleg" };
const LIMB_END = { spine: ["neck", "head"], head: ["headtop_end", "headtop"], leftArm: ["leftforearm"], leftForeArm: ["lefthand"], rightArm: ["rightforearm"], rightForeArm: ["righthand"], leftUpLeg: ["leftleg"], leftLeg: ["leftfoot"], rightUpLeg: ["rightleg"], rightLeg: ["rightfoot"] };
const LIMB_SAID = { spine: "the body", head: "the head", leftArm: "the left upper arm", leftForeArm: "the left forearm", rightArm: "the right upper arm", rightForeArm: "the right forearm", leftUpLeg: "the left thigh", leftLeg: "the left shin", rightUpLeg: "the right thigh", rightLeg: "the right shin" };
const LIMB_ORDER = ["spine", "head", "leftArm", "leftForeArm", "rightArm", "rightForeArm", "leftUpLeg", "leftLeg", "rightUpLeg", "rightLeg"];
export function poseModel(root, limbs) {
  const bones = new Map();
  root.traverse((o) => { if (o.isBone) { const k = BONE_KEY(o.name); if (!bones.has(k)) bones.set(k, o); } });
  if (!bones.size) return { rigged: false, missing: [] };
  root.updateMatrixWorld(true);
  const rootQ = root.getWorldQuaternion(new THREE.Quaternion());
  const missing = [];
  for (const limb of LIMB_ORDER) {
    const want = limbs[limb];
    if (!want) continue;
    const bone = bones.get(LIMB_BONE[limb]);
    if (!bone) { missing.push(limb); continue; }
    const at = bone.getWorldPosition(new THREE.Vector3());
    const end = LIMB_END[limb].map((k) => bones.get(k)).find((b) => b && b !== bone);
    const now = end ? end.getWorldPosition(new THREE.Vector3()).sub(at) : bone.parent ? at.clone().sub(bone.parent.getWorldPosition(new THREE.Vector3())) : null;
    if (!now || now.lengthSq() < 1e-12) continue;
    const target = new THREE.Vector3(...want).normalize().applyQuaternion(rootQ);
    const turn = new THREE.Quaternion().setFromUnitVectors(now.normalize(), target);
    const pq = bone.parent ? bone.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
    // The turn is in the world; the bone keeps its rotation in its parent's space.
    bone.quaternion.premultiply(pq.clone().invert().multiply(turn).multiply(pq));
    bone.updateMatrixWorld(true);
  }
  return { rigged: true, missing };
}

/** A picture filling a screen the way CSS cover does. */
function fitCover(tex, boxAspect) {
  const t = tex.t, a = tex.aspect;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  if (a > boxAspect) { t.repeat.set(boxAspect / a, 1); t.offset.set((1 - boxAspect / a) / 2, 0); }
  else { t.repeat.set(1, a / boxAspect); t.offset.set(0, (1 - a / boxAspect) / 2); }
}

// ── particles: seeded, moving as a function of the time ──
function particles(o, ctx, aspect) {
  const s = o.shape, n = s.count ?? (s.particles === "confetti" ? 240 : s.particles === "sparkles" ? 80 : 160), r = rng(s.seed ?? hash(o.id));
  const colors = [ctx.color("primary"), ctx.color("accent"), ctx.color("secondary"), ctx.color("neutral")].map((h) => new THREE.Color(h));
  const geo = s.particles === "confetti" ? new THREE.PlaneGeometry(0.016, 0.026) : s.particles === "sparkles" ? new THREE.OctahedronGeometry(0.008) : new THREE.SphereGeometry(0.003, 6, 4);
  const mat = s.particles === "confetti" ? new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.6 })
    : new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: s.particles === "sparkles" ? ctx.color("accent") : "#ffffff", emissiveIntensity: s.particles === "sparkles" ? 1.5 : 0.4, roughness: 0.4 });
  const inst = new THREE.InstancedMesh(geo, mat, n);
  const W = FRAME * aspect * 1.2, H = FRAME * 1.15;
  const seeds = Array.from({ length: n }, (_, i) => { if (s.particles === "confetti") inst.setColorAt(i, colors[Math.floor(r() * colors.length)]); return { x: (r() - 0.5) * W, y: r(), z: (r() - 0.5) * 0.6, v: 0.6 + r() * 0.8, a: r() * 6.28, b: r() * 6.28, w: 2 + r() * 4, sway: 0.02 + r() * 0.04 }; });
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
  const set = (sec) => {
    seeds.forEach((d, i) => {
      if (s.particles === "confetti") { const y = H / 2 - (((d.y * H) + sec * 0.32 * d.v) % H); p.set(d.x + Math.sin(sec * 1.7 + d.a) * d.sway, y, d.z); e.set(d.a + sec * d.w, d.b + sec * d.w * 0.7, 0); sc.setScalar(1); }
      else if (s.particles === "sparkles") { p.set(d.x, (d.y - 0.5) * H, d.z); e.set(sec * d.w, sec * d.w, 0); sc.setScalar(0.4 + 0.6 * Math.abs(Math.sin(sec * d.w * 0.8 + d.a))); }
      else { p.set(d.x + Math.sin(sec * 0.3 + d.a) * 0.05, (d.y - 0.5) * H + Math.sin(sec * 0.2 + d.b) * 0.04, d.z); e.set(0, 0, 0); sc.setScalar(1); }
      m.compose(p, q.setFromEuler(e), sc); inst.setMatrixAt(i, m);
    });
    inst.instanceMatrix.needsUpdate = true;
  };
  set(0);
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  return { node: inst, set };
}

// ── where things go: knitted's arrangements (core's, so the description and the drawing agree) ──
const arrangeAt = (as, n, gap) => arrangePositions(as, n, gap);

const CAMERA = { front: [0, 6], "three-quarter": [32, 16], top: [0, 68], low: [0, -12], close: [0, 4] };

/**
 * A scene drawn into `host` (it fills it). `cfg`: { scene, colors: {role: hex}, fonts: {display, body},
 * yarn: {id: url}, logo: url | null }. The host's data-dpr caps its pixels (the editor draws at 1),
 * and data-still draws it once and keeps it as a picture, letting its WebGL context go.
 * Answers { host, canvas, ready, seek(ms), measure(ms), info(), dispose() }.
 */
export function mount(host, cfg) {
  const sceneDesc = cfg.scene;
  const w = Math.max(2, host.clientWidth || Number(host.dataset.w) || 2), h = Math.max(2, host.clientHeight || Number(host.dataset.h) || 2);
  const still = !!host.dataset.still;
  const endMs = (sceneDesc.animate ?? []).reduce((m, c) => Math.max(m, c.endMs), 0);
  const aspect = w / h;
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
  host.append(canvas);
  const transparent = sceneDesc.look.background === "transparent" || String(sceneDesc.look.background).startsWith("yarn:");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  // Sharp at the page's scale, but never past 4096 a side (software drawing slows with pixels).
  renderer.setPixelRatio(Math.min(Number(host.dataset.dpr) || window.devicePixelRatio || 1, 4096 / Math.max(w, h)));
  renderer.setSize(w, h, false);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace;

  const colors = cfg.colors ?? {};
  const ctx = {
    color: (c) => (c ? colors[c] ?? (/^#[0-9a-f]{6}$/i.test(c) ? c : colors.primary ?? "#df5a0f") : colors.primary ?? "#df5a0f"),
    fonts: cfg.fonts ?? { display: "system-ui", body: "system-ui" },
    yarn: (ref) => (ref ? cfg.yarn?.[String(ref).replace(/^yarn:/, "")] ?? null : null),
    logo: cfg.logo ?? null,
  };

  const scene = new THREE.Scene();
  if (!transparent) scene.background = new THREE.Color(ctx.color(sceneDesc.look.background));
  const look = LIGHTS[sceneDesc.look.light] ?? LIGHTS.studio;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = look.env;
  const key = new THREE.DirectionalLight(look.key[0], look.key[1]);
  key.position.set(...look.key[2]); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.radius = look.radius ?? 4;
  Object.assign(key.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2, near: 0.1, far: 30 });
  scene.add(key, key.target, new THREE.HemisphereLight(look.fill[0], look.fill[1], look.fill[2]));
  if (look.rim) { const rim = new THREE.DirectionalLight(look.rim[0], look.rim[1]); rim.position.set(...look.rim[2]); scene.add(rim); }
  if (look.neon) for (const [c, x] of [[ctx.color("primary"), -2.5], [ctx.color("accent"), 2.5]]) { const l = new THREE.PointLight(c, 18, 12, 1.6); l.position.set(x, 1, 2); scene.add(l); }
  const floorKind = sceneDesc.look.floor ?? "shadow";
  if (floorKind !== "none") {
    const fm = floorKind === "reflective" ? new THREE.MeshStandardMaterial({ color: ctx.color(transparent ? "background" : sceneDesc.look.background), roughness: 0.18, metalness: 0.2 }) : new THREE.ShadowMaterial({ opacity: 0.28 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), fm); floor.rotation.x = -Math.PI / 2; floor.position.y = FLOOR_Y; floor.receiveShadow = true; scene.add(floor);
  }

  const camera = new THREE.PerspectiveCamera(sceneDesc.camera.fov ?? 35, aspect, 0.01, 100);
  const nodes = new Map(); // name -> { node, base, obj, model, set }
  const problems = [];
  let mixers = [], built = false, frozen = false, gone = false;

  const ready = (async () => {
    if (String(sceneDesc.look.background).startsWith("yarn:")) {
      const url = ctx.yarn(sceneDesc.look.background);
      if (url) { const tex = await texture(url).catch(() => null); if (tex) { fitCover(tex, aspect); scene.background = tex.t; } }
    }
    if (document.fonts) await document.fonts.ready;
    const build = async (list, parent) => {
      for (const o of list) {
        let made;
        if (typeof o.shape === "object" && "particles" in o.shape) made = particles(o, ctx, aspect);
        else made = await shapeNode(o, ctx).catch((e) => ({ node: new THREE.Group(), missing: String(e?.message ?? e) }));
        if (made.missing) problems.push(`${o.name}: ${made.missing}`);
        const holder = new THREE.Group(); holder.name = o.name;
        holder.add(made.node);
        const size = made.group || made.set ? 1 : o.size ?? DEFAULT_SIZE[typeof o.shape === "string" ? o.shape : Object.keys(o.shape)[0]] ?? 0.3;
        if (!made.group && !made.set) {
          const st = o.stretch ?? [1, 1, 1];
          made.node.scale.multiply(new THREE.Vector3(st[0], st[1], st[2]));
          holder.scale.setScalar(size * FRAME);
        }
        const at = o.place?.at ? new THREE.Vector3(...o.place.at).multiplyScalar(FRAME) : new THREE.Vector3();
        if (o.place?.on === "floor") at.y = FLOOR_Y + (size * FRAME * (o.stretch?.[1] ?? 1)) / 2;
        holder.position.copy(at);
        if (o.turn) holder.rotation.set(...o.turn.map((d) => (d * Math.PI) / 180));
        parent.add(holder);
        const entry = { node: holder, base: { p: holder.position.clone(), r: holder.rotation.clone(), s: holder.scale.clone() }, obj: o, set: made.set, particles: !!made.set };
        if (made.model) { const mixer = new THREE.AnimationMixer(made.model.scene); entry.mixer = mixer; entry.clips = made.model.animations; mixers.push(mixer); }
        nodes.set(o.name.toLowerCase(), entry);
        if (o.children?.length) await build(o.children, holder);
      }
    };
    const root = new THREE.Group(); scene.add(root);
    await build(sceneDesc.objects, root);
    // Arrangements: evenly, by the size of what is arranged.
    for (const a of sceneDesc.arrange ?? []) {
      const list = a.names.map((n) => nodes.get(n.toLowerCase())).filter(Boolean);
      // Spaced by what is arranged as it is drawn: a wide card needs more room than its height.
      const sizes = list.map((x) => new THREE.Box3().setFromObject(x.node).getSize(new THREE.Vector3()));
      const across = a.as === "stack" ? Math.max(...sizes.map((v) => v.y / 0.8), 0.05) : Math.max(...sizes.map((v) => Math.max(v.x, a.as === "grid" ? v.y : v.z)), 0.05);
      const step = across * (a.gap ?? 1.25);
      // Round a circle, neighbours a step apart, each facing out.
      const at = a.as === "circle" ? list.map((_, i) => { const ang = (i / list.length) * Math.PI * 2, r = list.length > 1 ? step / (2 * Math.sin(Math.PI / list.length)) : 0; return [Math.sin(ang) * r, 0, Math.cos(ang) * r, ang]; }) : arrangeAt(a.as, list.length, step);
      at.forEach((p, i) => { const e = list[i]; e.node.position.set(p[0] + e.base.p.x, p[1] + e.base.p.y, p[2] + e.base.p.z); if (p[3]) e.node.rotation.y += p[3]; e.base.p.copy(e.node.position); e.base.r.copy(e.node.rotation); });
    }
    // Aimed once, at rest: the camera does not follow what moves.
    aim();
    placeCamera();
    // Textures go to the drawing once, before the first frame is wanted.
    renderer.compile(scene, camera);
    built = true;
  })();

  // Where the camera looks, and from how far: one unit of height seen at the scene's centre,
  // pulled back only as far as needed to fit what it is told to.
  const focus = new THREE.Vector3(), fitBox = new THREE.Box3();
  let distance = 3;
  function aim() {
    const fov = THREE.MathUtils.degToRad(camera.fov);
    const want = sceneDesc.camera.preset === "close" ? FRAME * 0.62 : FRAME;
    distance = want / 2 / Math.tan(fov / 2);
    const names = Array.isArray(sceneDesc.camera.frame) ? sceneDesc.camera.frame.map((n) => n.toLowerCase()) : null;
    // What spins is fitted as the round space it sweeps, so it stays in the frame all the way
    // round; with the camera orbiting, everything is.
    const spins = new Set(sceneDesc.animate.filter((c) => c.preset === "spin").map((c) => c.target.toLowerCase()));
    const orbits = sceneDesc.animate.some((c) => c.preset === "orbit-camera");
    const swept = (b, cx, cz) => {
      let r = 0;
      for (const x of [b.min.x, b.max.x]) for (const z of [b.min.z, b.max.z]) r = Math.max(r, Math.hypot(x - cx, z - cz));
      b.expandByPoint(new THREE.Vector3(cx - r, b.min.y, cz - r)); b.expandByPoint(new THREE.Vector3(cx + r, b.max.y, cz + r));
    };
    fitBox.makeEmpty();
    for (const [name, e] of nodes) {
      if (e.particles || (names && !names.includes(name))) continue;
      const b = new THREE.Box3().setFromObject(e.node);
      if (b.isEmpty()) continue;
      if (spins.has(name)) { const c = e.node.getWorldPosition(new THREE.Vector3()); swept(b, c.x, c.z); }
      fitBox.union(b);
    }
    if (!fitBox.isEmpty() && orbits) { const c = fitBox.getCenter(new THREE.Vector3()); swept(fitBox, c.x, c.z); }
    if (fitBox.isEmpty()) focus.set(0, 0, 0); else fitBox.getCenter(focus);
    if (!fitBox.isEmpty()) {
      const size = fitBox.getSize(new THREE.Vector3()), margin = 1.18;
      const needH = (size.y * margin) / 2 / Math.tan(fov / 2) + size.z / 2;
      const needW = (size.x * margin) / 2 / Math.tan(fov / 2) / aspect + size.z / 2;
      distance = Math.max(distance, needH, needW);
    }
  }
  function placeCamera(extra = {}) {
    const [az, el] = CAMERA[sceneDesc.camera.preset] ?? CAMERA.front;
    const a = THREE.MathUtils.degToRad(az + (extra.orbit ?? 0)), e = THREE.MathUtils.degToRad(el);
    const d = distance * (extra.dolly ?? 1);
    camera.position.set(focus.x + Math.sin(a) * Math.cos(e) * d, focus.y + Math.sin(e) * d, focus.z + Math.cos(a) * Math.cos(e) * d);
    camera.lookAt(focus);
    key.target.position.copy(focus);
  }

  /** Every clip set to `ms`, then one frame drawn (unless `draw` is false: measure only places). */
  function seek(ms, draw = true) {
    if (frozen || gone) return;
    // A card with nothing to say about time shows the scene settled, at its end.
    if (still && !ms) ms = endMs;
    const sec = ms / 1000;
    for (const e of nodes.values()) { e.node.position.copy(e.base.p); e.node.rotation.copy(e.base.r); e.node.scale.copy(e.base.s); e.node.visible = true; if (e.set) e.set(sec); }
    let orbit = 0, dolly = 1;
    for (const c of sceneDesc.animate) {
      const p = (ms - c.startMs) / (c.endMs - c.startMs), k = ease(c.ease ?? (c.preset === "spin" || c.preset === "orbit-camera" ? "linear" : "ease-in-out"), p);
      const prm = c.params ?? {};
      if (c.target === "camera") {
        if (c.preset === "orbit-camera") orbit += 360 * Number(prm.turns ?? 0.25) * k;
        if (c.preset === "dolly-in") dolly *= 1 + (Number(prm.from ?? 1.35) - 1) * (1 - k);
        continue;
      }
      const e = nodes.get(c.target.toLowerCase()); if (!e) continue;
      const n = e.node, size = e.base.s.x;
      const cycles = Math.max(1, Math.round((c.endMs - c.startMs) / Number(prm.period ?? 2000)));
      switch (c.preset) {
        case "spin": n.rotation.y += Math.PI * 2 * Number(prm.turns ?? 1) * k; break;
        case "float": n.position.y += Number(prm.height ?? 0.1) * FRAME * Math.sin(Math.PI * 2 * cycles * clamp01(p)) * (p > 0 && p < 1 ? 1 : 0); break;
        case "bob": { const b = Math.sin(Math.PI * 2 * cycles * clamp01(p)); n.position.y += Number(prm.height ?? 0.08) * FRAME * b * (p > 0 && p < 1 ? 1 : 0); n.rotation.z += 0.06 * b * (p > 0 && p < 1 ? 1 : 0); break; }
        case "wave": n.rotation.z += THREE.MathUtils.degToRad(Number(prm.angle ?? 14)) * Math.sin(Math.PI * 2 * cycles * clamp01(p)) * (p > 0 && p < 1 ? 1 : 0); break;
        case "pop-in": if (p <= 0) n.visible = false; else n.scale.setScalar(size * Math.max(0.0001, k)); break;
        case "assemble": if (p <= 0) n.visible = false; else { const u = 1 - k; n.position.add(new THREE.Vector3(0, -0.25 * u, 1.1 * u)); n.rotation.x += (Math.PI / 2) * u; n.scale.setScalar(size * Math.max(0.0001, 0.4 + 0.6 * k)); } break;
        case "explode": if (p >= 1) n.visible = false; else if (p > 0) { n.position.add(new THREE.Vector3(0, 0.25 * k, 1.1 * k)); n.rotation.x -= (Math.PI / 2) * k; n.scale.setScalar(size * Math.max(0.0001, 1 - 0.6 * k)); } break;
        case "follow-path": { const from = { left: [-1, 0], right: [1, 0], top: [0, 1], bottom: [0, -1] }[prm.from] ?? [-1, 0]; const u = 1 - k; n.position.x += from[0] * FRAME * aspect * 0.7 * u; n.position.y += from[1] * FRAME * 0.7 * u + Math.sin(Math.PI * u) * 0.12 * FRAME; break; }
        case "play": if (e.mixer) { const clip = e.clips?.find((x) => x.name === prm.clip) ?? e.clips?.[0]; if (clip) { e.mixer.stopAllAction(); const act = e.mixer.clipAction(clip); act.play(); const local = Math.max(0, ms - c.startMs) / 1000; e.mixer.setTime(prm.loop === "no" ? Math.min(local, clip.duration) : local % Math.max(clip.duration, 0.001)); } } break;
      }
    }
    placeCamera({ orbit, dolly });
    if (!draw) return;
    renderer.render(scene, camera);
    if (still && built) freeze();
  }
  /** The frame as a picture in its place, and the WebGL context let go. */
  function freeze() {
    const img = new Image(); img.alt = ""; img.src = canvas.toDataURL("image/png"); img.style.cssText = canvas.style.cssText;
    self.host.append(img);
    frozen = true; self.frozen = true;
    release();
  }
  function release() { renderer.dispose(); renderer.forceContextLoss(); pmrem.dispose(); canvas.remove(); }

  /** What a check needs: where each object is on the frame (0 to 1), how big, and if it faces the camera. */
  function measure(ms) {
    seek(ms, false);
    const out = [];
    for (const e of nodes.values()) {
      if (e.particles) continue;
      const box = new THREE.Box3().setFromObject(e.node);
      if (box.isEmpty()) continue;
      const pts = [];
      for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) pts.push(new THREE.Vector3(x, y, z).project(camera));
      const xs = pts.map((p) => (p.x + 1) / 2), ys = pts.map((p) => (1 - p.y) / 2);
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(e.node.getWorldQuaternion(new THREE.Quaternion()));
      const toCam = camera.position.clone().sub(e.node.getWorldPosition(new THREE.Vector3())).normalize();
      const r = (n) => Math.round(n * 1e4) / 1e4;
      out.push({ name: e.obj.name, visible: e.node.visible, x0: r(Math.min(...xs)), x1: r(Math.max(...xs)), y0: r(Math.min(...ys)), y1: r(Math.max(...ys)), facing: r(fwd.dot(toCam)), box: [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z].map(r) });
    }
    let triangles = 0; scene.traverse((m) => { if (m.isMesh && m.geometry) { const g = m.geometry, n = (g.index ? g.index.count : g.attributes.position.count) / 3; triangles += m.isInstancedMesh ? n * m.count : n; } });
    return { objects: out, triangles: Math.round(triangles), problems };
  }

  const self = {
    host, canvas, ready, seek, measure, frozen: false,
    /** Where its clock starts on the pattern's: when its stitch comes in. */
    from: Number(host.dataset.from) || 0,
    key: keyOf(host),
    info: () => ({ triangles: renderer.info.render.triangles, problems }),
    dispose() { if (gone) return; gone = true; if (!frozen) release(); },
  };
  return self;
}
const keyOf = (host) => `${host.dataset.cfg}|${host.clientWidth}x${host.clientHeight}|${host.dataset.still ?? ""}|${host.dataset.dpr ?? ""}`;

/** Every `.kn-scene` on the page, mounted once; the stage seeks them with the pattern. */
export function mountAll(root = document) {
  const list = (window.__scenes ??= []);
  // The editor puts the whole page in again at each change: a scene drawn the same, at the same
  // size, moves to its new box rather than being built again.
  const left = list.filter((s) => !document.contains(s.host));
  for (const host of root.querySelectorAll(".kn-scene")) {
    if (host.__scene) continue;
    const same = left.findIndex((s) => !s.frozen && s.key === keyOf(host));
    if (same >= 0) {
      const s = left.splice(same, 1)[0];
      host.append(s.canvas); s.host = host; s.from = Number(host.dataset.from) || 0; host.__scene = s;
      continue;
    }
    let cfg; try { cfg = JSON.parse(host.dataset.cfg); } catch { continue; }
    host.__scene = mount(host, cfg);
    list.push(host.__scene);
  }
  // Those no longer on the page are let go.
  window.__scenes = list.filter((s) => { if (document.contains(s.host)) return true; s.dispose(); return false; });
  return window.__scenes;
}
