// How clean a drawing is, said in words after every save (December plan, phase 10). Each check
// names the elements by id, so a model can fix them with edit_svg rather than draw again.
//
// An icon set keeps a style of its own (a grid, one stroke width, its caps, joins and corners),
// kept on the Yarn folder that holds the set; an icon drawn into it is checked against it.

import { COLOR_ROLES, type ColorRole } from "./types.ts";
import { ratio } from "./contrast.ts";
import { attr, normColor, parseSvgTree, repeatedIds, unusedDefs, walk } from "./svg-edit.ts";
import { axisEdges, elementFacts, strokeFacts } from "./svg-geometry.ts";

export interface IconSetStyle {
  /** The icons' box: 24 for a 24 by 24 viewBox. */
  grid: number;
  /** The stroke width every line has. 0 for filled icons. */
  stroke: number;
  cap: "round" | "butt" | "square";
  join: "round" | "miter" | "bevel";
  /** How round the corners of its rectangles are, in the grid's units. */
  corner?: number;
}

export const DEFAULT_ICON_STYLE: IconSetStyle = { grid: 24, stroke: 2, cap: "round", join: "round", corner: 2 };

export function cleanIconStyle(raw: unknown): IconSetStyle {
  const o = (raw ?? {}) as Partial<IconSetStyle>;
  const grid = Math.round(Number(o.grid ?? 24));
  if (!(grid >= 8 && grid <= 256)) throw new Error("An icon set's grid is its icons' box: 8 to 256, like 24.");
  const stroke = Number(o.stroke ?? 2);
  if (!(stroke >= 0 && stroke <= grid / 4)) throw new Error(`An icon set's stroke is 0 (filled icons) up to a quarter of its grid (${grid / 4}).`);
  const cap = (["round", "butt", "square"] as const).find((c) => c === o.cap) ?? "round";
  const join = (["round", "miter", "bevel"] as const).find((j) => j === o.join) ?? "round";
  const corner = o.corner === undefined ? undefined : Math.max(0, Number(o.corner));
  return { grid, stroke, cap, join, ...(corner !== undefined && Number.isFinite(corner) ? { corner } : {}) };
}

const LIGHT = "#ffffff", DARK = "#1c1b1a";
const hexOf = (c: string): string | null => {
  const v = normColor(c);
  return /^#[0-9a-f]{6}$/.test(v) ? v : null;
};
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const near = (a: string, b: string) => { const x = rgb(a), y = rgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < 24; };
const grey = (h: string) => { const [r, g, b] = rgb(h); return Math.max(r, g, b) - Math.min(r, g, b) < 12; };
const list = (xs: string[], max = 6) => xs.length <= max ? xs.join(", ") : `${xs.slice(0, max).join(", ")} and ${xs.length - max} more`;

export interface DrawingCheckInput {
  /** The viewBox's width and height. */
  w: number;
  h: number;
  /** The brand's colours, by role, to tell its own colours from others. */
  swatch?: { role: ColorRole; hex: string }[];
  /** The set it belongs to, to check it against. */
  set?: { name: string; style: IconSetStyle } | null;
}

/** What to look at again, in words; empty when there is nothing. */
export function drawingChecks(svg: string, o: DrawingCheckInput): string[] {
  const out: string[] = [];
  const root = parseSvgTree(svg);
  const facts = elementFacts(root);
  const icon = !!o.set || Math.max(o.w, o.h) <= 64;

  // Too many points in one path: drawn point by point, or traced and not simplified.
  const heavy = facts.filter((f) => f.points > (icon ? 150 : 600));
  if (heavy.length) out.push(`${list(heavy.map((f) => `${f.id} (${f.points} points)`))} ${heavy.length === 1 ? "has" : "have"} a lot of points for ${icon ? "an icon" : "a drawing"}: draw ${heavy.length === 1 ? "it" : "them"} with shapes (curve, blob, polygon), or smooth ${heavy.length === 1 ? "it" : "them"}.`);

  if ([...walk(root)].some((w) => w.el.tag === "image")) out.push("It has a picture inside it (<image>): it goes soft when made bigger. Draw it, or trace the picture with trace_to_svg.");
  if ([...walk(root)].some((w) => w.el.tag === "text")) out.push("It has <text>, drawn in whatever font the viewer has: use a text shape, which is the brand's font turned into outlines.");

  const unused = unusedDefs(root);
  if (unused.length) out.push(`Defined and never used: ${list(unused)}. Take ${unused.length === 1 ? "it" : "them"} out with edit_svg remove.`);
  const twice = repeatedIds(root);
  if (twice.length) out.push(`These ids are used more than once: ${list(twice)}. Rename one of each with edit_svg rename, or a change to one changes the wrong element.`);

  // Details too small to see at icon size.
  if (icon) {
    const k = 24 / Math.max(o.w, o.h);
    const tiny = facts.filter((f) => f.box && f.depth >= 0 && f.tag !== "g" && Math.max(f.box.w, f.box.h) * k < 0.75 && !(f.width && f.width * k >= 0.75));
    if (tiny.length) out.push(`At 24 pixels ${list(tiny.map((f) => f.id))} ${tiny.length === 1 ? "is" : "are"} smaller than a pixel and will not show. Make ${tiny.length === 1 ? "it" : "them"} bigger, or take ${tiny.length === 1 ? "it" : "them"} out.`);
    const thin = strokeFacts(root).filter((s) => s.stroked && s.width !== undefined && s.width * k < 1);
    if (thin.length) out.push(`At 24 pixels the strokes of ${list(thin.map((s) => s.id))} are under a pixel wide and look faint. Make them at least ${Math.ceil((1 / k) * 100) / 100} wide.`);
  }

  // Straight edges between pixels, at the drawing's own size, when that is an icon's.
  if (icon && o.w === o.h && [16, 20, 24, 32, 48].includes(o.w)) {
    const soft = new Set<string>();
    for (const e of axisEdges(root)) {
      const edges = e.width !== undefined ? [e.at - e.width / 2, e.at + e.width / 2] : [e.at];
      if (edges.some((v) => Math.abs(v - Math.round(v)) > 0.05)) soft.add(e.id);
    }
    if (soft.size) out.push(`At ${o.w} pixels, straight edges of ${list([...soft])} fall between pixels and look soft. A line 2 wide sits on whole numbers, 1 wide on halves (like 11.5); a filled edge on whole numbers.`);
  }

  // Strokes: one width in an icon, or the set's.
  const strokes = strokeFacts(root).filter((s) => s.stroked);
  if (o.set) {
    const st = o.set.style;
    if (Math.abs(Math.max(o.w, o.h) - st.grid) > 0.01) out.push(`Its viewBox is ${o.w} by ${o.h}, and the set ${o.set.name} is drawn on a ${st.grid} grid: use viewBox="0 0 ${st.grid} ${st.grid}".`);
    if (st.stroke > 0) {
      const off = strokes.filter((s) => Math.abs((s.width ?? 1) - st.stroke) > 0.01);
      if (off.length) out.push(`The set ${o.set.name} has ${st.stroke}-wide strokes; ${list(off.map((s) => `${s.id} is ${s.width}`))}.`);
      const caps = strokes.filter((s) => s.cap !== st.cap);
      if (caps.length) out.push(`The set's line ends are ${st.cap}; ${list(caps.map((s) => s.id))} ${caps.length === 1 ? "has" : "have"} ${caps[0].cap}. Set stroke-linecap="${st.cap}".`);
      const joins = strokes.filter((s) => s.join !== st.join);
      if (joins.length) out.push(`The set's corners are joined ${st.join}; ${list(joins.map((s) => s.id))} ${joins.length === 1 ? "is" : "are"} ${joins[0].join}. Set stroke-linejoin="${st.join}".`);
    } else if (strokes.length) out.push(`The set ${o.set.name} is filled, with no strokes; ${list(strokes.map((s) => s.id))} ${strokes.length === 1 ? "has" : "have"} one.`);
    if (st.corner !== undefined) {
      const rects = [...walk(root)].filter((w) => w.el.tag === "rect" && Math.abs(Number(attr(w.el, "rx") ?? 0) - st.corner!) > 0.01);
      if (rects.length) out.push(`The set's rectangles have corners ${st.corner} round; ${list(rects.map((w) => attr(w.el, "id") ?? "rect"))} ${rects.length === 1 ? "does" : "do"} not.`);
    }
  } else if (icon) {
    const widths = [...new Set(strokes.map((s) => s.width ?? 1))];
    if (widths.length > 1) out.push(`Its strokes are ${widths.join(", ")} wide: an icon reads best with one width.`);
  }

  // Colours: the brand's, and seen on light and on dark.
  const paints = new Set<string>();
  const roleMarked = new Set<string>();
  // The <svg>'s own paint counts: its elements have it unless they say otherwise.
  for (const el of [root, ...[...walk(root)].map((w) => w.el)]) for (const p of ["fill", "stroke", "stop-color"]) {
    const v = attr(el, p);
    const h = v ? hexOf(v) : null;
    if (h) { paints.add(h); if (attr(el, `data-${p}-role`)) roleMarked.add(h); }
  }
  for (const m of svg.matchAll(/(?:fill|stroke|stop-color)\s*:\s*(#[0-9a-f]{3,6})\b/gi)) { const h = hexOf(m[1]); if (h) paints.add(h); }
  const colors = [...paints];
  if (o.swatch?.length && colors.length) {
    const theirs = colors.filter((c) => !roleMarked.has(c) && !grey(c) && !o.swatch!.some((s) => near(s.hex, c)));
    if (theirs.length) out.push(`${list(theirs)} ${theirs.length === 1 ? "is" : "are"} not among the brand's colours. To draw in the brand's, use roles: fill "role:primary" (${COLOR_ROLES.join(", ")}).`);
  }
  if (colors.length) {
    if (colors.every((c) => ratio(c, LIGHT) < 1.4)) out.push("Every colour in it is close to white: on a light page it nearly disappears.");
    if (colors.every((c) => ratio(c, DARK) < 1.4)) out.push("Every colour in it is close to the dark background: in dark mode it nearly disappears. Draw a light version, or use a role.");
  }
  return out;
}
