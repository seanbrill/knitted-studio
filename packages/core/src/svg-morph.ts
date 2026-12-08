// One drawing becoming another (December plan, phase 10b): the morph preset. Node only: it
// reads both drawings' shapes with paper.js, matches them, and samples the change between each
// pair with flubber (MIT) into a few steps of path data. The renderer eases between those steps
// and writes them as CSS keyframes of `d: path(...)` on the clip, so the change is SET by the
// pattern's clock, never waited for: the same in the editor, a knit and a frame test.
//
// Shapes are matched by id first (a drawing changed with edit_svg keeps its ids), then the rest
// biggest to biggest. A closed shape changes by flubber, which turns it the least far round; an
// open line changes point for point along its length. A shape with no partner shrinks away into
// its middle, or grows out of it.

import type paper from "paper";
import * as flubberNs from "flubber";
import { attr, drawnElements, parseSvgTree, type XEl } from "./svg-edit.ts";
import { elementPath, mul, parseTransform, scope, type SvgMatrix } from "./svg-geometry.ts";
import type { MorphPart, MorphPlan } from "./types.ts";

// flubber is CommonJS: under Node its functions are the default export; a bundler may give them by name.
const flubber = (flubberNs as unknown as { default?: typeof flubberNs }).default ?? flubberNs;

/** How many steps the change is sampled in, after the start. Between steps the browser goes straight. */
export const MORPH_STEPS = 16;

interface Seen { id: string; d: string; closed: boolean; fill: string; stroke: string; width: number; opacity: number; cap?: string; join?: string; area: number }

const viewBoxOf = (root: XEl): [number, number, number, number] => {
  const v = (attr(root, "viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  return v.length === 4 && v.every(Number.isFinite) && v[2] > 0 && v[3] > 0 ? [v[0], v[1], v[2], v[3]] : [0, 0, 24, 24];
};

/** Each drawn shape, its transforms applied, with its paint as it is seen: its own, its group's, or the drawing's. */
function shapesOf(root: XEl, fit: SvgMatrix): Seen[] {
  const out: Seen[] = [];
  const above = new Map<XEl, XEl[]>();
  const go = (el: XEl, path: XEl[]) => { for (const k of el.kids) if (k.type === "el") { above.set(k, path); go(k, [...path, k]); } };
  go(root, [root]);
  const paint = (el: XEl, k: string, d: string): string => {
    for (const e of [el, ...[...(above.get(el) ?? [])].reverse()]) {
      const v = attr(e, k) ?? new RegExp(`(?:^|;)\\s*${k}\\s*:\\s*([^;]+)`).exec(attr(e, "style") ?? "")?.[1]?.trim();
      if (v) return v;
    }
    return d;
  };
  const p = scope();
  for (const { el } of drawnElements(root)) {
    const d0 = elementPath(el);
    if (!d0) continue;
    let m = fit;
    for (const e of [...(above.get(el) ?? []).slice(1), el]) m = mul(m, parseTransform(attr(e, "transform")));
    const item = p.PathItem.create(d0);
    item.transform(new p.Matrix(m[0], m[1], m[2], m[3], m[4], m[5]));
    const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    const opacity = Number(paint(el, "opacity", "1"));
    out.push({
      id: attr(el, "id") ?? `shape_${out.length + 1}`, d: item.pathData,
      closed: /z\s*$/i.test(d0.trim()) || ["circle", "ellipse", "rect", "polygon"].includes(el.tag),
      fill: paint(el, "fill", "#000000"), stroke: paint(el, "stroke", "none"), width: Number(paint(el, "stroke-width", "1")) * k,
      opacity: Number.isFinite(opacity) ? opacity : 1, cap: paint(el, "stroke-linecap", "") || undefined, join: paint(el, "stroke-linejoin", "") || undefined,
      area: Math.abs(item.bounds.width * item.bounds.height),
    });
    item.remove();
  }
  return out;
}

/** The plan of one drawing becoming another, the second fitted into the first's box. */
export function morphPlan(fromSvg: string, toSvg: string): MorphPlan {
  const a = parseSvgTree(fromSvg), b = parseSvgTree(toSvg);
  const va = viewBoxOf(a), vb = viewBoxOf(b);
  const s = Math.min(va[2] / vb[2], va[3] / vb[3]);
  const fitB: SvgMatrix = [s, 0, 0, s, va[0] + (va[2] - vb[2] * s) / 2 - vb[0] * s, va[1] + (va[3] - vb[3] * s) / 2 - vb[1] * s];
  const A = shapesOf(a, [1, 0, 0, 1, 0, 0]), B = shapesOf(b, fitB);
  if (!A.length || !B.length) throw new Error(`${!A.length ? "The first" : "The second"} drawing has no shapes to change.`);
  const side = Math.max(va[2], va[3]);
  const seg = side / 40;
  const dp = side >= 200 ? 1 : 2;
  const round = (d: string) => d.replace(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi, (n) => String(Math.round(Number(n) * 10 ** dp) / 10 ** dp));
  const p = scope();
  const middle = (d: string): [number, number] => { const it = p.PathItem.create(d); const c = it.bounds.center; it.remove(); return [c.x, c.y]; };

  // Pairs: the same id first, then the rest biggest to biggest.
  const pairs: [Seen | null, Seen | null][] = [];
  const restB = new Set(B);
  const restA: Seen[] = [];
  for (const x of A) {
    const y = B.find((q) => q.id === x.id && restB.has(q));
    if (y) { pairs.push([x, y]); restB.delete(y); } else restA.push(x);
  }
  const bigA = restA.sort((u, v) => v.area - u.area), bigB = [...restB].sort((u, v) => v.area - u.area);
  for (let i = 0; i < Math.max(bigA.length, bigB.length); i++) pairs.push([bigA[i] ?? null, bigB[i] ?? null]);

  const parts: MorphPart[] = [];
  for (const [x, y] of pairs) {
    const one = (x ?? y)!;
    const ringsX = x ? flubber.splitPathString(x.d) : [], ringsY = y ? flubber.splitPathString(y.d) : [];
    // At its very ends flubber gives back the shape as it was given, in other commands than its
    // steps between; so the ends are taken a hair inside, where every step is written alike.
    let at: (t: number) => string;
    if (x && y && !(x.closed && y.closed) && ringsX.length === 1 && ringsY.length === 1) {
      // Open lines: point for point along their lengths, never closed.
      const n = 48;
      const points = (d: string) => {
        const it = p.PathItem.create(d) as paper.Path;
        const L = it.length;
        const pts = Array.from({ length: n + 1 }, (_, i) => it.getPointAt(Math.min(L, (i / n) * L)) ?? it.lastSegment.point);
        it.remove();
        return pts;
      };
      const P = points(x.d), Q = points(y.d);
      at = (t) => P.map((pt, i) => `${i ? "L" : "M"}${pt.x + (Q[i].x - pt.x) * t} ${pt.y + (Q[i].y - pt.y) * t}`).join("");
    } else {
      const fns: ((t: number) => string)[] = [];
      for (let i = 0; i < Math.max(ringsX.length, ringsY.length); i++) {
        const rx = ringsX[i], ry = ringsY[i];
        if (rx && ry) fns.push(flubber.interpolate(rx, ry, { maxSegmentLength: seg }));
        else if (rx) { const [cx, cy] = middle(rx); fns.push((flubber.toCircle as (f: string, x: number, y: number, r: number, o: flubberNs.Options) => flubberNs.Interpolator)(rx, cx, cy, side / 1000, { maxSegmentLength: seg })); }
        else { const [cx, cy] = middle(ry); fns.push(flubber.fromCircle(cx, cy, side / 1000, ry, { maxSegmentLength: seg })); }
      }
      at = (t) => fns.map((f) => f(t)).join("");
    }
    parts.push({
      id: one.id, frames: Array.from({ length: MORPH_STEPS + 1 }, (_, k) => round(at(Math.min(0.999, Math.max(0.001, k / MORPH_STEPS))))),
      fill: [x?.fill ?? y!.fill, y?.fill ?? x!.fill], stroke: [x?.stroke ?? y!.stroke, y?.stroke ?? x!.stroke],
      width: [x?.width ?? y!.width, y?.width ?? x!.width], opacity: [x ? x.opacity : 0, y ? y.opacity : 0],
      ...(one.cap ? { cap: one.cap } : {}), ...(one.join ? { join: one.join } : {}),
    });
  }
  return { viewBox: va, parts };
}
