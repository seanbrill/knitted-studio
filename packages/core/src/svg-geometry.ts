// The geometry behind drawings (December plan, phase 10): what a model's arithmetic gets
// wrong, done exactly. paper.js (MIT) for booleans, smoothing, boxes and transforms;
// paperjs-offset (MIT) for offsets and outlined strokes; fontkit (MIT) for text turned into
// outlines in the brand's own font (it reads woff2, which the bundled fonts all are); svgo
// (MIT) to optimise a drawing without losing its ids or viewBox.
//
// Node only. A list of shapes (ShapeSpec, or an op over earlier ones) becomes markup here;
// svg-shapes.ts makes each plain shape's path.

import paper from "paper";
import { PaperOffset } from "paperjs-offset";
import * as fontkit from "fontkit";
import { optimize } from "svgo";
import { readFileSync } from "node:fs";
import { bundledFont, fontPath, manifest } from "@knitted/fonts";
import { n2, shapePath, shapeMiddle, ShapeProblem, SHAPE_KINDS, type SvgPoint, type ShapeSpec, type ShapeStyle } from "./svg-shapes.ts";
import { attr, drawnElements, type SvgBox, type XEl } from "./svg-edit.ts";

let ready = false;
/** paper.js, set up once for this process. */
export function scope(): typeof paper {
  if (!ready) { paper.setup(new paper.Size(1, 1)); ready = true; }
  return paper;
}

type PItem = paper.PathItem;
const toItem = (d: string): PItem => { const p = scope(); return p.PathItem.create(d) as PItem; };
const dataOf = (item: PItem): string => roundPath(item.pathData);

/** Path data with every number kept to 2 decimals. */
export function roundPath(d: string): string {
  return d.replace(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi, (m) => n2(Number(m)));
}

// ---- A transform attribute, as a matrix ----

export type SvgMatrix = [number, number, number, number, number, number];
type M = SvgMatrix;
const I: M = [1, 0, 0, 1, 0, 0];
/** One transform after another, as SVG's matrix(a b c d e f). */
export const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

/** An SVG transform list (translate, rotate, scale, matrix, skewX, skewY) as one matrix. */
export function parseTransform(t: string | undefined): M {
  let m: M = I;
  for (const f of (t ?? "").matchAll(/(matrix|translate|rotate|scale|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const v = f[2].split(/[\s,]+/).filter(Boolean).map(Number);
    let n: M = I;
    switch (f[1]) {
      case "matrix": if (v.length === 6) n = v as M; break;
      case "translate": n = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0]; break;
      case "scale": n = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0]; break;
      case "rotate": {
        const a = ((v[0] ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
        const r: M = [c, s, -s, c, 0, 0];
        n = v.length >= 3 ? mul(mul([1, 0, 0, 1, v[1], v[2]], r), [1, 0, 0, 1, -v[1], -v[2]]) : r;
        break;
      }
      case "skewX": n = [1, 0, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 1, 0, 0]; break;
      case "skewY": n = [1, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0]; break;
    }
    m = mul(m, n);
  }
  return m;
}

const num = (el: XEl, k: string, d = 0) => { const v = parseFloat(attr(el, k) ?? ""); return Number.isFinite(v) ? v : d; };

/** An element's outline as path data, in its own units (before its transform), or null for what has none (use, text, image). */
export function elementPath(el: XEl): string | null {
  switch (el.tag) {
    case "path": return attr(el, "d")?.trim() || null;
    case "circle": { const r = num(el, "r"); if (!(r > 0)) return null; return shapePath({ shape: "circle", at: [num(el, "cx"), num(el, "cy")], r }); }
    case "ellipse": { const rx = num(el, "rx"), ry = num(el, "ry"); if (!(rx > 0 && ry > 0)) return null; return shapePath({ shape: "ellipse", at: [num(el, "cx"), num(el, "cy")], rx, ry }); }
    case "rect": {
      const w = num(el, "width"), h = num(el, "height");
      if (!(w > 0 && h > 0)) return null;
      return shapePath({ shape: "rect", at: [num(el, "x") + w / 2, num(el, "y") + h / 2], w, h, round: num(el, "rx", num(el, "ry")) });
    }
    case "line": return `M${num(el, "x1")} ${num(el, "y1")}L${num(el, "x2")} ${num(el, "y2")}`;
    case "polyline": case "polygon": {
      const v = (attr(el, "points") ?? "").trim().split(/[\s,]+/).map(Number);
      if (v.length < 4 || v.some((x) => !Number.isFinite(x))) return null;
      let d = `M${v[0]} ${v[1]}`;
      for (let i = 2; i + 1 < v.length; i += 2) d += `L${v[i]} ${v[i + 1]}`;
      return d + (el.tag === "polygon" ? "Z" : "");
    }
    default: return null;
  }
}

/** The outline of an element and everything in it, in its parent's units (its own transform applied). */
function outlineOf(el: XEl, at: M = I): PItem[] {
  const m = mul(at, parseTransform(attr(el, "transform")));
  if (el.tag === "g" || el.tag === "symbol") return el.kids.flatMap((k) => (k.type === "el" ? outlineOf(k, m) : []));
  const d = elementPath(el);
  if (!d) return [];
  try {
    const item = toItem(d);
    item.transform(new (scope().Matrix)(m[0], m[1], m[2], m[3], m[4], m[5]));
    return [item];
  } catch { return []; }
}

/** An element's box in its parent's units, its stroke left out; null when it draws no outline. */
export function boxOf(el: XEl): SvgBox | null {
  const items = outlineOf(el);
  if (!items.length) return null;
  let b = items[0].bounds;
  for (const it of items.slice(1)) b = b.unite(it.bounds);
  return { x: b.x, y: b.y, w: b.width, h: b.height };
}

/** How many points an element's path has, its curves' handles counted: its numbers, in pairs. */
export function pathPoints(d: string): number {
  return Math.round((d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).length / 2);
}

/**
 * The straight edges that run across or down, in the drawing's units, each with its element and
 * whether it is a stroke (and how wide) or the edge of a fill: where an icon goes soft when an
 * edge falls between two pixels.
 */
export function axisEdges(root: XEl): { id: string; axis: "h" | "v"; at: number; width?: number }[] {
  const out: { id: string; axis: "h" | "v"; at: number; width?: number }[] = [];
  const read = (el: XEl, k: string) => attr(el, k) ?? new RegExp(`(?:^|;)\\s*${k}\\s*:\\s*([^;]+)`).exec(attr(el, "style") ?? "")?.[1]?.trim();
  const go = (el: XEl, m: M, inh: { stroke?: string; width?: string; fill?: string }) => {
    for (const k of el.kids) {
      if (k.type !== "el" || k.tag === "defs" || k.tag === "clipPath" || k.tag === "mask") continue;
      const here = { stroke: read(k, "stroke") ?? inh.stroke, width: read(k, "stroke-width") ?? inh.width, fill: read(k, "fill") ?? inh.fill };
      if (k.tag === "g") { go(k, mul(m, parseTransform(attr(k, "transform"))), here); continue; }
      const stroked = !!here.stroke && here.stroke !== "none";
      const filled = here.fill !== "none";
      if (!stroked && !filled) continue;
      for (const item of outlineOf(k, m)) {
        const paths = (item as paper.CompoundPath).children ? ((item as paper.CompoundPath).children as paper.Path[]) : [item as paper.Path];
        for (const p of paths) for (const c of p.curves ?? []) {
          if (!c.isStraight() || c.length < 1e-6) continue;
          const a = c.point1, b = c.point2;
          const axis = Math.abs(a.y - b.y) < 1e-6 ? "h" : Math.abs(a.x - b.x) < 1e-6 ? "v" : null;
          if (!axis) continue;
          out.push({ id: attr(k, "id") ?? k.tag, axis, at: axis === "h" ? a.y : a.x, ...(stroked ? { width: parseFloat(here.width ?? "1") } : {}) });
        }
      }
    }
  };
  go(root, parseTransform(attr(root, "transform")), { stroke: read(root, "stroke"), width: read(root, "stroke-width"), fill: read(root, "fill") });
  return out;
}

// ---- Text, in the brand's font, as outlines ----

export interface FontSource { display?: { family: string; file?: string }; body?: { family: string; file?: string } }

const fontCache = new Map<string, fontkit.Font>();
function loadFont(family: string, file?: string): fontkit.Font {
  const key = file ?? family;
  let f = fontCache.get(key);
  if (!f) {
    const path = file ?? (bundledFont(family) ? fontPath(bundledFont(family)!.file) : null);
    if (!path) throw new ShapeProblem(`The font "${family}" is not one knitted has. Its own fonts are ${manifest.map((m: { family: string }) => m.family).slice(0, 12).join(", ")}, and the brand's display and body fonts.`);
    const made = fontkit.create(readFileSync(path));
    f = ("fonts" in made ? (made as unknown as { fonts: fontkit.Font[] }).fonts[0] : made) as fontkit.Font;
    fontCache.set(key, f);
  }
  return f;
}

/** Words as filled outlines: placed by their middle (at), like the other shapes. */
export function textPath(o: { text: string; at: SvgPoint; size: number; font?: string; weight?: number; anchor?: "start" | "middle" | "end"; spacing?: number }, fonts: FontSource): string {
  const text = String(o.text ?? "");
  if (!text.trim()) throw new ShapeProblem("A text shape needs its text.");
  if (text.length > 200) throw new ShapeProblem("A text shape is for a few words, like a badge's or a logo's: at most 200 characters.");
  if (!(o.size > 0)) throw new ShapeProblem("A text shape needs a size above 0, its letters' height in the drawing's units.");
  const slot = o.font === "body" ? fonts.body : o.font === "display" || !o.font ? fonts.display : null;
  let font = slot ? loadFont(slot.family, slot.file) : loadFont(o.font!);
  if (o.weight && font.variationAxes?.wght) {
    const ax = font.variationAxes.wght;
    font = font.getVariation({ wght: Math.max(ax.min, Math.min(ax.max, o.weight)) });
  }
  const run = font.layout(text);
  const k = o.size / font.unitsPerEm;
  const spacing = (o.spacing ?? 0) * font.unitsPerEm;
  let pen = 0;
  const p = scope();
  const parts: PItem[] = [];
  run.glyphs.forEach((g, i) => {
    const d = g.path.toSVG();
    if (d) {
      const item = toItem(d);
      item.transform(new p.Matrix(1, 0, 0, -1, pen + run.positions[i].xOffset, -run.positions[i].yOffset));
      parts.push(item);
    }
    pen += run.positions[i].xAdvance + spacing;
  });
  if (!parts.length) throw new ShapeProblem(`The font has no letters for "${text}".`);
  const width = (pen - spacing) * k;
  const capH = (font.capHeight || font.ascent * 0.7) * k;
  const x0 = o.anchor === "start" ? o.at[0] : o.anchor === "end" ? o.at[0] - width : o.at[0] - width / 2;
  const base = o.at[1] + capH / 2;
  const all = new p.CompoundPath({ children: parts, insert: false });
  all.transform(new p.Matrix(k, 0, 0, k, x0, base));
  return dataOf(all);
}

// ---- A list of shapes, and ops over them, as markup ----

export type ShapeOp =
  | { op: "union" | "subtract" | "intersect" | "exclude"; of: string[]; keep?: boolean }
  | { op: "offset"; of: string; by: number; keep?: boolean }
  | { op: "outline"; of: string; keep?: boolean }
  | { op: "smooth"; of: string; keep?: boolean }
  | { op: "mirror"; of: string; axis?: "x" | "y"; about?: number; keep?: boolean }
  | { op: "align"; of: string[]; to: "left" | "center" | "right" | "top" | "middle" | "bottom" }
  | { op: "distribute"; of: string[]; axis?: "x" | "y" };

export type ShapeText = { shape: "text"; text: string; at: SvgPoint; size: number; font?: string; weight?: number; anchor?: "start" | "middle" | "end"; spacing?: number };
export type ShapeItem = ShapeStyle & { id?: string } & (ShapeSpec | ShapeText | ShapeOp);

export const SHAPE_OPS = ["union", "subtract", "intersect", "exclude", "offset", "outline", "smooth", "mirror", "align", "distribute"] as const;

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

/** Turn a shapes list into elements. Shapes used up by an op are not drawn themselves, unless it says keep. */
export function shapesMarkup(items: ShapeItem[], fonts: FontSource): { markup: string; ids: string[] } {
  if (!Array.isArray(items) || !items.length) throw new ShapeProblem("Give shapes: a list, like [{ shape: \"star\", at: [12, 12], r: 9, fill: \"role:primary\" }].");
  if (items.length > 300) throw new ShapeProblem("At most 300 shapes in one go: use a group, or draw it in parts with edit_svg.");
  const byId = new Map<string, { d: string; style: ShapeStyle; drawn: boolean; order: number }>();
  const order: string[] = [];
  let auto = 0;
  const p = scope();
  const get = (id: string, what: string) => {
    const s = byId.get(id);
    if (!s) throw new ShapeProblem(`${what}: there is no shape "${id}" before it. Name a shape with id, then use the name.`);
    return s;
  };
  const styleOf = (it: ShapeItem, from?: ShapeStyle): ShapeStyle => {
    const o = it as unknown as Record<string, unknown>;
    return { ...(from ?? {}), ...Object.fromEntries(["fill", "stroke", "width", "cap", "join", "opacity", "rotate"].filter((k) => o[k] !== undefined).map((k) => [k, o[k]])) };
  };
  items.forEach((it, i) => {
    const where = `Shape ${i + 1}${it.id ? ` (${it.id})` : ""}`;
    try {
      const id = it.id ? String(it.id) : `${"op" in it ? it.op : it.shape}_${++auto}`;
      if (!/^[a-z][a-z0-9_-]{0,40}$/i.test(id)) throw new ShapeProblem("an id is a short name of letters, numbers and _, starting with a letter.");
      if (byId.has(id) && !("op" in it && (it.op === "align" || it.op === "distribute"))) throw new ShapeProblem(`the id ${id} is used twice.`);
      if ("op" in it) {
        switch (it.op) {
          case "union": case "subtract": case "intersect": case "exclude": {
            if (!Array.isArray(it.of) || it.of.length < 2) throw new ShapeProblem(`${it.op} needs of: two shapes or more, by id.`);
            const parts = it.of.map((x) => get(x, where));
            let acc = toItem(parts[0].d);
            const how = it.op === "union" ? "unite" : it.op;
            for (const q of parts.slice(1)) acc = acc[how](toItem(q.d), { insert: false }) as PItem;
            if (!it.keep) parts.forEach((q) => { q.drawn = false; });
            byId.set(id, { d: dataOf(acc), style: styleOf(it, parts[0].style), drawn: true, order: i }); order.push(id);
            return;
          }
          case "offset": case "outline": case "smooth": case "mirror": {
            const src = get(it.of, where);
            let out: PItem;
            if (it.op === "offset") {
              if (!Number.isFinite(it.by) || it.by === 0) throw new ShapeProblem("offset needs by: how far out (or in, below 0), in the drawing's units.");
              out = PaperOffset.offset(toItem(src.d) as paper.Path, it.by, { insert: false, join: "round" }) as PItem;
            } else if (it.op === "outline") {
              const w = src.style.width ?? 1;
              out = PaperOffset.offsetStroke(toItem(src.d) as paper.Path, w / 2, { insert: false, join: src.style.join === "miter" ? "miter" : "round", cap: src.style.cap === "butt" ? "butt" : "round" }) as PItem;
            } else if (it.op === "smooth") {
              const item = toItem(src.d);
              (item as paper.Path).smooth?.({ type: "catmull-rom" });
              out = item;
            } else {
              const item = toItem(src.d);
              const b = item.bounds;
              const axis = it.axis ?? "x";
              const about = it.about ?? (axis === "x" ? b.center.x : b.center.y);
              item.transform(axis === "x" ? new p.Matrix(-1, 0, 0, 1, 2 * about, 0) : new p.Matrix(1, 0, 0, -1, 0, 2 * about));
              out = item;
            }
            if (!it.keep && it.op !== "mirror") src.drawn = false;
            const style = it.op === "outline" ? { ...src.style, fill: src.style.stroke ?? src.style.fill, stroke: undefined, width: undefined } : src.style;
            byId.set(id, { d: dataOf(out), style: styleOf(it, style), drawn: true, order: i }); order.push(id);
            return;
          }
          case "align": case "distribute": {
            if (!Array.isArray(it.of) || it.of.length < 2) throw new ShapeProblem(`${it.op} needs of: two shapes or more, by id.`);
            const parts = it.of.map((x) => ({ id: x, s: get(x, where) }));
            const boxes = parts.map((q) => toItem(q.s.d).bounds);
            const moveBy = (q: { s: { d: string } }, dx: number, dy: number) => { const item = toItem(q.s.d); item.translate(new p.Point(dx, dy)); q.s.d = dataOf(item); };
            if (it.op === "align") {
              const to = it.to;
              const all = boxes.reduce((a, b) => a.unite(b));
              parts.forEach((q, j) => {
                const b = boxes[j];
                const dx = to === "left" ? all.left - b.left : to === "right" ? all.right - b.right : to === "center" ? all.center.x - b.center.x : 0;
                const dy = to === "top" ? all.top - b.top : to === "bottom" ? all.bottom - b.bottom : to === "middle" ? all.center.y - b.center.y : 0;
                if (!["left", "right", "center", "top", "bottom", "middle"].includes(to)) throw new ShapeProblem("align's to is left, center, right, top, middle or bottom.");
                moveBy(q, dx, dy);
              });
            } else {
              if (parts.length < 3) throw new ShapeProblem("distribute needs three shapes or more.");
              const x = (it.axis ?? "x") === "x";
              const idx = parts.map((_, j) => j).sort((a, b) => (x ? boxes[a].left - boxes[b].left : boxes[a].top - boxes[b].top));
              const first = boxes[idx[0]], last = boxes[idx[idx.length - 1]];
              const total = idx.reduce((s, j) => s + (x ? boxes[j].width : boxes[j].height), 0);
              const gap = ((x ? last.right - first.left : last.bottom - first.top) - total) / (idx.length - 1);
              let pos = x ? first.left : first.top;
              for (const j of idx) { moveBy(parts[j], x ? pos - boxes[j].left : 0, x ? 0 : pos - boxes[j].top); pos += (x ? boxes[j].width : boxes[j].height) + gap; }
            }
            return;
          }
          default: throw new ShapeProblem(`there is no op "${(it as { op: string }).op}". The ops are ${SHAPE_OPS.join(", ")}.`);
        }
      }
      if (!("shape" in it)) throw new ShapeProblem(`give shape (${SHAPE_KINDS.join(", ")}, text) or op (${SHAPE_OPS.join(", ")}).`);
      const d = it.shape === "text" ? textPath(it as ShapeText, fonts) : shapePath(it as ShapeSpec);
      const style = styleOf(it);
      if (style.rotate) {
        const mid = it.shape === "text" ? (it as ShapeText).at : shapeMiddle(it as ShapeSpec) ?? [0, 0];
        const item = toItem(d); item.rotate(style.rotate, new p.Point(mid[0], mid[1]));
        byId.set(id, { d: dataOf(item), style: { ...style, rotate: undefined }, drawn: true, order: i });
      } else byId.set(id, { d: roundPath(d), style, drawn: true, order: i });
      order.push(id);
    } catch (e) {
      if (e instanceof ShapeProblem) throw new ShapeProblem(`${where}: ${e.message}`);
      throw e;
    }
  });
  const out: string[] = [];
  const ids: string[] = [];
  for (const id of order) {
    const s = byId.get(id)!;
    if (!s.drawn) continue;
    const st = s.style;
    const open = !/[Zz]\s*$/.test(s.d);
    const fill = st.fill ?? (st.stroke && open ? "none" : "#000000");
    const a = [`id="${esc(id)}"`, `d="${s.d}"`, `fill="${esc(fill)}"`];
    if (st.stroke) {
      a.push(`stroke="${esc(st.stroke)}"`, `stroke-width="${n2(st.width ?? 1)}"`);
      if (st.cap) a.push(`stroke-linecap="${st.cap}"`);
      if (st.join) a.push(`stroke-linejoin="${st.join}"`);
    }
    if (st.opacity !== undefined && st.opacity < 1) a.push(`opacity="${n2(Math.max(0, st.opacity))}"`);
    out.push(`<path ${a.join(" ")}/>`);
    ids.push(id);
  }
  return { markup: out.join(""), ids };
}

// ---- Optimising ----

/** svgo, set to keep every id, the viewBox and the brand's role marks. Returns the smaller markup. */
export function optimiseSvg(svg: string): string {
  const r = optimize(svg, {
    multipass: true,
    floatPrecision: 2,
    plugins: [
      {
        name: "preset-default",
        params: {
          overrides: {
            cleanupIds: false,
            // These move, merge or drop elements, and with them the ids a model names.
            mergePaths: false,
            collapseGroups: false,
            moveElemsAttrsToGroup: false,
            moveGroupAttrsToElems: false,
            convertShapeToPath: false,
            removeUnknownsAndDefaults: { keepDataAttrs: true, keepRoleAttr: true },
          },
        },
      },
    ],
  });
  return r.data;
}

/** The drawn elements' outlines, for the checks: each with its id, tag, box and points. */
export function elementFacts(root: XEl): { id: string; tag: string; depth: number; box: SvgBox | null; points: number; fill?: string; stroke?: string; width?: number }[] {
  return drawnElements(root).map(({ el, depth }) => {
    const d = el.tag === "path" ? attr(el, "d") ?? "" : "";
    const width = parseFloat(attr(el, "stroke-width") ?? /stroke-width\s*:\s*([\d.]+)/.exec(attr(el, "style") ?? "")?.[1] ?? "");
    return {
      id: attr(el, "id") ?? el.tag, tag: el.tag, depth, box: boxOf(el), points: d ? pathPoints(d) : 0,
      fill: attr(el, "fill"), stroke: attr(el, "stroke"), width: Number.isFinite(width) ? width : undefined,
    };
  });
}

/** Every element, with what it inherits from groups (stroke width, caps), for checking a set's style. */
export function strokeFacts(root: XEl): { id: string; width?: number; cap?: string; join?: string; stroked: boolean }[] {
  const out: { id: string; width?: number; cap?: string; join?: string; stroked: boolean }[] = [];
  const read = (el: XEl, k: string) => attr(el, k) ?? new RegExp(`(?:^|;)\\s*${k}\\s*:\\s*([^;]+)`).exec(attr(el, "style") ?? "")?.[1]?.trim();
  const go = (el: XEl, inh: { stroke?: string; width?: string; cap?: string; join?: string }) => {
    for (const k of el.kids) {
      if (k.type !== "el") continue;
      const here = { stroke: read(k, "stroke") ?? inh.stroke, width: read(k, "stroke-width") ?? inh.width, cap: read(k, "stroke-linecap") ?? inh.cap, join: read(k, "stroke-linejoin") ?? inh.join };
      if (["path", "circle", "ellipse", "rect", "line", "polyline", "polygon"].includes(k.tag)) {
        const stroked = !!here.stroke && here.stroke !== "none";
        out.push({ id: attr(k, "id") ?? k.tag, stroked, width: stroked ? parseFloat(here.width ?? "1") : undefined, cap: stroked ? here.cap ?? "butt" : undefined, join: stroked ? here.join ?? "miter" : undefined });
      }
      if (k.tag !== "defs") go(k, here);
    }
  };
  go(root, { stroke: read(root, "stroke"), width: read(root, "stroke-width"), cap: read(root, "stroke-linecap"), join: read(root, "stroke-linejoin") });
  return out;
}

