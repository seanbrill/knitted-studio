// Shapes knitted computes, so a model says what it wants and gets exact paths (December plan,
// phase 10). A model's own arithmetic is where drawings come out lumpy: a star with one arm
// short, a curve with a kink, a bubble whose tail does not meet it. Here each shape is a few
// numbers, and its path is made the same way every time (blobs and waves from a seed).
//
// Everything here is pure: no fonts, no booleans. Text outlines and the operations that need
// real geometry (union, subtract, offset, outline a stroke, smooth) are the engine's, in
// draw.ts, through paper.js and fontkit; they reach here as path data.
//
// Places and sizes are in the drawing's own units, its viewBox's. A shape is placed by its
// middle (at), except lines and curves, which go through their points. Angles are degrees,
// clockwise, 0 pointing up.

export type SvgPoint = [number, number];

export interface ShapeStyle {
  /** A colour (#hex), "none", or a role of the brand's Swatch: "role:primary". */
  fill?: string;
  stroke?: string;
  /** The stroke's width. */
  width?: number;
  cap?: "round" | "butt" | "square";
  join?: "round" | "miter" | "bevel";
  opacity?: number;
  /** Turned about its middle, degrees clockwise. */
  rotate?: number;
}

export type ShapeSpec = ShapeStyle & { id?: string } & (
  | { shape: "circle"; at: SvgPoint; r: number }
  | { shape: "ellipse"; at: SvgPoint; rx: number; ry: number }
  | { shape: "rect"; at: SvgPoint; w: number; h: number; round?: number }
  | { shape: "polygon"; at: SvgPoint; r: number; sides: number; round?: number; turn?: number }
  | { shape: "star"; at: SvgPoint; r: number; points?: number; inner?: number; round?: number; turn?: number }
  | { shape: "ring"; at: SvgPoint; r: number; thickness: number }
  | { shape: "arc"; at: SvgPoint; r: number; from: number; to: number; thickness?: number }
  | { shape: "arrow"; from: SvgPoint; to: SvgPoint; thickness?: number; head?: number }
  | { shape: "bubble"; at: SvgPoint; w: number; h: number; round?: number; tail: SvgPoint; tailWidth?: number }
  | { shape: "badge"; at: SvgPoint; r: number; bumps?: number; depth?: number; zigzag?: boolean }
  | { shape: "ribbon"; at: SvgPoint; w: number; h: number; notch?: number }
  | { shape: "wave"; at: SvgPoint; w: number; h: number; waves?: number; amp?: number; seed?: number; fillTo?: "bottom" | "top" | "none" }
  | { shape: "blob"; at: SvgPoint; r: number; points?: number; wobble?: number; seed?: number }
  | { shape: "curve"; points: SvgPoint[]; closed?: boolean; tension?: number }
  | { shape: "line"; points: SvgPoint[]; closed?: boolean }
  | { shape: "path"; d: string }
);

export const SHAPE_KINDS = ["circle", "ellipse", "rect", "polygon", "star", "ring", "arc", "arrow", "bubble", "badge", "ribbon", "wave", "blob", "curve", "line", "path"] as const;

export class ShapeProblem extends Error {}

/** A number for path data: at most 2 decimals, no trailing zeros. */
export const n2 = (v: number): string => {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? "0" : String(r);
};
const P = (p: SvgPoint) => `${n2(p[0])} ${n2(p[1])}`;
const rad = (deg: number) => ((deg - 90) * Math.PI) / 180;
const polar = (c: SvgPoint, r: number, deg: number): SvgPoint => [c[0] + r * Math.cos(rad(deg)), c[1] + r * Math.sin(rad(deg))];
const sub = (a: SvgPoint, b: SvgPoint): SvgPoint => [a[0] - b[0], a[1] - b[1]];
const add = (a: SvgPoint, b: SvgPoint): SvgPoint => [a[0] + b[0], a[1] + b[1]];
const mul = (a: SvgPoint, k: number): SvgPoint => [a[0] * k, a[1] * k];
const len = (a: SvgPoint) => Math.hypot(a[0], a[1]);
const unit = (a: SvgPoint): SvgPoint => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };

/** Seeded, so a blob or a wave is made again the same: mulberry32. */
export function seeded(seed: number): () => number {
  let a = (Math.floor(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Straight lines through points. */
export function linePath(pts: SvgPoint[], closed = false): string {
  if (pts.length < 2) throw new ShapeProblem("A line needs two points or more.");
  return `M${P(pts[0])}` + pts.slice(1).map((p) => `L${P(p)}`).join("") + (closed ? "Z" : "");
}

/** A smooth curve through every point (Catmull-Rom, as cubic Béziers). tension 1 is the usual; 0 is straight lines. */
export function curvePath(pts: SvgPoint[], closed = false, tension = 1): string {
  if (pts.length < 2) throw new ShapeProblem("A curve needs two points or more.");
  if (pts.length === 2) return linePath(pts, closed);
  const k = Math.max(0, Math.min(2, tension)) / 6;
  const at = (i: number): SvgPoint => closed ? pts[(i + pts.length) % pts.length] : pts[Math.max(0, Math.min(pts.length - 1, i))];
  const segs = closed ? pts.length : pts.length - 1;
  let d = `M${P(pts[0])}`;
  for (let i = 0; i < segs; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const c1 = add(p1, mul(sub(p2, p0), k));
    const c2 = sub(p2, mul(sub(p3, p1), k));
    d += `C${P(c1)} ${P(c2)} ${P(p2)}`;
  }
  return d + (closed ? "Z" : "");
}

/** A closed polygon with its corners rounded by `round` (cut back along each edge, a curve through the corner). */
export function roundedPolygon(pts: SvgPoint[], round = 0): string {
  if (!(round > 0)) return linePath(pts, true);
  const n = pts.length;
  let d = "";
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n], cur = pts[i], next = pts[(i + 1) % n];
    const toPrev = sub(prev, cur), toNext = sub(next, cur);
    const k = Math.min(round, len(toPrev) / 2, len(toNext) / 2);
    const a = add(cur, mul(unit(toPrev), k)), b = add(cur, mul(unit(toNext), k));
    d += (i === 0 ? `M${P(a)}` : `L${P(a)}`) + `Q${P(cur)} ${P(b)}`;
  }
  return d + "Z";
}

function rectPath(c: SvgPoint, w: number, h: number, round = 0): string {
  const x0 = c[0] - w / 2, y0 = c[1] - h / 2, x1 = x0 + w, y1 = y0 + h;
  const r = Math.max(0, Math.min(round, w / 2, h / 2));
  if (!r) return `M${P([x0, y0])}H${n2(x1)}V${n2(y1)}H${n2(x0)}Z`;
  return `M${P([x0 + r, y0])}H${n2(x1 - r)}A${n2(r)} ${n2(r)} 0 0 1 ${P([x1, y0 + r])}V${n2(y1 - r)}A${n2(r)} ${n2(r)} 0 0 1 ${P([x1 - r, y1])}H${n2(x0 + r)}A${n2(r)} ${n2(r)} 0 0 1 ${P([x0, y1 - r])}V${n2(y0 + r)}A${n2(r)} ${n2(r)} 0 0 1 ${P([x0 + r, y0])}Z`;
}

function ellipsePath(c: SvgPoint, rx: number, ry: number): string {
  return `M${P([c[0] - rx, c[1]])}A${n2(rx)} ${n2(ry)} 0 1 1 ${P([c[0] + rx, c[1]])}A${n2(rx)} ${n2(ry)} 0 1 1 ${P([c[0] - rx, c[1]])}Z`;
}

/** An arc of a circle: a line along it, or a band `thickness` wide. A whole turn with a thickness is a ring. */
function arcPath(c: SvgPoint, r: number, from: number, to: number, thickness?: number): string {
  let sweep = to - from;
  if (!(Math.abs(sweep) > 0)) throw new ShapeProblem("An arc's from and to are the same angle: give it some length.");
  if (Math.abs(sweep) >= 360) {
    if (!thickness) return ellipsePath(c, r, r);
    return ringPath(c, r, thickness);
  }
  if (sweep < 0) { [from, to] = [to, from]; sweep = -sweep; }
  const large = sweep > 180 ? 1 : 0;
  if (!thickness) return `M${P(polar(c, r, from))}A${n2(r)} ${n2(r)} 0 ${large} 1 ${P(polar(c, r, to))}`;
  const ro = r + thickness / 2, ri = Math.max(0, r - thickness / 2);
  return `M${P(polar(c, ro, from))}A${n2(ro)} ${n2(ro)} 0 ${large} 1 ${P(polar(c, ro, to))}L${P(polar(c, ri, to))}A${n2(ri)} ${n2(ri)} 0 ${large} 0 ${P(polar(c, ri, from))}Z`;
}

function ringPath(c: SvgPoint, r: number, thickness: number): string {
  const ro = r + thickness / 2, ri = Math.max(0.01, r - thickness / 2);
  // Outer clockwise, inner the other way: a hole with the usual fill rule.
  return ellipsePath(c, ro, ro) + `M${P([c[0] - ri, c[1]])}A${n2(ri)} ${n2(ri)} 0 1 0 ${P([c[0] + ri, c[1]])}A${n2(ri)} ${n2(ri)} 0 1 0 ${P([c[0] - ri, c[1]])}Z`;
}

function starPoints(c: SvgPoint, r: number, points: number, inner: number, turn: number): SvgPoint[] {
  const out: SvgPoint[] = [];
  for (let i = 0; i < points * 2; i++) out.push(polar(c, i % 2 ? r * inner : r, turn + (i * 180) / points));
  return out;
}

function polygonPoints(c: SvgPoint, r: number, sides: number, turn: number): SvgPoint[] {
  return Array.from({ length: sides }, (_, i) => polar(c, r, turn + (i * 360) / sides));
}

function arrowPath(from: SvgPoint, to: SvgPoint, thickness: number, head: number): string {
  const v = sub(to, from), L = len(v);
  if (L <= 0) throw new ShapeProblem("An arrow's from and to are the same point.");
  const u = unit(v), nrm: SvgPoint = [-u[1], u[0]];
  const hl = Math.min(head * 0.9, L * 0.6), hw = head / 2, tw = thickness / 2;
  const base = add(from, mul(u, L - hl));
  const pts: SvgPoint[] = [
    add(from, mul(nrm, tw)), add(base, mul(nrm, tw)), add(base, mul(nrm, hw)), to,
    add(base, mul(nrm, -hw)), add(base, mul(nrm, -tw)), add(from, mul(nrm, -tw)),
  ];
  return linePath(pts, true);
}

/** A rounded box with a tail that ends at `tail`, a point outside it. */
function bubblePath(c: SvgPoint, w: number, h: number, round: number, tail: SvgPoint, tailWidth: number): string {
  const x0 = c[0] - w / 2, y0 = c[1] - h / 2, x1 = x0 + w, y1 = y0 + h;
  const r = Math.max(0, Math.min(round, w / 2, h / 2));
  const dx = tail[0] < x0 ? x0 - tail[0] : tail[0] > x1 ? tail[0] - x1 : 0;
  const dy = tail[1] < y0 ? y0 - tail[1] : tail[1] > y1 ? tail[1] - y1 : 0;
  if (!dx && !dy) throw new ShapeProblem("A bubble's tail ends inside the bubble: put its point outside, where the speaker is.");
  const side = dy >= dx ? (tail[1] > y1 ? "bottom" : "top") : (tail[0] > x1 ? "right" : "left");
  const along = side === "top" || side === "bottom" ? w : h;
  const tw = Math.min(tailWidth, along - 2 * r - 2);
  if (tw <= 0) throw new ShapeProblem("The bubble is too small for its corners and a tail: make it bigger or its round smaller.");
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const bx = clamp(tail[0], x0 + r + tw / 2, x1 - r - tw / 2), by = clamp(tail[1], y0 + r + tw / 2, y1 - r - tw / 2);
  const A = (to: SvgPoint) => (r ? `A${n2(r)} ${n2(r)} 0 0 1 ${P(to)}` : `L${P(to)}`);
  let d = `M${P([x0 + r, y0])}`;
  if (side === "top") d += `L${P([bx - tw / 2, y0])}L${P(tail)}L${P([bx + tw / 2, y0])}`;
  d += `L${P([x1 - r, y0])}` + A([x1, y0 + r]);
  if (side === "right") d += `L${P([x1, by - tw / 2])}L${P(tail)}L${P([x1, by + tw / 2])}`;
  d += `L${P([x1, y1 - r])}` + A([x1 - r, y1]);
  if (side === "bottom") d += `L${P([bx + tw / 2, y1])}L${P(tail)}L${P([bx - tw / 2, y1])}`;
  d += `L${P([x0 + r, y1])}` + A([x0, y1 - r]);
  if (side === "left") d += `L${P([x0, by + tw / 2])}L${P(tail)}L${P([x0, by - tw / 2])}`;
  d += `L${P([x0, y0 + r])}` + A([x0 + r, y0]);
  return d + "Z";
}

function badgePath(c: SvgPoint, r: number, bumps: number, depth: number, zigzag: boolean): string {
  const pts: SvgPoint[] = [];
  for (let i = 0; i < bumps * 2; i++) pts.push(polar(c, i % 2 ? r * (1 - depth) : r, (i * 180) / bumps));
  return zigzag ? linePath(pts, true) : curvePath(pts, true, 1);
}

function ribbonPath(c: SvgPoint, w: number, h: number, notch: number): string {
  const x0 = c[0] - w / 2, y0 = c[1] - h / 2, x1 = x0 + w, y1 = y0 + h;
  const k = Math.max(0, Math.min(notch, w / 4));
  return linePath([[x0, y0], [x1, y0], [x1 - k, c[1]], [x1, y1], [x0, y1], [x0 + k, c[1]]], true);
}

function wavePath(c: SvgPoint, w: number, h: number, waves: number, amp: number, seed: number | undefined, fillTo: "bottom" | "top" | "none"): string {
  const x0 = c[0] - w / 2, x1 = x0 + w, y0 = c[1] - h / 2, y1 = y0 + h;
  const rnd = seed === undefined ? null : seeded(seed);
  const phase = rnd ? rnd() * Math.PI * 2 : 0;
  const per = 8, steps = Math.max(2, Math.round(waves * per));
  const pts: SvgPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = amp * (rnd ? 0.75 + rnd() * 0.5 : 1);
    pts.push([x0 + t * w, c[1] + a * Math.sin(phase + t * waves * Math.PI * 2)]);
  }
  const line = curvePath(pts, false, 1);
  if (fillTo === "none") return line;
  return line + `L${P([x1, fillTo === "bottom" ? y1 : y0])}L${P([x0, fillTo === "bottom" ? y1 : y0])}Z`;
}

function blobPath(c: SvgPoint, r: number, points: number, wobble: number, seed: number): string {
  const rnd = seeded(seed);
  const pts = Array.from({ length: points }, (_, i) => polar(c, r * (1 + wobble * (rnd() * 2 - 1)), (i * 360) / points + (rnd() - 0.5) * (180 / points) * wobble));
  return curvePath(pts, true, 1);
}

const isPt = (p: unknown): p is SvgPoint => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === "number" && Number.isFinite(v));
const need = (cond: unknown, msg: string) => { if (!cond) throw new ShapeProblem(msg); };
const pos = (v: unknown, what: string) => { need(typeof v === "number" && Number.isFinite(v) && v > 0, `${what} must be a number above 0.`); return v as number; };

/** The path data of one shape, made exactly. */
export function shapePath(s: ShapeSpec): string {
  const name = s.id ? `${s.shape} ${s.id}` : `The ${s.shape}`;
  if ("at" in s) need(isPt(s.at), `${name}: give at as [x, y], its middle in the drawing's units.`);
  switch (s.shape) {
    case "circle": return ellipsePath(s.at, pos(s.r, `${name}'s r`), s.r);
    case "ellipse": return ellipsePath(s.at, pos(s.rx, `${name}'s rx`), pos(s.ry, `${name}'s ry`));
    case "rect": return rectPath(s.at, pos(s.w, `${name}'s w`), pos(s.h, `${name}'s h`), s.round ?? 0);
    case "polygon": {
      const sides = Math.round(s.sides);
      need(sides >= 3 && sides <= 64, `${name} needs 3 to 64 sides.`);
      return roundedPolygon(polygonPoints(s.at, pos(s.r, `${name}'s r`), sides, s.turn ?? 0), s.round ?? 0);
    }
    case "star": {
      const points = Math.round(s.points ?? 5);
      need(points >= 3 && points <= 64, `${name} needs 3 to 64 points.`);
      const inner = s.inner ?? 0.5;
      need(inner > 0 && inner < 1, `${name}'s inner is its inner radius as a share of r: between 0 and 1, like 0.5.`);
      return roundedPolygon(starPoints(s.at, pos(s.r, `${name}'s r`), points, inner, s.turn ?? 0), s.round ?? 0);
    }
    case "ring": return ringPath(s.at, pos(s.r, `${name}'s r`), pos(s.thickness, `${name}'s thickness`));
    case "arc": return arcPath(s.at, pos(s.r, `${name}'s r`), Number(s.from), Number(s.to), s.thickness);
    case "arrow": {
      need(isPt(s.from) && isPt(s.to), `${name}: give from and to as [x, y].`);
      const t = s.thickness ?? Math.max(1, len(sub(s.to, s.from)) / 12);
      return arrowPath(s.from, s.to, t, s.head ?? t * 3);
    }
    case "bubble": {
      need(isPt(s.tail), `${name}: give tail as [x, y], the point its tail ends at, outside the bubble.`);
      const w = pos(s.w, `${name}'s w`), h = pos(s.h, `${name}'s h`);
      return bubblePath(s.at, w, h, s.round ?? Math.min(w, h) * 0.2, s.tail, s.tailWidth ?? Math.min(w, h) * 0.22);
    }
    case "badge": {
      const bumps = Math.round(s.bumps ?? 16);
      need(bumps >= 4 && bumps <= 64, `${name} needs 4 to 64 bumps.`);
      const depth = s.depth ?? 0.08;
      need(depth > 0 && depth < 0.6, `${name}'s depth is how deep its bumps go, as a share of r: above 0 and under 0.6, like 0.08.`);
      return badgePath(s.at, pos(s.r, `${name}'s r`), bumps, depth, !!s.zigzag);
    }
    case "ribbon": { const h = pos(s.h, `${name}'s h`); return ribbonPath(s.at, pos(s.w, `${name}'s w`), h, s.notch ?? h * 0.35); }
    case "wave": {
      const h = pos(s.h, `${name}'s h`), waves = s.waves ?? 2;
      need(waves > 0 && waves <= 40, `${name}'s waves is how many, from above 0 to 40.`);
      return wavePath(s.at, pos(s.w, `${name}'s w`), h, waves, s.amp ?? h * 0.25, s.seed, s.fillTo ?? "bottom");
    }
    case "blob": {
      const points = Math.round(s.points ?? 6);
      need(points >= 3 && points <= 24, `${name} needs 3 to 24 points.`);
      const wobble = s.wobble ?? 0.22;
      need(wobble >= 0 && wobble <= 0.8, `${name}'s wobble is from 0 (a circle) to 0.8.`);
      return blobPath(s.at, pos(s.r, `${name}'s r`), points, wobble, s.seed ?? 1);
    }
    case "curve": need(Array.isArray(s.points) && s.points.every(isPt), `${name}: give points as [[x, y], ...].`); return curvePath(s.points, !!s.closed, s.tension ?? 1);
    case "line": need(Array.isArray(s.points) && s.points.every(isPt), `${name}: give points as [[x, y], ...].`); return linePath(s.points, !!s.closed);
    case "path": need(typeof s.d === "string" && /^\s*[Mm]/.test(s.d), `${name}: d is path data that starts with M.`); return s.d.trim();
    default: throw new ShapeProblem(`There is no shape "${(s as { shape: string }).shape}". The shapes are ${SHAPE_KINDS.join(", ")}.`);
  }
}

/** Where a shape's middle is, for turning it. */
export function shapeMiddle(s: ShapeSpec): SvgPoint | null {
  if ("at" in s && isPt(s.at)) return s.at;
  if (s.shape === "arrow") return mul(add(s.from, s.to), 0.5);
  if ((s.shape === "curve" || s.shape === "line") && s.points?.length) {
    const xs = s.points.map((p) => p[0]), ys = s.points.map((p) => p[1]);
    return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  }
  return null;
}
