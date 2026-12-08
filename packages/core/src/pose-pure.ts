// A rigged 3D model posed (December plan, phase 11b): which way each limb points, in the
// character's own space (+y up, +z its front, +x its own left), so a pose means the same on any
// rig with Mixamo's bone names, whatever pose it was rigged in. The runtime turns each bone to
// point its limb that way, the body first, then the arms and the legs. Pure.

export const POSE_LIMBS = ["spine", "head", "leftArm", "leftForeArm", "rightArm", "rightForeArm", "leftUpLeg", "leftLeg", "rightUpLeg", "rightLeg"] as const;
export type PoseLimb = (typeof POSE_LIMBS)[number];
export type PoseDir = [number, number, number];

export const LIMB_WORDS: Record<PoseLimb, string> = {
  spine: "the body", head: "the head", leftArm: "its left upper arm", leftForeArm: "its left forearm", rightArm: "its right upper arm", rightForeArm: "its right forearm",
  leftUpLeg: "its left thigh", leftLeg: "its left shin", rightUpLeg: "its right thigh", rightLeg: "its right shin",
};

export interface ScenePose {
  /** The preset it started from, for words. */
  preset?: string;
  /** Mirrored: the preset with its left and right swapped (a wave with the left hand). */
  mirror?: boolean;
  /** Where each limb points, every limb the pose sets. */
  limbs: Partial<Record<PoseLimb, PoseDir>>;
}

type Limbs = Partial<Record<PoseLimb, PoseDir>>;
/** Arms and legs given for the left side, the right side made by mirroring. */
const both = (l: Limbs): Limbs => {
  const out: Limbs = { ...l };
  for (const [k, v] of Object.entries(l) as [PoseLimb, PoseDir][]) if (k.startsWith("left")) out[k.replace("left", "right") as PoseLimb] = [-v[0], v[1], v[2]];
  return out;
};
const RELAXED: Limbs = { spine: [0, 1, 0], head: [0, 1, 0.03], ...both({ leftArm: [0.3, -1, 0.05], leftForeArm: [0.22, -1, 0.18], leftUpLeg: [0.06, -1, 0], leftLeg: [0.04, -1, -0.03] }) };

export interface ModelPose { id: string; name: string; about: string; limbs: Limbs }
const preset = (id: string, name: string, about: string, limbs: Limbs): ModelPose => ({ id, name, about, limbs: { ...RELAXED, ...limbs } });

/** Right-handed where one hand leads: mirror: true for the left. */
export const MODEL_POSES: ModelPose[] = [
  preset("stand", "Standing", "standing at ease, arms down", {}),
  preset("t-pose", "T-pose", "arms straight out to the sides", both({ leftArm: [1, 0, 0], leftForeArm: [1, 0, 0] })),
  preset("wave", "Waving", "waving with its right hand", { rightArm: [-1, 0.6, 0.1], rightForeArm: [-0.2, 1, 0.15], head: [-0.08, 1, 0.05] }),
  preset("cheer", "Cheering", "both arms up", both({ leftArm: [0.65, 1, 0.1], leftForeArm: [0.3, 1, 0.05] })),
  preset("point", "Pointing", "pointing ahead with its right hand", { rightArm: [-0.12, 0.05, 1], rightForeArm: [-0.08, 0.08, 1] }),
  preset("point-up", "Pointing up", "its right hand pointing up", { rightArm: [-0.25, 1, 0.1], rightForeArm: [-0.1, 1, 0.05] }),
  preset("thumbs-up", "Thumbs up", "its right forearm raised in front, as for a thumbs up", { rightArm: [-0.2, -1, 0.35], rightForeArm: [-0.25, 0.55, 1] }),
  preset("think", "Thinking", "its right hand at its chin, head tilted", { rightArm: [-0.15, -1, 0.45], rightForeArm: [0.3, 1, 0.5], head: [0.1, 1, 0.12] }),
  preset("shrug", "Shrugging", "forearms out, palms up", both({ leftArm: [0.55, -1, 0.2], leftForeArm: [1, 0.3, 0.7] })),
  preset("hands-on-hips", "Hands on hips", "elbows out, hands at its hips", both({ leftArm: [0.75, -1, -0.15], leftForeArm: [-0.8, -0.55, 0.1] })),
  preset("welcome", "Welcoming", "arms open toward us", both({ leftArm: [1, -0.25, 0.35], leftForeArm: [1, -0.05, 0.6] })),
  preset("jump", "Jumping", "arms up, knees bent", both({ leftArm: [0.6, 1, 0.1], leftForeArm: [0.3, 1, 0.05], leftUpLeg: [0.12, -0.55, 0.85], leftLeg: [0.06, -1, -0.6] })),
  preset("sit", "Sitting", "sitting, thighs level, hands toward its knees", both({ leftUpLeg: [0.14, -0.05, 1], leftLeg: [0.06, -1, 0.05], leftArm: [0.2, -1, 0.45], leftForeArm: [0.12, -0.3, 1] })),
  preset("walk", "Walking", "mid-stride, right leg ahead", {
    rightUpLeg: [-0.05, -1, 0.35], rightLeg: [-0.04, -1, 0.1], leftUpLeg: [0.05, -1, -0.3], leftLeg: [0.04, -1, -0.4],
    leftArm: [0.25, -1, 0.3], leftForeArm: [0.2, -0.9, 0.5], rightArm: [-0.25, -1, -0.25], rightForeArm: [-0.2, -1, 0.05],
  }),
  preset("run", "Running", "running, right knee up, arms swinging", {
    spine: [0, 1, 0.2], rightUpLeg: [-0.05, -0.65, 0.75], rightLeg: [-0.03, -1, -0.45], leftUpLeg: [0.05, -0.9, -0.45], leftLeg: [0.03, -0.5, -1],
    leftArm: [0.12, -0.75, 0.65], leftForeArm: [0.08, 0.45, 1], rightArm: [-0.12, -0.85, -0.55], rightForeArm: [-0.08, -0.3, 1],
  }),
  preset("bow", "Bowing", "bowing toward us", { spine: [0, 0.55, 0.85], head: [0, 0.35, 1], ...both({ leftArm: [0.15, -1, 0.1], leftForeArm: [0.15, -1, 0.1] }) }),
];
export const MODEL_POSE_IDS = MODEL_POSES.map((p) => p.id);

/** Words for a direction: up, down, forward, back, out (to its own side), in, left, right, joined with "-". */
const WORD: Record<string, (side: number) => PoseDir> = {
  up: () => [0, 1, 0], down: () => [0, -1, 0], forward: () => [0, 0, 1], ahead: () => [0, 0, 1], front: () => [0, 0, 1], back: () => [0, 0, -1], backward: () => [0, 0, -1],
  out: (side) => [side || 1, 0, 0], in: (side) => [-(side || 1), 0, 0], left: () => [1, 0, 0], right: () => [-1, 0, 0],
};

export class PoseProblem extends Error {}
const fail = (m: string): never => { throw new PoseProblem(m); };

const sideOf = (limb: PoseLimb) => (limb.startsWith("left") ? 1 : limb.startsWith("right") ? -1 : 0);
const norm = (v: PoseDir): PoseDir => { const l = Math.hypot(...v); return l ? (v.map((n) => Math.round((n / l) * 1000) / 1000) as PoseDir) : fail("A direction cannot be nothing: give [x, y, z] or words like \"up-out\"."); };

/** A limb's direction, as [x, y, z] or in words. */
export function poseDir(v: unknown, limb: PoseLimb): PoseDir {
  if (Array.isArray(v)) {
    if (v.length !== 3 || v.some((n) => !Number.isFinite(Number(n)))) fail(`${LIMB_WORDS[limb]} points [x, y, z]: x its own left, y up, z its front.`);
    return norm(v.map(Number) as PoseDir);
  }
  const words = String(v ?? "").toLowerCase().split(/[\s,+-]+|\band\b/).filter(Boolean);
  if (!words.length) fail(`Say where ${LIMB_WORDS[limb]} points: up, down, forward, back, out, in, or a mix like "up-out".`);
  const sum: PoseDir = [0, 0, 0];
  for (const w of words) {
    const f = WORD[w] ?? fail(`"${w}" is not a direction: use up, down, forward, back, out, in, left or right, or a mix like "forward-down".`);
    f(sideOf(limb)).forEach((n, i) => (sum[i] += n));
  }
  return norm(sum);
}

const mirrored = (l: Limbs): Limbs => Object.fromEntries((Object.entries(l) as [PoseLimb, PoseDir][]).map(([k, v]) => [k.startsWith("left") ? k.replace("left", "right") : k.startsWith("right") ? k.replace("right", "left") : k, [-v[0], v[1], v[2]]]));

/** A pose as knitted keeps it: a preset's name, or { preset, mirror, limbs }. Throws a PoseProblem in words. */
export function cleanPose(input: unknown): ScenePose {
  const o = (typeof input === "string" ? { preset: input } : input) as Record<string, unknown> | null;
  if (!o || typeof o !== "object") throw new PoseProblem(`A pose is a preset's name (${MODEL_POSE_IDS.join(", ")}), or { preset, mirror, limbs }.`);
  const id = o.preset == null || o.preset === "" ? undefined : String(o.preset).trim().toLowerCase().replace(/\s+/g, "-");
  const p = id ? MODEL_POSES.find((x) => x.id === id) ?? fail(`There is no pose called ${String(o.preset)}: they are ${MODEL_POSE_IDS.join(", ")}.`) : undefined;
  const mirror = o.mirror === true;
  let limbs: Limbs = p ? { ...p.limbs } : {};
  if (mirror) limbs = mirrored(limbs);
  const given = o.limbs;
  if (given != null) {
    if (typeof given !== "object" || Array.isArray(given)) fail(`limbs is { limb: direction }, the limbs being ${POSE_LIMBS.join(", ")}.`);
    for (const [k, v] of Object.entries(given as Record<string, unknown>)) {
      const limb = POSE_LIMBS.find((l) => l.toLowerCase() === k.toLowerCase()) ?? fail(`There is no limb called ${k}: they are ${POSE_LIMBS.join(", ")}.`);
      limbs[limb] = poseDir(v, limb);
    }
  }
  if (!p && !Object.keys(limbs).length) fail(`Give a preset (${MODEL_POSE_IDS.join(", ")}) or limbs to point.`);
  return { ...(p ? { preset: p.id } : {}), ...(mirror ? { mirror: true } : {}), limbs: Object.fromEntries(POSE_LIMBS.filter((l) => limbs[l]).map((l) => [l, norm(limbs[l]!)])) };
}

/** A pose in words: "waving with its left hand", "sitting, with its head turned". */
export function poseWords(p: ScenePose): string {
  const pre = p.preset ? MODEL_POSES.find((x) => x.id === p.preset) : undefined;
  const base = pre ? (p.mirror ? pre.about.replace(/\bright\b/g, "\u0000").replace(/\bleft\b/g, "right").replace(/\u0000/g, "left") : pre.about) : "posed limb by limb";
  const own = pre ? (POSE_LIMBS.filter((l) => p.limbs[l] && JSON.stringify(p.limbs[l]) !== JSON.stringify((p.mirror ? mirrored(pre.limbs) : pre.limbs)[l] && norm((p.mirror ? mirrored(pre.limbs) : pre.limbs)[l]!)))) : [];
  return own.length ? `${base}, with ${own.map((l) => LIMB_WORDS[l]).join(", ")} moved` : base;
}
