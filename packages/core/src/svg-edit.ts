// A drawing changed by its elements, not sent again whole (December plan, phase 10). Every
// element gets a readable id when it is saved, so a model names what to change: recolour the
// eyes, turn the arm 15 degrees, replace the mouth, take a shape away. All the changes in one
// go are made or none are.
//
// The SVG is read into a small tree of its own here (a model's drawing is small, and the
// parsers that keep every byte as it was are big). What is not an element (comments, text,
// <![CDATA[ ]]> in a <style>) is kept as it was, in its place.
//
// Pure: no geometry. Where an op needs an element's box (turning about its middle), the caller
// passes boxOf, which the engine answers with paper.js.

import { COLOR_ROLES, type ColorRole } from "./types.ts";

export interface XEl { type: "el"; tag: string; attrs: [string, string][]; kids: XKid[]; selfClose?: boolean }
export type XKid = XEl | { type: "text"; text: string } | { type: "raw"; text: string };

export class SvgEditProblem extends Error {}

const NAME = /[A-Za-z_:][\w:.-]*/y;

/** Read SVG markup into a tree; the root is the <svg>. Throws on markup that does not close. */
export function parseSvgTree(svg: string): XEl {
  let i = 0;
  const s = svg;
  const root: XEl = { type: "el", tag: "#doc", attrs: [], kids: [] };
  const stack: XEl[] = [root];
  const top = () => stack[stack.length - 1];
  const fail = (msg: string): never => { throw new SvgEditProblem(`${msg} (at character ${i}). Check every tag is closed and every attribute is quoted.`); };
  while (i < s.length) {
    const lt = s.indexOf("<", i);
    if (lt < 0) { const t = s.slice(i); if (t.trim()) top().kids.push({ type: "text", text: t }); break; }
    if (lt > i) top().kids.push({ type: "text", text: s.slice(i, lt) });
    i = lt;
    if (s.startsWith("<!--", i)) { const e = s.indexOf("-->", i); if (e < 0) fail("A comment is not closed"); top().kids.push({ type: "raw", text: s.slice(i, e + 3) }); i = e + 3; continue; }
    if (s.startsWith("<![CDATA[", i)) { const e = s.indexOf("]]>", i); if (e < 0) fail("A CDATA block is not closed"); top().kids.push({ type: "raw", text: s.slice(i, e + 3) }); i = e + 3; continue; }
    if (s.startsWith("<?", i) || s.startsWith("<!", i)) { const e = s.indexOf(">", i); if (e < 0) fail("A declaration is not closed"); if (stack.length > 1) top().kids.push({ type: "raw", text: s.slice(i, e + 1) }); i = e + 1; continue; }
    if (s.startsWith("</", i)) {
      NAME.lastIndex = i + 2; const m = NAME.exec(s); if (!m) fail("A closing tag has no name");
      const tag = m![0];
      const e = s.indexOf(">", NAME.lastIndex); if (e < 0) fail(`</${tag} is not closed`);
      const open = top();
      if (open.tag !== tag) fail(open.tag === "#doc" ? `</${tag}> closes nothing` : `<${open.tag}> is not closed before </${tag}>`);
      stack.pop(); i = e + 1; continue;
    }
    NAME.lastIndex = i + 1; const m = NAME.exec(s); if (!m) fail("A tag has no name");
    const el: XEl = { type: "el", tag: m![0], attrs: [], kids: [] };
    let j = NAME.lastIndex;
    for (;;) {
      while (/\s/.test(s[j] ?? "")) j++;
      if (s[j] === ">") { j++; break; }
      if (s[j] === "/" && s[j + 1] === ">") { el.selfClose = true; j += 2; break; }
      if (j >= s.length) fail(`<${el.tag} is not closed`);
      NAME.lastIndex = j; const a = NAME.exec(s); if (!a) fail(`<${el.tag} has an attribute with no name`);
      j = NAME.lastIndex;
      while (/\s/.test(s[j] ?? "")) j++;
      if (s[j] !== "=") { el.attrs.push([a![0], ""]); continue; }
      j++; while (/\s/.test(s[j] ?? "")) j++;
      const q = s[j];
      if (q !== '"' && q !== "'") fail(`${a![0]} on <${el.tag}> is not quoted`);
      const e = s.indexOf(q, j + 1); if (e < 0) fail(`${a![0]} on <${el.tag}> is not closed`);
      el.attrs.push([a![0], s.slice(j + 1, e)]); j = e + 1;
    }
    top().kids.push(el);
    if (!el.selfClose) stack.push(el);
    i = j;
  }
  if (stack.length > 1) fail(`<${top().tag}> is not closed`);
  const svgEl = root.kids.find((k): k is XEl => k.type === "el");
  if (!svgEl || svgEl.tag !== "svg") throw new SvgEditProblem("That is not an SVG: its first element is not <svg>.");
  return svgEl;
}

/** Write a tree back as markup. */
export function writeSvgTree(el: XEl): string {
  const attrs = el.attrs.map(([k, v]) => ` ${k}="${v.replace(/"/g, "&quot;")}"`).join("");
  if (el.selfClose && !el.kids.length) return `<${el.tag}${attrs}/>`;
  return `<${el.tag}${attrs}>${el.kids.map((k) => (k.type === "el" ? writeSvgTree(k) : k.text)).join("")}</${el.tag}>`;
}

export const attr = (el: XEl, k: string): string | undefined => el.attrs.find((a) => a[0] === k)?.[1];
export function setAttr(el: XEl, k: string, v: string | null): void {
  const i = el.attrs.findIndex((a) => a[0] === k);
  if (v === null) { if (i >= 0) el.attrs.splice(i, 1); return; }
  if (i >= 0) el.attrs[i][1] = v; else el.attrs.push([k, v]);
}

/** Elements that draw, or hold what draws: each gets an id. */
export const DRAWN = new Set(["g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "text", "use", "image", "symbol"]);
const SKIP = new Set(["defs", "clipPath", "mask", "pattern", "linearGradient", "radialGradient", "filter", "style", "title", "desc", "metadata", "marker"]);

export function* walk(el: XEl, depth = 0): Generator<{ el: XEl; depth: number; parent: XEl }> {
  for (const k of el.kids) if (k.type === "el") { yield { el: k, depth, parent: el }; yield* walk(k, depth + 1); }
}

/** Every drawn element (outside <defs> and the like), in document order. */
export function drawnElements(root: XEl): { el: XEl; depth: number; parent: XEl }[] {
  const out: { el: XEl; depth: number; parent: XEl }[] = [];
  const go = (el: XEl, depth: number) => {
    for (const k of el.kids) {
      if (k.type !== "el" || SKIP.has(k.tag)) continue;
      if (DRAWN.has(k.tag)) out.push({ el: k, depth, parent: el });
      go(k, depth + 1);
    }
  };
  go(root, 0);
  return out;
}

const TAG_WORD: Record<string, string> = { g: "group", path: "shape", circle: "circle", ellipse: "ellipse", rect: "rect", line: "line", polyline: "line", polygon: "shape", text: "text", use: "copy", image: "picture", symbol: "symbol" };
/** An id as a model would write one: lower case, words joined by _. */
export function idWord(raw: string): string {
  const w = raw.toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^[^a-z]+/, "").replace(/_+/g, "_").replace(/_$/, "");
  return w.slice(0, 40);
}

/**
 * Give every drawn element a readable id, keeping the ones it has: a group's children take
 * the group's name (arm_1, arm_2), the rest their kind (shape_3, circle_1). Says how many.
 */
export function giveIds(root: XEl): number {
  const used = new Set<string>();
  for (const { el } of walk(root)) { const id = attr(el, "id"); if (id) used.add(id); }
  const counters = new Map<string, number>();
  const next = (base: string) => {
    let n = counters.get(base) ?? 0, id: string;
    do { n++; id = `${base}_${n}`; } while (used.has(id));
    counters.set(base, n); used.add(id); return id;
  };
  let given = 0;
  const go = (el: XEl, base: string | null) => {
    for (const k of el.kids) {
      if (k.type !== "el" || SKIP.has(k.tag)) continue;
      const own = attr(k, "id");
      // A group named by whoever drew it names what is in it (arm_1, arm_2); one given an id here does not.
      if (DRAWN.has(k.tag) && !own) { setAttr(k, "id", next(k.tag === "g" ? (base ? `${base}_group` : "group") : base ?? TAG_WORD[k.tag] ?? k.tag)); given++; }
      go(k, k.tag === "g" && own ? idWord(own) || base : base);
    }
  };
  go(root, null);
  return given;
}

/** Ids used more than once. */
export function repeatedIds(root: XEl): string[] {
  const seen = new Map<string, number>();
  for (const { el } of walk(root)) { const id = attr(el, "id"); if (id) seen.set(id, (seen.get(id) ?? 0) + 1); }
  return [...seen].filter(([, n]) => n > 1).map(([id]) => id);
}

/** The elements a selector names: "#id" or "id", ".class", or several of those with commas. */
export function select(root: XEl, sel: string): XEl[] {
  const parts = String(sel ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) throw new SvgEditProblem("Say which element: its id, like \"eye_left\", or a class, like \".eyes\".");
  const out = new Set<XEl>();
  const all = [...walk(root)].map((w) => w.el);
  for (const p of parts) {
    const hits = p.startsWith(".")
      ? all.filter((el) => (attr(el, "class") ?? "").split(/\s+/).includes(p.slice(1)))
      : all.filter((el) => attr(el, "id") === p.replace(/^#/, ""));
    if (!hits.length) {
      const ids = drawnElements(root).map((d) => attr(d.el, "id")).filter(Boolean);
      throw new SvgEditProblem(`Nothing in the drawing is ${p}. Its elements are ${ids.slice(0, 60).join(", ")}${ids.length > 60 ? `, and ${ids.length - 60} more` : ""}.`);
    }
    hits.forEach((h) => out.add(h));
  }
  return [...out];
}

function parentOf(root: XEl, el: XEl): XEl | null {
  if (root.kids.includes(el)) return root;
  for (const { el: e } of walk(root)) if (e.kids.includes(el)) return e;
  return null;
}

/** A colour as compared: #rrggbb in lower case where it can be. */
export function normColor(c: string): string {
  let v = c.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(v)) v = "#" + [...v.slice(1)].map((x) => x + x).join("");
  const named: Record<string, string> = { black: "#000000", white: "#ffffff", red: "#ff0000", blue: "#0000ff", green: "#008000" };
  return named[v] ?? v;
}

const PAINT = ["fill", "stroke", "stop-color", "color", "flood-color"] as const;
const ROLE_ATTR = (p: string) => `data-${p}-role`;

/** A paint given as a role of the brand ("role:primary"), or null. */
export function roleOf(v: string | undefined): ColorRole | null {
  const m = /^\s*role:\s*([a-z]+)\s*$/i.exec(v ?? "");
  if (!m) return null;
  const r = m[1].toLowerCase() as ColorRole;
  if (!COLOR_ROLES.includes(r)) throw new SvgEditProblem(`There is no colour role "${m[1]}". The roles are ${COLOR_ROLES.join(", ")}.`);
  return r;
}

/**
 * Paint given as a role is written as the role's colour now, and marked with the role
 * (data-fill-role="primary"), so it is a real colour everywhere (a download, another app) and
 * knitted can write the new colour when the brand changes. Returns the roles it uses.
 */
export function bindRoles(root: XEl, colorOf: (r: ColorRole) => string): ColorRole[] {
  const used = new Set<ColorRole>();
  for (const { el } of walk(root)) {
    for (const p of PAINT) {
      const v = attr(el, p);
      const r = roleOf(v);
      if (r) { setAttr(el, p, colorOf(r)); setAttr(el, ROLE_ATTR(p), r); used.add(r); }
      else if (v !== undefined && attr(el, ROLE_ATTR(p)) && !roleOf(v)) {
        // A paint set to a plain colour since: it no longer follows the role. Kept when it is still the role's colour.
        const was = attr(el, ROLE_ATTR(p)) as ColorRole;
        if (COLOR_ROLES.includes(was) && normColor(v) === normColor(colorOf(was))) used.add(was); else setAttr(el, ROLE_ATTR(p), null);
      }
    }
    const style = attr(el, "style");
    if (style && /role:/i.test(style)) {
      let next = style;
      for (const p of PAINT) {
        next = next.replace(new RegExp(`(^|;)\\s*${p}\\s*:\\s*role:\\s*([a-z]+)\\s*(?=;|$)`, "gi"), (_m, lead, role) => {
          const r = roleOf(`role:${role}`)!;
          setAttr(el, ROLE_ATTR(p), r); used.add(r);
          return `${lead}${p}:${colorOf(r)}`;
        });
      }
      setAttr(el, "style", next);
    }
  }
  return [...used];
}

/**
 * Paint that is exactly one of the brand's colours becomes that colour's role, so it follows
 * the brand from now on (roles: true when a drawing is saved). Returns how many paints.
 */
export function rolesFromColors(root: XEl, swatch: { role: ColorRole; hex: string }[]): number {
  const byHex = new Map<string, ColorRole>();
  for (const r of COLOR_ROLES) { const c = swatch.find((s) => s.role === r); if (c && !byHex.has(normColor(c.hex))) byHex.set(normColor(c.hex), r); }
  let n = 0;
  for (const { el } of walk(root)) for (const p of PAINT) {
    const v = attr(el, p);
    const r = v ? byHex.get(normColor(v)) : undefined;
    if (r && !attr(el, ROLE_ATTR(p))) { setAttr(el, p, `role:${r}`); n++; }
  }
  return n;
}

/** Write each role-bound paint in the brand's colours now. Says whether anything changed. */
export function rebindRoles(root: XEl, colorOf: (r: ColorRole) => string): boolean {
  let changed = false;
  for (const { el } of walk(root)) {
    for (const p of PAINT) {
      const r = attr(el, ROLE_ATTR(p)) as ColorRole | undefined;
      if (!r || !COLOR_ROLES.includes(r)) continue;
      const hex = colorOf(r);
      const style = attr(el, "style");
      const inStyle = style && new RegExp(`(^|;)\\s*${p}\\s*:`, "i").test(style);
      if (inStyle) {
        const next = style!.replace(new RegExp(`((?:^|;)\\s*${p}\\s*:\\s*)([^;]+)`, "i"), (_m, lead) => `${lead}${hex}`);
        if (next !== style) { setAttr(el, "style", next); changed = true; }
      } else if (normColor(attr(el, p) ?? "") !== normColor(hex)) { setAttr(el, p, hex); changed = true; }
    }
  }
  return changed;
}

export type SvgBox = { x: number; y: number; w: number; h: number };

export type SvgOp =
  | { op: "set"; select: string; attrs: Record<string, string | number | null> }
  | { op: "recolor"; from: string; to: string; select?: string }
  | { op: "transform"; select: string; rotate?: number; scale?: number | [number, number]; move?: [number, number]; origin?: [number, number] }
  | { op: "replace"; select: string; svg: string }
  | { op: "insert"; svg: string; in?: string; at?: "front" | "back" | number; before?: string }
  | { op: "remove"; select: string }
  | { op: "order"; select: string; to: "front" | "back" | "forward" | "backward" }
  | { op: "rename"; select: string; to: string };

export const SVG_OPS = ["set", "recolor", "transform", "replace", "insert", "remove", "order", "rename"] as const;

const BAD_ATTR = /^on|^(?:xlink:)?href$/i;

/** Elements written as markup, for insert and replace: one or several, without the <svg> around them (it is taken off if there). */
export function parseFragment(markup: string): XEl[] {
  const inner = String(markup ?? "").trim().replace(/^<svg\b[^>]*>|<\/svg>\s*$/gi, "");
  if (!inner) throw new SvgEditProblem("Give the markup to put in, like <circle cx=\"12\" cy=\"12\" r=\"3\" fill=\"role:accent\"/>.");
  const tree = parseSvgTree(`<svg>${inner}</svg>`);
  const els = tree.kids.filter((k): k is XEl => k.type === "el");
  if (!els.length) throw new SvgEditProblem("That markup has no elements in it.");
  return els;
}

const fmt = (v: number) => String(Math.round(v * 1000) / 1000);

/**
 * Make every op, in order, on a copy; the copy is returned only if all of them worked.
 * boxOf answers an element's box in the drawing's units, for turning or sizing about its middle.
 */
export function applySvgOps(root: XEl, ops: SvgOp[], boxOf: (el: XEl, root: XEl) => SvgBox | null): { root: XEl; said: string[] } {
  if (!Array.isArray(ops) || !ops.length) throw new SvgEditProblem("Give ops: a list of changes, like [{ op: \"recolor\", from: \"#ff0000\", to: \"role:accent\" }].");
  if (ops.length > 100) throw new SvgEditProblem("At most 100 changes in one go.");
  const tree: XEl = structuredClone(root);
  const said: string[] = [];
  ops.forEach((o, n) => {
    const where = `Change ${n + 1} (${(o as { op?: string }).op ?? "no op"})`;
    try {
      switch (o.op) {
        case "set": {
          const els = select(tree, o.select);
          const entries = Object.entries(o.attrs ?? {});
          if (!entries.length) throw new SvgEditProblem("Give attrs, like { fill: \"role:accent\" } (null takes one off).");
          for (const el of els) for (const [k, v] of entries) {
            if (BAD_ATTR.test(k)) throw new SvgEditProblem(`${k} is not set by a change: no scripts or links in a drawing.`);
            if (!/^[A-Za-z_:][\w:.-]*$/.test(k)) throw new SvgEditProblem(`"${k}" is not an attribute name.`);
            if (k === "id" && v != null) throw new SvgEditProblem("To change an id, use rename.");
            setAttr(el, k, v === null ? null : String(v));
          }
          said.push(`Set ${entries.map(([k]) => k).join(", ")} on ${els.map((e) => attr(e, "id") ?? e.tag).join(", ")}.`);
          break;
        }
        case "recolor": {
          if (!o.from || !o.to) throw new SvgEditProblem("Give from (a colour in it) and to (a colour, or a role like role:primary).");
          const from = normColor(o.from);
          const scope = o.select ? select(tree, o.select).flatMap((e) => [e, ...[...walk(e)].map((w) => w.el)]) : [...walk(tree)].map((w) => w.el);
          let count = 0;
          for (const el of scope) {
            for (const p of PAINT) {
              const v = attr(el, p);
              if (v !== undefined && normColor(v) === from) { setAttr(el, p, o.to); if (!roleOf(o.to)) setAttr(el, ROLE_ATTR(p), null); count++; }
            }
            const style = attr(el, "style");
            if (style) {
              const next = style.replace(/((?:^|;)\s*(fill|stroke|stop-color|color)\s*:\s*)([^;]+)/gi, (m, lead, _p, v) => (normColor(v) === from ? (count++, `${lead}${o.to}`) : m));
              if (next !== style) setAttr(el, "style", next);
            }
          }
          if (!count) throw new SvgEditProblem(`Nothing is ${o.from}${o.select ? ` in ${o.select}` : ""}. Its colours are listed in get_svg.`);
          said.push(`${count} ${count === 1 ? "paint" : "paints"} from ${o.from} to ${o.to}.`);
          break;
        }
        case "transform": {
          const els = select(tree, o.select);
          if (o.rotate == null && o.scale == null && !o.move) throw new SvgEditProblem("Give rotate (degrees), scale, or move [dx, dy].");
          for (const el of els) {
            let origin = o.origin;
            if (!origin && (o.rotate != null || o.scale != null)) {
              const b = boxOf(el, tree);
              if (!b) throw new SvgEditProblem(`${attr(el, "id")} has no size to turn about: give origin [x, y].`);
              origin = [b.x + b.w / 2, b.y + b.h / 2];
            }
            const t: string[] = [];
            if (o.move) t.push(`translate(${fmt(o.move[0])} ${fmt(o.move[1])})`);
            if (o.rotate != null) t.push(`rotate(${fmt(o.rotate)} ${fmt(origin![0])} ${fmt(origin![1])})`);
            if (o.scale != null) {
              const [sx, sy] = Array.isArray(o.scale) ? o.scale : [o.scale, o.scale];
              if (!(sx > 0 && sy > 0)) throw new SvgEditProblem("scale is above 0: 1.2 is a fifth bigger. To mirror, use scale [-1, 1].".replace("above 0", "not 0"));
              t.push(`translate(${fmt(origin![0])} ${fmt(origin![1])}) scale(${fmt(sx)} ${fmt(sy)}) translate(${fmt(-origin![0])} ${fmt(-origin![1])})`);
            }
            const was = attr(el, "transform");
            setAttr(el, "transform", [t.join(" "), was].filter(Boolean).join(" "));
          }
          const what = [o.move ? `moved ${o.move[0]}, ${o.move[1]}` : "", o.rotate != null ? `turned ${o.rotate} degrees` : "", o.scale != null ? `sized ${Array.isArray(o.scale) ? o.scale.join(" by ") : o.scale} times` : ""].filter(Boolean).join(", ");
          said.push(`${els.map((e) => attr(e, "id")).join(", ")}: ${what}.`);
          break;
        }
        case "replace": {
          const els = select(tree, o.select);
          for (const el of els) {
            const parent = parentOf(tree, el)!;
            const next = parseFragment(o.svg);
            if (next.length === 1 && !attr(next[0], "id")) setAttr(next[0], "id", attr(el, "id")!);
            parent.kids.splice(parent.kids.indexOf(el), 1, ...next);
          }
          said.push(`Replaced ${els.map((e) => attr(e, "id")).join(", ")}.`);
          break;
        }
        case "insert": {
          const into = o.in ? select(tree, o.in) : [tree];
          if (into.length !== 1) throw new SvgEditProblem(`in names ${into.length} elements: name one group.`);
          const parent = into[0];
          const next = parseFragment(o.svg);
          let at = parent.kids.length;
          if (o.before) {
            const b = select(tree, o.before)[0];
            const bp = parentOf(tree, b);
            if (bp !== parent) throw new SvgEditProblem(`${o.before} is not inside ${o.in ?? "the drawing"} itself.`);
            at = parent.kids.indexOf(b);
          } else if (o.at === "back") {
            const firstDrawn = parent.kids.findIndex((k) => k.type === "el" && !SKIP.has(k.tag));
            at = firstDrawn < 0 ? parent.kids.length : firstDrawn;
          } else if (typeof o.at === "number") at = Math.max(0, Math.min(parent.kids.length, Math.round(o.at)));
          parent.kids.splice(at, 0, ...next);
          said.push(`Put in ${next.length} ${next.length === 1 ? "element" : "elements"}${o.in ? ` in ${o.in}` : ""}.`);
          break;
        }
        case "remove": {
          const els = select(tree, o.select);
          for (const el of els) { const p = parentOf(tree, el); if (p) p.kids.splice(p.kids.indexOf(el), 1); }
          said.push(`Took out ${els.map((e) => attr(e, "id")).join(", ")}.`);
          break;
        }
        case "order": {
          const els = select(tree, o.select);
          for (const el of els) {
            const p = parentOf(tree, el)!;
            const i = p.kids.indexOf(el);
            p.kids.splice(i, 1);
            const elIdx = p.kids.map((k, j) => (k.type === "el" && !SKIP.has(k.tag) ? j : -1)).filter((j) => j >= 0);
            let to: number;
            if (o.to === "front") to = p.kids.length;
            else if (o.to === "back") to = elIdx[0] ?? 0;
            else if (o.to === "forward") { const after = elIdx.find((j) => j >= i); to = after === undefined ? p.kids.length : after + 1; }
            else if (o.to === "backward") { const before = elIdx.filter((j) => j < i).pop(); to = before === undefined ? i : before; }
            else throw new SvgEditProblem("to is front, back, forward or backward.");
            p.kids.splice(to, 0, el);
          }
          said.push(`Moved ${els.map((e) => attr(e, "id")).join(", ")} to the ${o.to}.`);
          break;
        }
        case "rename": {
          const els = select(tree, o.select);
          if (els.length !== 1) throw new SvgEditProblem("rename names one element.");
          const to = idWord(o.to ?? "");
          if (!to) throw new SvgEditProblem("Give to: the new id, like \"eye_left\".");
          if ([...walk(tree)].some((w) => attr(w.el, "id") === to && w.el !== els[0])) throw new SvgEditProblem(`${to} is already the id of another element.`);
          const from = attr(els[0], "id");
          setAttr(els[0], "id", to);
          // What pointed at it points at it still.
          if (from) for (const { el } of walk(tree)) for (const a of el.attrs) {
            if ((a[0] === "href" || a[0] === "xlink:href") && a[1] === `#${from}`) a[1] = `#${to}`;
            else if (a[1].includes(`url(#${from})`)) a[1] = a[1].split(`url(#${from})`).join(`url(#${to})`);
          }
          said.push(`${from ?? els[0].tag} is ${to} now.`);
          break;
        }
        default: throw new SvgEditProblem(`There is no op "${(o as { op?: string }).op}". The ops are ${SVG_OPS.join(", ")}.`);
      }
    } catch (e) {
      if (e instanceof SvgEditProblem) throw new SvgEditProblem(`${where}: ${e.message} Nothing was changed.`);
      throw e;
    }
  });
  return { root: tree, said };
}

/** Definitions nothing uses: a gradient or a clip no element points at. */
export function unusedDefs(root: XEl): string[] {
  const refs = new Set<string>();
  for (const { el } of walk(root)) for (const [k, v] of el.attrs) {
    for (const m of v.matchAll(/url\(\s*['"]?#([^)'"\s]+)/g)) refs.add(m[1]);
    if ((k === "href" || k === "xlink:href") && v.startsWith("#")) refs.add(v.slice(1));
  }
  // Inside <style> too.
  for (const { el } of walk(root)) if (el.tag === "style") for (const k of el.kids) if (k.type !== "el") for (const m of k.text.matchAll(/url\(\s*['"]?#([^)'"\s]+)/g)) refs.add(m[1]);
  const out: string[] = [];
  for (const { el } of walk(root)) if (el.tag === "defs") for (const k of el.kids) if (k.type === "el") { const id = attr(k, "id"); if (!id || !refs.has(id)) out.push(id ?? k.tag); }
  return out;
}
