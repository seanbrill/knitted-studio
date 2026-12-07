// A page made of layers: stacks and grids with auto layout, holding text, pictures, buttons,
// fields, icons, dividers and the project's own things. knitted writes its HTML and CSS from the
// tree, in the brand's own scales, with the phone and tablet rules worked out for it, so a model
// changes a page by path in small calls and never sends code. Pure: the studio, the engine and
// the model tools all use it.

import { COLOR_ROLES, type ColorRole, type Swatch } from "./types.ts";
import { colorFor } from "./tokens.ts";
import { ratio as contrastOf, readableOn } from "./contrast.ts";
import { LAYER_ICONS } from "./layer-icons.ts";

// ── the brand's scales ────────────────────────────────────────────────────────
/** The spacing scale, by step: 0, 4, 8, 12, 16, 24, 32, 48, 64, 96 and 128 pixels. */
export const SPACE_PX = [0, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128] as const;
export type SpaceStep = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
/** On a phone, padding (and gaps) of this step and up step down two. */
export const PHONE_STEP_FROM = 8;

export type TextStyle = "display" | "h1" | "h2" | "h3" | "h4" | "lead" | "body" | "small" | "label" | "eyebrow" | "quote";
export interface TextLook {
  /** Pixels on a computer, and on a phone. */
  px: number; phone: number; leading: number; weight: number; font: "display" | "body" | "mono";
  tag: "h1" | "h2" | "h3" | "h4" | "p" | "blockquote";
  track?: string; upper?: boolean; italic?: boolean;
  /** As a model or a person reads it. */
  what: string;
}
/** The type scale: one table, for the tokens, the compiler, the checks and the words. */
export const TEXT_STYLES: Record<TextStyle, TextLook> = {
  display: { px: 72, phone: 44, leading: 1.05, weight: 700, font: "display", tag: "h1", track: "-0.02em", what: "the biggest, for a hero's headline" },
  h1: { px: 56, phone: 36, leading: 1.1, weight: 700, font: "display", tag: "h1", track: "-0.02em", what: "a page's headline" },
  h2: { px: 44, phone: 30, leading: 1.15, weight: 700, font: "display", tag: "h2", track: "-0.01em", what: "a section's heading" },
  h3: { px: 32, phone: 24, leading: 1.2, weight: 600, font: "display", tag: "h3", what: "a heading inside a section" },
  h4: { px: 24, phone: 20, leading: 1.3, weight: 600, font: "display", tag: "h4", what: "a card's title" },
  lead: { px: 20, phone: 18, leading: 1.5, weight: 400, font: "body", tag: "p", what: "the sentence under a headline" },
  body: { px: 16, phone: 16, leading: 1.6, weight: 400, font: "body", tag: "p", what: "running text" },
  small: { px: 14, phone: 14, leading: 1.5, weight: 400, font: "body", tag: "p", what: "small print, captions" },
  label: { px: 14, phone: 14, leading: 1.2, weight: 600, font: "body", tag: "p", what: "a short label" },
  eyebrow: { px: 13, phone: 12, leading: 1, weight: 600, font: "mono", tag: "p", track: "0.14em", upper: true, what: "a few words over a heading" },
  quote: { px: 28, phone: 22, leading: 1.35, weight: 500, font: "display", tag: "blockquote", italic: true, what: "a quote" },
};
export const TEXT_STYLE_NAMES = Object.keys(TEXT_STYLES) as TextStyle[];

/** A colour role, none, or a tint of a role over the background: "primary/12" is 12% of it. */
export type LayerFill = ColorRole | "none" | `${ColorRole}/${number}`;
export type LayerRadius = "none" | "sm" | "md" | "lg" | "full";
export type LayerShadow = "none" | "sm" | "md" | "lg";
export const SHADOWS: Record<Exclude<LayerShadow, "none">, string> = {
  sm: "0 1px 2px rgb(0 0 0 / .08), 0 1px 1px rgb(0 0 0 / .04)",
  md: "0 4px 12px -2px rgb(0 0 0 / .12), 0 2px 4px rgb(0 0 0 / .06)",
  lg: "0 18px 40px -12px rgb(0 0 0 / .22), 0 6px 12px -6px rgb(0 0 0 / .1)",
};

/** The brand's scales as CSS variables, to sit beside the colours and fonts: spacing, type and shadows. */
export function scalesCss(): string {
  const space = SPACE_PX.map((px, i) => `--space-${i}:${px}px;`).join("");
  const text = TEXT_STYLE_NAMES.map((s) => `--text-${s}:${TEXT_STYLES[s].px}px;--leading-${s}:${TEXT_STYLES[s].leading};`).join("");
  const phone = TEXT_STYLE_NAMES.filter((s) => TEXT_STYLES[s].phone !== TEXT_STYLES[s].px).map((s) => `--text-${s}:${TEXT_STYLES[s].phone}px;`).join("");
  const shadow = Object.entries(SHADOWS).map(([k, v]) => `--shadow-${k}:${v};`).join("");
  return `:root{${space}${text}${shadow}--page:1200px;--page-side:24px}@media (max-width:600px){:root{${phone}--page-side:20px}}`;
}
export const SCALE_TOKEN_NAMES = [
  ...SPACE_PX.map((_, i) => `--space-${i}`), ...TEXT_STYLE_NAMES.flatMap((s) => [`--text-${s}`, `--leading-${s}`]),
  "--shadow-sm", "--shadow-md", "--shadow-lg", "--page", "--page-side",
];

// ── the tree ──────────────────────────────────────────────────────────────────
export type LayerAlign = "start" | "center" | "end" | "stretch";
export type LayerWidth = "fill" | "hug" | "page" | number;
export type LayerRatio = "1:1" | "4:3" | "3:2" | "16:9" | "3:4" | "9:16" | "auto";
export type LayerDevice = "tablet" | "mobile";
export const LAYER_TYPES = ["stack", "grid", "text", "image", "button", "field", "icon", "divider", "spacer", "piece"] as const;
export type LayerType = (typeof LAYER_TYPES)[number];

interface Base {
  id: string; name: string; hidden?: boolean;
  /** Changes that hold on a tablet (and a phone), or on a phone only. */
  at?: { tablet?: Record<string, unknown>; mobile?: Record<string, unknown> };
}
export interface StackLayer extends Base {
  type: "stack"; dir: "row" | "column"; gap?: SpaceStep; pad?: SpaceStep | [SpaceStep, SpaceStep] | [SpaceStep, SpaceStep, SpaceStep, SpaceStep];
  align?: LayerAlign; justify?: "start" | "center" | "end" | "between"; wrap?: boolean;
  width?: LayerWidth; minHeight?: number; fill?: LayerFill; image?: string;
  radius?: LayerRadius; border?: ColorRole; shadow?: LayerShadow;
  tag?: "div" | "header" | "nav" | "main" | "section" | "footer" | "aside" | "form"; link?: string;
  /** Where a row turns into a column: on a phone unless this says. */
  collapse?: "mobile" | "tablet" | "never";
  children: Layer[];
}
export interface GridLayer extends Base { type: "grid"; cols: number; min?: number; gap?: SpaceStep; width?: LayerWidth; children: Layer[] }
export interface TextLayer extends Base { type: "text"; text: string; style: TextStyle; color?: ColorRole; align?: "start" | "center" | "end"; measure?: "narrow" | "normal" | "wide" | "none" }
export interface ImageLayer extends Base { type: "image"; src: string; alt: string; fit?: "cover" | "contain"; ratio?: LayerRatio; radius?: LayerRadius; width?: LayerWidth }
export interface ButtonLayer extends Base { type: "button"; text: string; href?: string; variant?: "primary" | "secondary" | "ghost" | "link"; size?: "sm" | "md" | "lg"; icon?: string; width?: "hug" | "fill" }
export interface FieldLayer extends Base { type: "field"; kind: "text" | "email" | "search" | "textarea" | "select" | "checkbox"; label: string; placeholder?: string; options?: string[]; width?: "hug" | "fill" }
export interface IconLayer extends Base { type: "icon"; icon: string; size?: "sm" | "md" | "lg"; color?: ColorRole }
export interface DividerLayer extends Base { type: "divider" }
export interface SpacerLayer extends Base { type: "spacer"; size: SpaceStep }
export interface PieceLayer extends Base { type: "piece"; kind: "pattern" | "part" | "yarn"; ref: string; size?: string; width?: LayerWidth }
export type Layer = StackLayer | GridLayer | TextLayer | ImageLayer | ButtonLayer | FieldLayer | IconLayer | DividerLayer | SpacerLayer | PieceLayer;
export type LayerParent = StackLayer | GridLayer;
export const hasChildren = (l: Layer): l is LayerParent => l.type === "stack" || l.type === "grid";

/** A mistake in a layer or an edit, in words a model can act on. */
export class LayerProblem extends Error {
  kind = "invalid" as const;
}
const fail = (m: string): never => { throw new LayerProblem(m); };

// ── what each layer has, and what it may be: one table for the tool, the checks and the pane ──
type Prop =
  | { kind: "enum"; choices: readonly (string | number)[]; what: string }
  | { kind: "space"; what: string }
  | { kind: "pad"; what: string }
  | { kind: "width"; what: string; page?: boolean }
  | { kind: "int"; min: number; max: number; what: string }
  | { kind: "text"; max: number; what: string; empty?: boolean }
  | { kind: "fill"; what: string }
  | { kind: "role"; what: string }
  | { kind: "bool"; what: string }
  | { kind: "list"; what: string }
  | { kind: "src"; what: string };
const ROLE: Prop = { kind: "role", what: `a colour role: ${COLOR_ROLES.join(", ")}` };
const RADIUS: Prop = { kind: "enum", choices: ["none", "sm", "md", "lg", "full"], what: "the corners: none, sm, md (the brand's), lg or full" };
export const LAYER_PROPS: Record<LayerType, Record<string, Prop>> = {
  stack: {
    dir: { kind: "enum", choices: ["row", "column"], what: "row (side by side) or column (one under another)" },
    gap: { kind: "space", what: "the space between its layers, a step of the scale" },
    pad: { kind: "pad", what: "the space inside it: a step, [top and bottom, sides], or [top, right, bottom, left]" },
    align: { kind: "enum", choices: ["start", "center", "end", "stretch"], what: "where its layers sit across it" },
    justify: { kind: "enum", choices: ["start", "center", "end", "between"], what: "where its layers sit along it" },
    wrap: { kind: "bool", what: "true: a row that runs out of room goes on to a new line" },
    width: { kind: "width", page: true, what: "fill, hug, page (a centred 1200 column, its fill across the page), or pixels" },
    minHeight: { kind: "int", min: 0, max: 4000, what: "the least it is tall, in pixels" },
    fill: { kind: "fill", what: "its background: a colour role, none, or a tint like primary/12" },
    image: { kind: "src", what: "a picture behind it: yarn:<id> or yarn:logo" },
    radius: RADIUS,
    border: ROLE,
    shadow: { kind: "enum", choices: ["none", "sm", "md", "lg"], what: "its shadow" },
    tag: { kind: "enum", choices: ["div", "header", "nav", "main", "section", "footer", "aside", "form"], what: "what it is on the page, for its HTML" },
    link: { kind: "text", max: 500, what: "where it goes when pressed, making the whole of it a link", empty: true },
    collapse: { kind: "enum", choices: ["mobile", "tablet", "never"], what: "where a row turns into a column" },
    hidden: { kind: "bool", what: "true: not shown" },
  },
  grid: {
    cols: { kind: "int", min: 1, max: 12, what: "how many columns" },
    min: { kind: "int", min: 80, max: 800, what: "the narrowest a column may be, in pixels: as many columns fit as room allows" },
    gap: { kind: "space", what: "the space between its cells" },
    width: { kind: "width", page: true, what: "fill, hug, page, or pixels" },
    hidden: { kind: "bool", what: "true: not shown" },
  },
  text: {
    text: { kind: "text", max: 4000, what: "its words: **bold**, _italic_ and [a link](/path) and nothing else", empty: true },
    style: { kind: "enum", choices: TEXT_STYLE_NAMES, what: `the brand's type style: ${TEXT_STYLE_NAMES.join(", ")}` },
    color: ROLE,
    align: { kind: "enum", choices: ["start", "center", "end"], what: "its alignment" },
    measure: { kind: "enum", choices: ["narrow", "normal", "wide", "none"], what: "how long its lines may get" },
    hidden: { kind: "bool", what: "true: not shown" },
  },
  image: {
    src: { kind: "src", what: "yarn:<id> or yarn:logo" },
    alt: { kind: "text", max: 300, what: "what it shows, for someone who cannot see it", empty: true },
    fit: { kind: "enum", choices: ["cover", "contain"], what: "cover fills its box; contain shows all of it" },
    ratio: { kind: "enum", choices: ["1:1", "4:3", "3:2", "16:9", "3:4", "9:16", "auto"], what: "its shape" },
    radius: RADIUS,
    width: { kind: "width", what: "fill, hug or pixels" },
    hidden: { kind: "bool", what: "true: not shown" },
  },
  button: {
    text: { kind: "text", max: 80, what: "its words", empty: true },
    href: { kind: "text", max: 500, what: "where it goes", empty: true },
    variant: { kind: "enum", choices: ["primary", "secondary", "ghost", "link"], what: "primary (one per view), secondary, ghost or link" },
    size: { kind: "enum", choices: ["sm", "md", "lg"], what: "sm, md or lg" },
    icon: { kind: "enum", choices: Object.keys(LAYER_ICONS), what: "an icon after its words" },
    width: { kind: "enum", choices: ["hug", "fill"], what: "hug its words, or fill the width" },
    hidden: { kind: "bool", what: "true: not shown" },
  },
  field: {
    kind: { kind: "enum", choices: ["text", "email", "search", "textarea", "select", "checkbox"], what: "what is typed or picked" },
    label: { kind: "text", max: 120, what: "its label" },
    placeholder: { kind: "text", max: 120, what: "the grey words in it", empty: true },
    options: { kind: "list", what: "a select's choices" },
    width: { kind: "enum", choices: ["hug", "fill"], what: "hug or fill" },
    hidden: { kind: "bool", what: "true: not shown" },
  },
  icon: {
    icon: { kind: "enum", choices: Object.keys(LAYER_ICONS), what: "which icon" },
    size: { kind: "enum", choices: ["sm", "md", "lg"], what: "16, 24 or 32 pixels" },
    color: ROLE,
    hidden: { kind: "bool", what: "true: not shown" },
  },
  divider: { hidden: { kind: "bool", what: "true: not shown" } },
  spacer: { size: { kind: "space", what: "how much space" }, hidden: { kind: "bool", what: "true: not shown" } },
  piece: {
    kind: { kind: "enum", choices: ["pattern", "part", "yarn"], what: "a pattern, a part or a Yarn file" },
    ref: { kind: "text", max: 40, what: "its id" },
    size: { kind: "text", max: 40, what: "a pattern at another of its sizes", empty: true },
    width: { kind: "width", what: "fill, hug or pixels" },
    hidden: { kind: "bool", what: "true: not shown" },
  },
};
/** What may change on a tablet or a phone only. */
const DEVICE_PROPS = new Set(["dir", "gap", "pad", "align", "justify", "wrap", "width", "minHeight", "cols", "min", "style", "align", "measure", "ratio", "size", "hidden", "fill", "text"]);

const isSpace = (v: unknown): v is SpaceStep => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10;
const FILL = new RegExp(`^(none|(${COLOR_ROLES.join("|")})(/([1-9]|[1-9][0-9]))?)$`);

/** A value checked against what the property may be: its own value, or a LayerProblem saying what it may be. */
function checkProp(type: LayerType, key: string, v: unknown, at: string): unknown {
  const p = LAYER_PROPS[type][key];
  if (!p) fail(`${at}: a ${type} has no "${key}". It has ${Object.keys(LAYER_PROPS[type]).join(", ")}.`);
  const bad = (): never => fail(`${at}: "${key}" is ${JSON.stringify(v)}, and it is ${p!.what}.`);
  switch (p!.kind) {
    case "enum": return p!.choices.includes(v as string) ? v : bad();
    case "space": return isSpace(v) ? v : bad();
    case "pad": return isSpace(v) || (Array.isArray(v) && (v.length === 2 || v.length === 4) && v.every(isSpace)) ? v : bad();
    case "width": return v === "fill" || v === "hug" || (p!.page && v === "page") || (Number.isInteger(v) && (v as number) >= 16 && (v as number) <= 4000) ? v : bad();
    case "int": return Number.isInteger(v) && (v as number) >= p!.min && (v as number) <= p!.max ? v : bad();
    case "text": return typeof v === "string" && v.length <= p!.max && (p!.empty || v.trim()) ? v : bad();
    case "fill": return typeof v === "string" && FILL.test(v) ? v : bad();
    case "role": return COLOR_ROLES.includes(v as ColorRole) ? v : bad();
    case "bool": return typeof v === "boolean" ? v : bad();
    case "list": return Array.isArray(v) && v.length <= 40 && v.every((x) => typeof x === "string" && x.length <= 120) ? v : bad();
    case "src": return typeof v === "string" && /^yarn:(logo|yn_[0-9A-Z]{20})$/.test(v) ? v : bad();
  }
}

// ── names, ids and short forms ────────────────────────────────────────────────
const NAME_OF_STYLE: Record<TextStyle, string> = { display: "Headline", h1: "Headline", h2: "Heading", h3: "Heading", h4: "Title", lead: "Lead", body: "Text", small: "Small print", label: "Label", eyebrow: "Eyebrow", quote: "Quote" };
const TAG_NAME: Record<string, string> = { header: "Header", nav: "Nav", main: "Main", section: "Section", footer: "Footer", aside: "Aside", form: "Form" };
/** Words as they read: a link's words without its address, and no ** marks. */
const cut = (s: string, n = 28) => { const t = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*/g, "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}...` : t; };
/** A name from what a layer holds, when none is given. */
function nameFor(l: Layer): string {
  switch (l.type) {
    case "stack": return l.tag && TAG_NAME[l.tag] ? TAG_NAME[l.tag] : l.dir === "row" ? "Row" : "Stack";
    case "grid": return "Grid";
    case "text": return NAME_OF_STYLE[l.style];
    case "image": return l.src === "yarn:logo" ? "Logo" : "Picture";
    case "button": return cut(l.text, 24) || "Button";
    case "field": return cut(l.label, 24) || "Field";
    case "icon": return `Icon ${l.icon}`;
    case "divider": return "Divider";
    case "spacer": return "Space";
    case "piece": return l.kind === "yarn" ? "Yarn" : l.kind === "part" ? "Part" : "Pattern";
  }
}
/** Not one already taken: "Text", then "Text 2". Names hold no slash: paths are made of them. */
function freeName(want: string, taken: Set<string>): string {
  const base = want.replace(/\//g, "-").trim().slice(0, 60) || "Layer";
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

/** Ids within one frame: short, in base 36. */
export function nextIdFrom(root: Layer | undefined): () => string {
  let n = 0;
  if (root) walkLayers(root, (l) => { const v = parseInt(l.id, 36); if (Number.isFinite(v) && v > n) n = v; });
  return () => (++n).toString(36);
}

/**
 * A layer as given, short or whole, made whole: its type read from its key when short
 * ({"text": "Hi", "style": "h1"}), every property checked, and ids and names given where they are not.
 */
export function makeLayer(input: unknown, o: { id: () => string; at?: string; taken?: Set<string> }): Layer {
  const at = o.at ?? "the layer";
  if (!input || typeof input !== "object" || Array.isArray(input)) fail(`${at}: a layer is an object, like {"text": "Hello", "style": "h1"} or {"stack": "column", "children": [...]}.`);
  const raw = { ...(input as Record<string, unknown>) };
  let type = raw.type as LayerType | undefined;
  if (!type) {
    const short = LAYER_TYPES.find((t) => t in raw);
    if (!short) fail(`${at}: say what it is with "type", or a short form: {"text": ...}, {"image": "yarn:..."}, {"button": ...}, {"stack": "row"}, {"grid": 3}, {"field": "email"}, {"icon": "arrow-right"}, {"divider": true}, {"spacer": 4} or {"piece": "pattern", "ref": "pt_..."}.`);
    type = short!;
    const v = raw[type];
    delete raw[type];
    if (type === "text") raw.text = v;
    else if (type === "image") raw.src = v;
    else if (type === "button") raw.text = v;
    else if (type === "stack") raw.dir = v === true ? "column" : v;
    else if (type === "grid") raw.cols = v;
    else if (type === "field") raw.kind = v;
    else if (type === "icon") raw.icon = v;
    else if (type === "spacer") raw.size = v;
    else if (type === "piece") raw.kind = v;
  } else delete raw.type;
  if (!LAYER_TYPES.includes(type)) fail(`${at}: there is no layer of type "${type}". The types are ${LAYER_TYPES.join(", ")}.`);
  const { id: _id, name, children, at: devices, ...props } = raw as Record<string, unknown> & { name?: unknown; children?: unknown; at?: unknown };
  void _id;
  const out: Record<string, unknown> = { id: o.id(), type };
  // What each type must have, filled with a sensible value when it is not given.
  if (type === "text") { out.style = "body"; if (props.text == null) fail(`${at}: a text layer needs its words: {"text": "..."}.`); }
  if (type === "stack") out.dir = "column";
  if (type === "image") { out.alt = ""; if (props.src == null) fail(`${at}: a picture needs "src": yarn:<id> or yarn:logo.`); }
  if (type === "button" && props.text == null) fail(`${at}: a button needs its words: {"button": "Shop now"}.`);
  if (type === "field") { out.kind = "text"; if (props.label == null) fail(`${at}: a field needs a "label".`); }
  if (type === "grid" && props.cols == null && props.min == null) out.cols = 3;
  if (type === "grid" && props.cols == null && props.min != null) out.cols = 4;
  if (type === "icon" && props.icon == null) fail(`${at}: an icon layer needs "icon": one of ${Object.keys(LAYER_ICONS).slice(0, 12).join(", ")} and more.`);
  if (type === "spacer") out.size = 4;
  if (type === "piece" && (props.kind == null || props.ref == null)) fail(`${at}: a piece needs "kind" (pattern, part or yarn) and "ref", its id.`);
  for (const [k, v] of Object.entries(props)) if (v !== undefined && v !== null) out[k] = checkProp(type, k, v, at);
  if (devices != null) out.at = checkDevices(type, devices, at);
  if (hasChildren(out as unknown as Layer)) {
    if (children != null && !Array.isArray(children)) fail(`${at}: "children" is a list of layers.`);
    const taken = new Set<string>();
    out.children = ((children as unknown[]) ?? []).map((c, i) => {
      const kid = makeLayer(c, { id: o.id, at: `${at}, layer ${i + 1}`, taken });
      return kid;
    });
  } else if (children != null) fail(`${at}: a ${type} cannot hold layers; put them in a stack.`);
  const l = out as unknown as Layer;
  const taken = o.taken ?? new Set<string>();
  l.name = freeName(typeof name === "string" && name.trim() ? name : nameFor(l), taken);
  taken.add(l.name.toLowerCase());
  return l;
}
function checkDevices(type: LayerType, v: unknown, at: string): Base["at"] {
  if (!v || typeof v !== "object") fail(`${at}: "at" is {"tablet": {...}, "mobile": {...}}.`);
  const out: Base["at"] = {};
  for (const [d, change] of Object.entries(v as Record<string, unknown>)) {
    if (d !== "tablet" && d !== "mobile") fail(`${at}: "at" holds tablet and mobile, not ${d}.`);
    if (!change || typeof change !== "object") fail(`${at}: "at.${d}" is an object of changes.`);
    const c: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(change as Record<string, unknown>)) {
      if (!DEVICE_PROPS.has(k)) fail(`${at}: "${k}" cannot change on a ${d === "mobile" ? "phone" : "tablet"} alone.`);
      c[k] = checkProp(type, k, x, `${at} on a ${d === "mobile" ? "phone" : "tablet"}`);
    }
    out[d as LayerDevice] = c;
  }
  return out;
}

// ── walking and paths ─────────────────────────────────────────────────────────
export function walkLayers(l: Layer, f: (l: Layer, parent: LayerParent | null, path: string) => void, parent: LayerParent | null = null, path = ""): void {
  f(l, parent, path);
  if (hasChildren(l)) for (const c of l.children) walkLayers(c, f, l, path ? `${path}/${c.name}` : c.name);
}
/** Each layer's path, by id: names from the frame's root, joined by "/". The root's is "". */
export function pathsOf(root: Layer): Map<string, string> {
  const out = new Map<string, string>();
  walkLayers(root, (l, _p, path) => out.set(l.id, path));
  return out;
}
export interface FoundLayer { layer: Layer; parent: LayerParent | null; index: number; path: string }
/** A layer by its path ("Hero/Headline"), or by "#id". A path that matches nothing says what is at that level. */
export function findLayer(root: Layer, ref: string): FoundLayer {
  const r = ref.trim().replace(/^\/+|\/+$/g, "");
  if (r.startsWith("#")) {
    let hit: FoundLayer | null = null;
    walkLayers(root, (l, parent, path) => { if (!hit && l.id === r.slice(1)) hit = { layer: l, parent, index: parent ? parent.children.indexOf(l) : 0, path }; });
    return hit ?? fail(`No layer #${r.slice(1)} in this page.`);
  }
  if (!r) return { layer: root, parent: null, index: 0, path: "" };
  let here: Layer = root, parent: LayerParent | null = null, index = 0;
  const done: string[] = [];
  for (const part of r.split("/")) {
    if (!hasChildren(here)) fail(`"${done.join("/")}" is a ${here.type}: it holds no layers, so there is no "${part}" in it.`);
    const p = here as LayerParent;
    const i = p.children.findIndex((c) => c.name.toLowerCase() === part.trim().toLowerCase());
    if (i < 0) fail(`No layer "${part}" ${done.length ? `in "${done.join("/")}"` : "at the top of the page"}. There: ${p.children.map((c) => `"${c.name}"`).join(", ") || "nothing yet"}.`);
    parent = p; index = i; here = p.children[i]; done.push(here.name);
  }
  return { layer: here, parent, index, path: done.join("/") };
}
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
function renumber(l: Layer, id: () => string): Layer { const c = clone(l); walkLayers(c, (x) => { x.id = id(); }); return c; }

// ── edits ─────────────────────────────────────────────────────────────────────
export type LayerOp =
  | { op: "add"; in?: string; at?: number; layer: unknown }
  | { op: "set"; path: string; device?: LayerDevice; [prop: string]: unknown }
  | { op: "text"; path: string; text: string; device?: LayerDevice }
  | { op: "move"; path: string; in?: string; at?: number }
  | { op: "remove"; path: string }
  | { op: "wrap"; paths: string[]; in?: Record<string, unknown> }
  | { op: "duplicate"; path: string; name?: string }
  | { op: "rename"; path: string; name: string };
export const LAYER_OPS = ["add", "set", "text", "move", "remove", "wrap", "duplicate", "rename"] as const;

/**
 * Edits to a page's layers, all or none: a copy is changed, and given back with the paths of
 * what changed. `device` on a set writes a change that holds on that device alone.
 */
export function editLayers(root: Layer, ops: LayerOp[], o: { device?: LayerDevice } = {}): { root: Layer; changed: string[]; made: string[] } {
  if (!Array.isArray(ops) || !ops.length) fail("Give at least one op, like {\"op\": \"text\", \"path\": \"Hero/Headline\", \"text\": \"...\"}.");
  if (ops.length > 100) fail("At most 100 ops at once.");
  const page = clone(root);
  const id = nextIdFrom(page);
  const touched = new Set<string>(), made: string[] = [];
  const parentAt = (ref: string | undefined, n: number): LayerParent => {
    const f = findLayer(page, ref ?? "");
    if (!hasChildren(f.layer)) fail(`Op ${n}: "${f.path}" is a ${f.layer.type}, and holds no layers. Add to a stack or a grid.`);
    return f.layer as LayerParent;
  };
  const namesIn = (p: LayerParent, but?: Layer) => new Set(p.children.filter((c) => c !== but).map((c) => c.name.toLowerCase()));
  ops.forEach((raw, i) => {
    try { one(raw, i + 1); } catch (e) {
      if (e instanceof LayerProblem && !/^Op \d/.test(e.message)) throw new LayerProblem(`Op ${i + 1}: ${e.message}`);
      throw e;
    }
  });
  function one(raw: unknown, n: number) {
    if (!raw || typeof raw !== "object" || !LAYER_OPS.includes((raw as { op: string }).op as never)) fail(`Op ${n}: "op" is one of ${LAYER_OPS.join(", ")}.`);
    const op = raw as LayerOp;
    if (op.op === "add") {
      const p = parentAt(op.in, n);
      const l = makeLayer(op.layer, { id, at: `Op ${n}`, taken: namesIn(p) });
      const at = op.at == null ? p.children.length : Math.max(0, Math.min(p.children.length, Math.trunc(op.at)));
      p.children.splice(at, 0, l);
      made.push(l.id); touched.add(l.id);
    } else if (op.op === "set" || op.op === "text") {
      const f = findLayer(page, op.path);
      const device = op.device ?? o.device;
      const { op: _o, path: _p, device: _d, ...props } = op as Record<string, unknown>;
      void _o; void _p; void _d;
      if (op.op === "text" && f.layer.type !== "text" && f.layer.type !== "button") fail(`Op ${n}: "${f.path}" is a ${f.layer.type}; text changes a text layer or a button.`);
      if (!Object.keys(props).length) fail(`Op ${n}: say what to change on "${f.path}", like "gap": 6.`);
      for (const k of ["id", "type", "children", "name", "at"]) if (k in props) fail(`Op ${n}: "${k}" cannot be set${k === "name" ? `: rename "${f.path}" with {"op": "rename", "path": "${f.path}", "name": "..."}` : k === "children" ? ": add, move and remove layers instead" : k === "at" ? `: give "device": "mobile" or "tablet" instead` : ""}.`);
      const where = `Op ${n}, "${f.path || "the page"}"`;
      if (device) {
        if (device !== "mobile" && device !== "tablet") fail(`Op ${n}: "device" is mobile or tablet.`);
        const at = (f.layer.at ??= {});
        const change = (at[device] ??= {});
        for (const [k, v] of Object.entries(props)) {
          if (!DEVICE_PROPS.has(k)) fail(`${where}: "${k}" cannot change on a ${device === "mobile" ? "phone" : "tablet"} alone.`);
          if (v === null) delete change[k]; else change[k] = checkProp(f.layer.type, k, v, where);
        }
        if (!Object.keys(change).length) delete at[device];
        if (!Object.keys(at).length) delete f.layer.at;
      } else {
        const l = f.layer as unknown as Record<string, unknown>;
        for (const [k, v] of Object.entries(props)) {
          if (v === null) {
            const req = ["text", "style", "dir", "src", "alt", "kind", "label", "icon", "size", "cols", "ref"];
            if (req.includes(k) && !(k === "size" && f.layer.type !== "spacer")) fail(`${where}: "${k}" cannot be taken away.`);
            checkProp(f.layer.type, k, l[k] ?? (LAYER_PROPS[f.layer.type][k] ? undefined : v), where);
            delete l[k];
          } else l[k] = checkProp(f.layer.type, k, v, where);
        }
      }
      touched.add(f.layer.id);
    } else if (op.op === "rename") {
      const f = findLayer(page, op.path);
      if (!f.parent) fail(`Op ${n}: the page itself is named by its frame.`);
      if (typeof op.name !== "string" || !op.name.trim()) fail(`Op ${n}: give the new "name".`);
      const want = op.name.trim().replace(/\//g, "-").slice(0, 60);
      if (namesIn(f.parent!, f.layer).has(want.toLowerCase())) fail(`Op ${n}: "${f.parent!.name}" has a "${want}" already. Names are unique where they sit: paths are made of them.`);
      f.layer.name = want;
      touched.add(f.layer.id);
    } else if (op.op === "move") {
      const f = findLayer(page, op.path);
      if (!f.parent) fail(`Op ${n}: the page itself cannot move.`);
      const to = op.in == null ? f.parent! : parentAt(op.in, n);
      let inside = false;
      walkLayers(f.layer, (x) => { if (x === to) inside = true; });
      if (inside) fail(`Op ${n}: "${f.path}" cannot go inside itself.`);
      f.parent!.children.splice(f.index, 1);
      if (to !== f.parent) f.layer.name = freeName(f.layer.name, namesIn(to));
      const at = op.at == null ? to.children.length : Math.max(0, Math.min(to.children.length, Math.trunc(op.at)));
      to.children.splice(at, 0, f.layer);
      touched.add(f.layer.id);
    } else if (op.op === "remove") {
      const f = findLayer(page, op.path);
      if (!f.parent) fail(`Op ${n}: the page itself is removed with its frame.`);
      f.parent!.children.splice(f.index, 1);
      touched.add(f.parent!.id);
    } else if (op.op === "duplicate") {
      const f = findLayer(page, op.path);
      if (!f.parent) fail(`Op ${n}: duplicate the frame to copy the whole page.`);
      const copy = renumber(f.layer, id);
      copy.name = freeName(typeof op.name === "string" && op.name.trim() ? op.name : f.layer.name, namesIn(f.parent!));
      f.parent!.children.splice(f.index + 1, 0, copy);
      made.push(copy.id); touched.add(copy.id);
    } else if (op.op === "wrap") {
      if (!Array.isArray(op.paths) || !op.paths.length) fail(`Op ${n}: "paths" lists the layers to wrap, side by side in one stack or grid.`);
      const found = op.paths.map((p) => findLayer(page, p));
      const parent = found[0].parent;
      if (!parent || found.some((f) => f.parent !== parent)) fail(`Op ${n}: the layers to wrap sit in the same stack or grid.`);
      const order = [...found].sort((a, b) => a.index - b.index);
      const box = makeLayer({ type: "stack", ...(op.in ?? {}), children: [] }, { id, at: `Op ${n}`, taken: namesIn(parent!) });
      if (!hasChildren(box)) fail(`Op ${n}: wrap them in a stack or a grid.`);
      for (const f of [...order].reverse()) parent!.children.splice(f.index, 1);
      (box as LayerParent).children = order.map((f) => f.layer);
      parent!.children.splice(order[0].index, 0, box);
      made.push(box.id); touched.add(box.id);
    }
  }
  const paths = pathsOf(page);
  return { root: page, changed: [...touched].map((x) => paths.get(x)).filter((x): x is string => x !== undefined), made: made.map((x) => paths.get(x)!).filter((x) => x !== undefined) };
}

/** A new page: a column of the layers given, as a page's root. */
export function newPage(layers: unknown[] | undefined, o: { fill?: LayerFill } = {}): Layer {
  const id = nextIdFrom(undefined);
  return makeLayer({ type: "stack", dir: "column", name: "Page", fill: o.fill, children: layers ?? [] }, { id, at: "The page" });
}

// ── the compiler ──────────────────────────────────────────────────────────────
const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const escAttr = escHtml;
/** **bold**, _italic_ and [a link](/path), and nothing else; a new line is a line break. */
export function inlineText(t: string): string {
  return escHtml(t)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, w: string, href: string) => `<a href="${/^(https?:|mailto:|tel:|\/|#)/.test(href) ? href : "#"}">${w}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])_([^_]+)_(?=$|[\s.,;:!?)])/g, "$1<em>$2</em>")
    .replace(/\n/g, "<br>");
}
const px = (s: SpaceStep) => `var(--space-${s})`;
const fillCss = (f: LayerFill): string => {
  if (f === "none") return "transparent";
  const [role, pct] = f.split("/");
  return pct ? `color-mix(in srgb,var(--color-${role}) ${pct}%,var(--color-background))` : `var(--color-${role})`;
};
/** The colour text takes on a fill: the role's own "on" colour on a strong fill. */
const inkOn = (f: LayerFill): string | null => {
  if (f === "none" || f.includes("/")) return null;
  if (f === "background") return "var(--color-text)";
  if (f === "text") return "var(--color-background)";
  return `var(--color-on-${f})`;
};
const RADII: Record<LayerRadius, string> = { none: "0", sm: "var(--radius-sm)", md: "var(--radius)", lg: "var(--radius-lg)", full: "999px" };
const ALIGN: Record<LayerAlign, string> = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" };
const JUSTIFY = { start: "flex-start", center: "center", end: "flex-end", between: "space-between" } as const;
const RATIO: Record<LayerRatio, string> = { "1:1": "1", "4:3": "4/3", "3:2": "3/2", "16:9": "16/9", "3:4": "3/4", "9:16": "9/16", auto: "auto" };
const MEASURE = { narrow: "40ch", normal: "65ch", wide: "80ch", none: "none" } as const;
const BUTTON = { sm: { h: 36, pad: 14, font: 14 }, md: { h: 44, pad: 20, font: 16 }, lg: { h: 52, pad: 28, font: 18 } } as const;
const ICON_PX = { sm: 16, md: 24, lg: 32 } as const;
const padCss = (p: StackLayer["pad"], phone = false): string => {
  const step = (s: SpaceStep) => (phone && s >= PHONE_STEP_FROM ? (s - 2) as SpaceStep : s);
  if (p == null) return "";
  const list = Array.isArray(p) ? p : [p];
  return list.map((s) => px(step(s))).join(" ");
};
const steps = (p: StackLayer["pad"]): boolean => p != null && (Array.isArray(p) ? p : [p]).some((s) => s >= PHONE_STEP_FROM);

/**
 * How a layer sizes itself in its parent: along a row, or across a column. Not said, it follows
 * its parent's "align", as in Figma: a centred column centres it, the default stretches it.
 */
function sizing(width: LayerWidth | "hug" | "fill" | undefined, parent: LayerParent | null, fallback?: "fill" | "hug"): string[] {
  const w = width ?? fallback;
  const row = parent?.type === "stack" && parent.dir === "row";
  if (w === "page") return ["align-self:stretch", "width:auto", "padding-inline:max(var(--page-side),calc((100% - var(--page)) / 2))"];
  if (typeof w === "number") return [`width:${w}px`, "max-width:100%", "flex:0 0 auto"];
  if (!parent) return [];
  if (parent.type === "grid") return w === "hug" ? ["justify-self:start", "width:fit-content"] : ["min-width:0"];
  if (row) return w === "fill" ? ["flex:1 1 0", "min-width:0"] : w === "hug" ? ["flex:0 0 auto"] : ["min-width:0"];
  return w === "fill" ? ["align-self:stretch", "width:auto"] : w === "hug" ? ["width:fit-content", "max-width:100%"] : [];
}
/** The last of each property: a later rule says what it is. */
function dedupe(decls: string[]): string[] {
  const at = new Map<string, string>();
  for (const d of decls) { const k = d.slice(0, d.indexOf(":")); at.delete(k); at.set(k, d); }
  return [...at.values()];
}
/** Small things in a row: a row of only these stays a row on a phone, and wraps instead. */
const small = (l: Layer): boolean => l.type === "button" || l.type === "icon" || (l.type === "field" && l.kind === "checkbox")
  || (l.type === "image" && typeof l.width === "number" && l.width <= 240)
  || (l.type === "text" && ["label", "small", "eyebrow"].includes(l.style));
/** Where a row turns into a column: as it says, or on a phone unless all it holds is small. */
export const collapseOf = (l: StackLayer): "mobile" | "tablet" | "never" => l.collapse ?? (l.children.length && l.children.every(small) ? "never" : "mobile");

/** A layer's own CSS, its tablet changes and its phone changes, as declarations. */
function declsFor(l: Layer, parent: LayerParent | null, v: Record<string, unknown>, device: LayerDevice | null): string[] {
  const d: string[] = [];
  const has = (k: string) => device === null || k in (l.at?.[device] ?? {});
  if (v.hidden === true) return ["display:none"];
  if (device && "hidden" in (l.at?.[device] ?? {}) && v.hidden === false) d.push(l.type === "stack" || l.type === "button" ? "display:flex" : l.type === "grid" ? "display:grid" : "display:block");
  switch (l.type) {
    case "stack": {
      const s = v as unknown as StackLayer;
      if (device === null) d.push("display:flex", "box-sizing:border-box");
      if (has("dir")) d.push(`flex-direction:${s.dir}`);
      if (has("gap") && s.gap != null) d.push(`gap:${px(s.gap)}`);
      if (has("pad") && s.pad != null) d.push(`padding:${padCss(s.pad)}`);
      if (has("align") && s.align) d.push(`align-items:${ALIGN[s.align]}`);
      if (has("justify") && s.justify) d.push(`justify-content:${JUSTIFY[s.justify]}`);
      if (has("wrap") && s.wrap != null) d.push(`flex-wrap:${s.wrap ? "wrap" : "nowrap"}`);
      if (has("width")) d.push(...sizing(s.width, parent));
      if (has("minHeight") && s.minHeight) d.push(`min-height:${s.minHeight}px`);
      if (has("fill") && s.fill) { d.push(`background-color:${fillCss(s.fill)}`); const ink = inkOn(s.fill); if (ink) d.push(`color:${ink}`); }
      if (device === null) {
        if (s.image) d.push(`background-image:url(${s.image})`, "background-size:cover", "background-position:center");
        if (s.radius && s.radius !== "none") d.push(`border-radius:${RADII[s.radius]}`, "overflow:hidden");
        if (s.border) d.push(`border:1px solid var(--color-${s.border})`);
        if (s.shadow && s.shadow !== "none") d.push(`box-shadow:var(--shadow-${s.shadow})`);
        if (s.link) d.push("text-decoration:none", "color:inherit");
      }
      break;
    }
    case "grid": {
      const g = v as unknown as GridLayer;
      if (device === null) d.push("display:grid");
      if (has("cols") || has("min")) d.push(`grid-template-columns:${g.min ? `repeat(auto-fill,minmax(min(${g.min}px,100%),1fr))` : `repeat(${g.cols},minmax(0,1fr))`}`);
      if (has("gap") && g.gap != null) d.push(`gap:${px(g.gap)}`);
      if (has("width")) d.push(...sizing(g.width, parent));
      break;
    }
    case "text": {
      const t = v as unknown as TextLayer;
      const look = TEXT_STYLES[t.style];
      if (has("style")) {
        d.push(`font-family:var(--font-${look.font})`, `font-size:var(--text-${t.style})`, `line-height:var(--leading-${t.style})`, `font-weight:${look.weight}`,
          `letter-spacing:${look.track ?? "normal"}`, `text-transform:${look.upper ? "uppercase" : "none"}`, `font-style:${look.italic ? "italic" : "normal"}`,
          `text-wrap:${look.tag === "p" || look.tag === "blockquote" ? "pretty" : "balance"}`);
      }
      if (device === null) d.push("margin:0");
      if (has("color") && t.color) d.push(`color:var(--color-${t.color})`);
      if (has("align") && t.align) d.push(`text-align:${t.align}`);
      if (has("measure") || (device === null && has("style"))) {
        const m = t.measure ?? (look.tag === "p" && t.style !== "eyebrow" && t.style !== "label" ? "normal" : "none");
        d.push(`max-width:${MEASURE[m]}`);
        if (t.align === "center") d.push("margin-inline:auto");
      }
      if (device === null && parent?.type === "stack" && parent.dir === "row") d.push("min-width:0");
      break;
    }
    case "image": {
      const i = v as unknown as ImageLayer;
      if (device === null) d.push("display:block", "max-width:100%", "height:auto");
      if (has("ratio")) d.push(`aspect-ratio:${RATIO[i.ratio ?? "auto"]}`);
      if (device === null) d.push(`object-fit:${i.fit ?? "cover"}`);
      if (has("radius") && i.radius && i.radius !== "none") d.push(`border-radius:${RADII[i.radius]}`);
      if (has("width")) { const w = i.width ?? "fill"; d.push(...(w === "fill" ? ["width:100%", ...sizing("fill", parent, "fill")] : sizing(w, parent, "fill"))); }
      break;
    }
    case "button": {
      const b = v as unknown as ButtonLayer;
      const size = BUTTON[b.size ?? "md"], kind = b.variant ?? "primary";
      if (device === null) {
        d.push("display:inline-flex", "align-items:center", "justify-content:center", "gap:8px", "box-sizing:border-box", "border-radius:var(--radius)", "text-decoration:none", "white-space:nowrap", "font-family:var(--font-body)", "font-weight:600", "line-height:1");
        if (kind === "primary") d.push("background:var(--color-primary)", "color:var(--color-on-primary)");
        if (kind === "secondary") d.push("background:transparent", "color:inherit", "box-shadow:inset 0 0 0 1.5px currentColor");
        if (kind === "ghost") d.push("background:color-mix(in srgb,currentColor 8%,transparent)", "color:inherit");
        if (kind === "link") d.push("background:none", "color:var(--color-primary)", "text-decoration:underline", "text-underline-offset:3px");
      }
      if (has("size")) d.push(...(kind === "link" ? [`font-size:${size.font}px`] : [`height:${size.h}px`, `padding:0 ${size.pad}px`, `font-size:${size.font}px`]));
      if (has("width")) d.push(...sizing(b.width ?? "hug", parent, "hug"));
      break;
    }
    case "field": {
      const f = v as unknown as FieldLayer;
      if (device === null) d.push(f.kind === "checkbox" ? "display:flex" : "display:grid", f.kind === "checkbox" ? "align-items:center" : "", "gap:8px", "font-size:14px", "font-weight:600");
      if (has("width")) d.push(...sizing(f.width ?? "fill", parent, "fill"));
      break;
    }
    case "icon": {
      const ic = v as unknown as IconLayer;
      if (device === null) d.push("display:block", "flex:0 0 auto");
      if (has("size")) { const p = ICON_PX[ic.size ?? "md"]; d.push(`width:${p}px`, `height:${p}px`); }
      if (has("color") && ic.color) d.push(`color:var(--color-${ic.color})`);
      break;
    }
    case "divider":
      if (device === null) d.push("border:0", "border-top:1px solid color-mix(in srgb,currentColor 14%,transparent)", "margin:0", "align-self:stretch", "width:auto");
      break;
    case "spacer": {
      const sp = v as unknown as SpacerLayer;
      if (has("size")) d.push(`flex:0 0 ${px(sp.size)}`, `width:${px(sp.size)}`, `height:${px(sp.size)}`);
      break;
    }
    case "piece": {
      const p = v as unknown as PieceLayer;
      if (device === null) d.push("display:block", "max-width:100%", "height:auto");
      if (has("width")) { const w = p.width ?? "fill"; d.push(...(w === "fill" ? ["width:100%", ...sizing("fill", parent, "fill")] : sizing(w, parent, "fill"))); }
      break;
    }
  }
  return d.filter(Boolean);
}

/** What knitted works out for a phone and a tablet by itself, before what the layer says. */
function autoRules(l: Layer, device: LayerDevice): string[] {
  const d: string[] = [];
  if (l.type === "stack") {
    const collapse = collapseOf(l);
    if (l.dir === "row" && (collapse === "tablet" || (collapse === "mobile" && device === "mobile"))) d.push("flex-direction:column", "align-items:stretch");
    if (l.dir === "row" && collapse === "never" && l.collapse == null && device === "mobile") d.push("flex-wrap:wrap");
    if (device === "mobile" && steps(l.pad)) d.push(`padding:${padCss(l.pad, true)}`);
    if (device === "mobile" && l.gap != null && l.gap >= PHONE_STEP_FROM) d.push(`gap:${px((l.gap - 2) as SpaceStep)}`);
  }
  if (l.type === "grid" && !l.min) {
    const n = device === "tablet" ? Math.min(l.cols, 2) : 1;
    if (n !== l.cols) d.push(`grid-template-columns:repeat(${n},minmax(0,1fr))`);
    if (device === "mobile" && l.gap != null && l.gap >= PHONE_STEP_FROM) d.push(`gap:${px((l.gap - 2) as SpaceStep)}`);
  }
  if (l.type === "button" && device === "mobile" && (l.size ?? "md") === "sm") d.push(`height:${BUTTON.md.h}px`);
  return d;
}
/** A row that turns into a column: the layers in it that were laid along it take the whole width. */
function collapsedChild(l: Layer, parent: LayerParent | null, device: LayerDevice): string[] {
  if (parent?.type !== "stack" || parent.dir !== "row") return [];
  const collapse = collapseOf(parent);
  if (!(collapse === "tablet" || (collapse === "mobile" && device === "mobile"))) return [];
  const w = (l as { width?: LayerWidth }).width;
  if (typeof w === "number") return ["width:auto", "max-width:100%"];
  if (l.type === "button" || l.type === "icon" || l.type === "field") return [];
  return ["flex:0 0 auto", "align-self:stretch"];
}

export interface Compiled {
  html: string;
  css: string;
  /** Each layer's path, by id. */
  paths: Record<string, string>;
}
const TABLET = "@media (max-width:1024px)";
const PHONE = "@media (max-width:600px)";
/**
 * A page's HTML and CSS, from its layers: one element for each, with a short class (.k3f) and
 * its path in data-k, and CSS only from its properties and the brand's tokens. The rules for a
 * tablet and a phone are media queries, so the same code is right at any width.
 */
export function compileLayers(root: Layer, o: { pieceSrc?: (p: PieceLayer) => string } = {}): Compiled {
  const css: string[] = [], tablet: string[] = [], phone: string[] = [], paths: Record<string, string> = {};
  const rule = (sel: string, decls: string[]) => (decls.length ? `${sel}{${dedupe(decls).join(";")}}` : "");
  const html = (l: Layer, parent: LayerParent | null, path: string): string => {
    paths[l.id] = path;
    const cls = `k${l.id}`, sel = `.${cls}`;
    const merged = (dev: LayerDevice | null): Record<string, unknown> => ({ ...l, ...(dev === "tablet" || dev === "mobile" ? l.at?.tablet : {}), ...(dev === "mobile" ? l.at?.mobile : {}) });
    css.push(rule(sel, declsFor(l, parent, l as unknown as Record<string, unknown>, null)));
    for (const dev of ["tablet", "mobile"] as const) {
      const own = l.at?.[dev] ? declsFor({ ...l, at: { [dev]: { ...(dev === "mobile" ? l.at?.tablet : {}), ...l.at[dev] } } } as Layer, parent, merged(dev), dev) : [];
      const decls = [...autoRules(merged(dev) as unknown as Layer, dev), ...collapsedChild(l, parent, dev), ...own];
      (dev === "tablet" ? tablet : phone).push(rule(sel, decls));
    }
    const k = ` class="${cls}" data-k="${escAttr(path)}"`;
    const kids = () => (hasChildren(l) ? l.children.map((c) => html(c, l, path ? `${path}/${c.name}` : c.name)).join("") : "");
    switch (l.type) {
      case "stack": {
        const tag = l.link ? "a" : l.tag ?? "div";
        return `<${tag}${k}${l.link ? ` href="${escAttr(l.link)}"` : ""}>${kids()}</${tag}>`;
      }
      case "grid": return `<div${k}>${kids()}</div>`;
      case "text": { const tag = TEXT_STYLES[l.style].tag; return `<${tag}${k}>${inlineText(l.text)}</${tag}>`; }
      case "image": return `<img${k} src="${escAttr(l.src)}" alt="${escAttr(l.alt)}">`;
      case "button": return `<a${k} href="${escAttr(l.href || "#")}"><span>${escHtml(l.text)}</span>${l.icon ? iconSvg(l.icon, 18) : ""}</a>`;
      case "field": {
        const box = "font:400 16px/1.4 var(--font-body);padding:12px 14px;border-radius:var(--radius-sm);border:1.5px solid color-mix(in srgb,currentColor 25%,transparent);background:var(--color-background);color:var(--color-text);width:100%;box-sizing:border-box";
        const ph = l.placeholder ? ` placeholder="${escAttr(l.placeholder)}"` : "";
        if (l.kind === "checkbox") return `<label${k}><input type="checkbox" style="width:20px;height:20px;margin:0;accent-color:var(--color-primary)"><span style="font-weight:400;font-size:16px">${escHtml(l.label)}</span></label>`;
        const input = l.kind === "textarea" ? `<textarea rows="4"${ph} style="${box};resize:none"></textarea>`
          : l.kind === "select" ? `<select style="${box};height:48px">${(l.options ?? [l.placeholder ?? "Choose one"]).map((x) => `<option>${escHtml(x)}</option>`).join("")}</select>`
          : `<input type="${l.kind}"${ph} style="${box};height:48px">`;
        return `<label${k}><span>${escHtml(l.label)}</span>${input}</label>`;
      }
      case "icon": return l.icon.startsWith("yarn:") ? `<img${k} src="${escAttr(l.icon)}" alt="">` : `<span${k} aria-hidden="true">${iconSvg(l.icon, ICON_PX[l.size ?? "md"])}</span>`;
      case "divider": return `<hr${k}>`;
      case "spacer": return `<div${k} aria-hidden="true"></div>`;
      case "piece": return `<img${k} src="${escAttr(l.kind === "yarn" ? `yarn:${l.ref}` : o.pieceSrc?.(l) ?? `piece:${l.kind}:${l.ref}${l.size ? `:${l.size}` : ""}`)}" alt="">`;
    }
  };
  const body = html(root, null, "");
  const base = `[data-k]{box-sizing:border-box}[data-k] a{color:inherit}`;
  const media = (q: string, list: string[]) => { const r = list.filter(Boolean).join(""); return r ? `${q}{${r}}` : ""; };
  return { html: body, css: [base, ...css.filter(Boolean), media(TABLET, tablet), media(PHONE, phone)].filter(Boolean).join("\n"), paths };
}
function iconSvg(name: string, size: number): string {
  const inner = LAYER_ICONS[name] ?? LAYER_ICONS["circle-check"];
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

// ── an outline, for a model ───────────────────────────────────────────────────
/** One line for each layer, indented: its type, its name, and a few words of what it holds. */
export function outlineLayers(root: Layer, o: { max?: number } = {}): string {
  const lines: string[] = [];
  const max = o.max ?? 400;
  const line = (l: Layer, depth: number) => {
    if (lines.length >= max) return;
    const bits: string[] = [];
    if (l.type === "stack") bits.push(l.dir, ...(l.tag ? [l.tag] : []), ...(l.fill && l.fill !== "none" ? [`fill ${l.fill}`] : []), ...(l.width === "page" ? ["page"] : []));
    if (l.type === "grid") bits.push(l.min ? `min ${l.min}` : `${l.cols} cols`, ...(l.width === "page" ? ["page"] : []));
    if (l.type === "text") bits.push(l.style, JSON.stringify(cut(l.text, 60)));
    if (l.type === "image") bits.push(l.src, ...(l.ratio ? [l.ratio] : []));
    if (l.type === "button") bits.push(l.variant ?? "primary", JSON.stringify(l.text));
    if (l.type === "field") bits.push(l.kind, JSON.stringify(l.label));
    if (l.type === "icon") bits.push(l.icon);
    if (l.type === "spacer") bits.push(`size ${l.size}`);
    if (l.type === "piece") bits.push(l.kind, l.ref);
    if (l.hidden) bits.push("hidden");
    if (l.at) bits.push(`changes on ${Object.keys(l.at).map((d) => (d === "mobile" ? "phone" : d)).join(" and ")}`);
    lines.push(`${"  ".repeat(depth)}- ${l.type} "${l.name}"${bits.length ? ` (${bits.join(", ")})` : ""}`);
    if (hasChildren(l)) for (const c of l.children) line(c, depth + 1);
  };
  if (hasChildren(root)) for (const c of root.children) line(c, 0);
  let count = 0;
  walkLayers(root, () => { count++; });
  if (count - 1 > lines.length) lines.push(`... and ${count - 1 - lines.length} more layers`);
  return lines.join("\n") || "(an empty page)";
}

// ── the checks ────────────────────────────────────────────────────────────────
export interface LayerCheck { level: "error" | "warning"; path: string; message: string }
/** Hex of a role, or of a tint of it over the background. */
function fillHex(swatch: Swatch, f: LayerFill): string | null {
  if (f === "none") return null;
  const [role, pct] = f.split("/") as [ColorRole, string | undefined];
  const c = colorFor(swatch, role);
  if (!pct) return c;
  const bg = colorFor(swatch, "background"), p = Number(pct) / 100;
  const mix = (i: number) => Math.round(parseInt(c.slice(i, i + 2), 16) * p + parseInt(bg.slice(i, i + 2), 16) * (1 - p));
  return `#${[1, 3, 5].map((i) => mix(i).toString(16).padStart(2, "0")).join("")}`;
}
/** The "on" colour for a strong fill, as tokensCss makes it. */
function onHex(swatch: Swatch, f: LayerFill): string | null {
  if (f === "none" || f.includes("/")) return null;
  const text = colorFor(swatch, "text"), bg = colorFor(swatch, "background");
  if (f === "background") return text;
  if (f === "text") return bg;
  return readableOn(colorFor(swatch, f as ColorRole), text, bg);
}
/**
 * What is off in a page, by path, in words a model can act on: text that does not read on what
 * it sits on, pictures without alt text, empty words, headings out of order, small type and
 * small buttons on a phone, and more than one primary button in a view.
 */
export function checkLayers(root: Layer, swatch: Swatch): LayerCheck[] {
  const out: LayerCheck[] = [];
  const say = (level: LayerCheck["level"], path: string, message: string) => out.push({ level, path, message: `"${path || "the page"}": ${message}` });
  let lastHeading = 0, h1s = 0;
  const visit = (l: Layer, path: string, bg: string, ink: string, hiddenBy: boolean) => {
    const hidden = hiddenBy || l.hidden === true;
    let here = bg, color = ink;
    if (l.type === "stack" && l.fill && l.fill !== "none") { here = fillHex(swatch, l.fill) ?? bg; color = onHex(swatch, l.fill) ?? ink; }
    if (l.type === "stack" && l.image) here = "";
    if (!hidden && l.type === "text") {
      if (!l.text.trim()) say("warning", path, "it has no words: give it some, or remove it.");
      const look = TEXT_STYLES[l.style];
      const fg = l.color ? colorFor(swatch, l.color) : color;
      const large = look.phone >= 24 || (look.phone >= 18.66 && look.weight >= 700);
      const need = large ? 3 : 4.5;
      if (here) {
        const r = contrastOf(fg, here);
        if (r < need) say("error", path, `its text (${fg}) on ${here} is ${r.toFixed(1)} to 1, and it needs ${need}. ${l.color ? `Try "color": "text", or another fill behind it.` : "Give it a \"color\", or change the fill behind it."}`);
      } else if (!l.color) say("warning", path, "it sits on a picture: check it reads, or put it on a fill.");
      const level = look.tag.startsWith("h") ? Number(look.tag.slice(1)) : 0;
      if (level) {
        if (level === 1) h1s++;
        if (lastHeading && level > lastHeading + 1) say("warning", path, `a heading of level ${level} after level ${lastHeading}: a level is skipped. Use ${TEXT_STYLE_NAMES.find((s) => TEXT_STYLES[s].tag === `h${lastHeading + 1}`)}.`);
        if (!lastHeading && level > 1) say("warning", path, `the first heading on the page is level ${level}: start with h1 or display.`);
        lastHeading = level;
      }
      const phonePx = TEXT_STYLES[(l.at?.mobile?.style as TextStyle) ?? (l.at?.tablet?.style as TextStyle) ?? l.style].phone;
      if (phonePx < 16 && l.text.length > 140) say("warning", path, `${l.text.length} characters at ${phonePx}px reads small on a phone: use "body" for running text.`);
    }
    if (!hidden && l.type === "image" && !l.alt.trim()) say("warning", path, "the picture has no alt text: say what it shows.");
    if (!hidden && l.type === "button") {
      if (!l.text.trim()) say("error", path, "the button has no words.");
      const size = (l.at?.mobile?.size as string) ?? l.size ?? "md";
      if (size === "sm" && (l.variant ?? "primary") !== "link") say("warning", path, "a small button is 36px tall; on a phone knitted makes it 44, the least a finger can press. Use md or lg to keep them the same.");
      if (here && (l.variant ?? "primary") === "link") {
        const r = contrastOf(colorFor(swatch, "primary"), here);
        if (r < 4.5) say("error", path, `the link (primary) on ${here} is ${r.toFixed(1)} to 1, and it needs 4.5. Use "secondary" or "ghost" here.`);
      }
    }
    if (!hidden && l.type === "piece" && l.kind !== "yarn" && !/^(pt|pa)_/.test(l.ref)) say("warning", path, `"${l.ref}" does not look like a ${l.kind}'s id.`);
    if (hasChildren(l)) for (const c of l.children) visit(c, path ? `${path}/${c.name}` : c.name, here, color, hidden);
  };
  const bg = fillHex(swatch, (root.type === "stack" && root.fill && root.fill !== "none" ? root.fill : "background") as LayerFill)!;
  visit(root, "", bg, root.type === "stack" && root.fill ? onHex(swatch, root.fill) ?? colorFor(swatch, "text") : colorFor(swatch, "text"), false);
  if (h1s > 1) out.push({ level: "warning", path: "", message: `The page has ${h1s} headlines at level 1 (display or h1): keep one, and make the others h2.` });
  // More than one primary button in one view: a top-level part of the page.
  const views = hasChildren(root) ? root.children : [];
  for (const v of views) {
    let n = 0;
    walkLayers(v, (x) => { if (x.type === "button" && (x.variant ?? "primary") === "primary" && !x.hidden) n++; });
    if (n > 1) out.push({ level: "warning", path: v.name, message: `"${v.name}": ${n} primary buttons in one view. Keep one primary, and make the others secondary.` });
  }
  return out;
}

/** The size a page's layers take, as JSON: kept under a limit, like a frame's code. */
export const layersSize = (root: Layer) => JSON.stringify(root).length;
export const LAYERS_LIMIT = 200_000;

// ── for a person's hands: a layer by id, where Add puts one, and where a drag drops one ──
export interface LayerAt extends FoundLayer {
  /** From the page down to it, the page first. */
  chain: Layer[];
}
/** A layer by its id, with its parent, its place there, its path and the layers it is in. */
export function layerById(root: Layer, id: string): LayerAt | null {
  let hit: LayerAt | null = null;
  const visit = (l: Layer, parent: LayerParent | null, index: number, path: string, chain: Layer[]) => {
    if (hit) return;
    const here = [...chain, l];
    if (l.id === id) { hit = { layer: l, parent, index, path, chain: here }; return; }
    if (hasChildren(l)) l.children.forEach((c, i) => visit(c, l, i, path ? `${path}/${c.name}` : c.name, here));
  };
  visit(root, null, 0, "", []);
  return hit;
}
/** What may change on a tablet or a phone alone. */
export const LAYER_DEVICE_PROPS: ReadonlySet<string> = DEVICE_PROPS;
/** A layer's settings as they are on a device: its own, then a tablet's changes, then a phone's. */
export function propsOn(l: Layer, device: LayerDevice | null): Record<string, unknown> {
  return { ...l, ...(device ? l.at?.tablet : {}), ...(device === "mobile" ? l.at?.mobile : {}) } as Record<string, unknown>;
}
/**
 * Where Add puts a new layer: inside the one picked when it holds layers, at its end; after it
 * when it does not; at the end of the page with none picked. `in` is a "#id" for an add op.
 */
export function addPlace(root: Layer, picked: string | null): { in: string; at?: number; parent: string; after?: string } {
  const f = picked ? layerById(root, picked) : null;
  if (!f || !f.parent) return { in: `#${root.id}`, parent: root.id };
  if (hasChildren(f.layer)) return { in: `#${f.layer.id}`, parent: f.layer.id };
  return { in: `#${f.parent.id}`, at: f.index + 1, parent: f.parent.id, after: f.layer.name };
}
/**
 * The move op for a layer dropped before, after or inside another, or null when it cannot go
 * there (into itself, beside the page, inside what holds no layers) or would not move.
 */
export function moveOp(root: Layer, id: string, target: string, where: "before" | "after" | "inside"): LayerOp | null {
  const a = layerById(root, id), t = layerById(root, target);
  if (!a || !t || !a.parent || a.layer === t.layer || t.chain.includes(a.layer)) return null;
  if (where === "inside") {
    if (!hasChildren(t.layer)) return null;
    if (a.parent === t.layer && a.index === t.layer.children.length - 1) return null;
    return { op: "move", path: `#${id}`, in: `#${target}`, at: t.layer.children.length - (a.parent === t.layer ? 1 : 0) };
  }
  if (!t.parent) return null;
  let at = t.index + (where === "after" ? 1 : 0);
  if (a.parent === t.parent && a.index < at) at--;
  if (a.parent === t.parent && at === a.index) return null;
  return { op: "move", path: `#${id}`, in: `#${t.parent.id}`, at };
}
