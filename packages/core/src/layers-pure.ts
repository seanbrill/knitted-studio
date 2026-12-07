// A page made of layers: stacks and grids with auto layout, holding text, pictures, buttons,
// fields, icons, dividers and the project's own things. knitted writes its HTML and CSS from the
// tree, in the brand's own scales, with the phone and tablet rules worked out for it, so a model
// changes a page by path in small calls and never sends code. Pure: the studio, the engine and
// the model tools all use it.

import { COLOR_ROLES, type ColorRole, type Swatch } from "./types.ts";
import { colorFor } from "./tokens.ts";
import { ratio as contrastOf, readableOn, suggestPassing } from "./contrast.ts";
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
export const LAYER_TYPES = ["stack", "grid", "text", "image", "button", "field", "icon", "divider", "spacer", "piece", "use"] as const;
export type LayerType = (typeof LAYER_TYPES)[number];

interface Base {
  id: string; name: string; hidden?: boolean;
  /**
   * In a component, what each page that uses it gives this layer: its words, its picture, its
   * link, or (a stack or grid with `list`) its items. The rest of a component is its own.
   */
  slot?: string;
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
  /** With `slot`: a list, its first layer drawn once for each item a page gives. */
  list?: boolean;
  children: Layer[];
}
export interface GridLayer extends Base { type: "grid"; cols: number; min?: number; gap?: SpaceStep; width?: LayerWidth; list?: boolean; children: Layer[] }
export interface TextLayer extends Base { type: "text"; text: string; style: TextStyle; level?: number; color?: ColorRole; align?: "start" | "center" | "end"; measure?: "narrow" | "normal" | "wide" | "none" }
export interface ImageLayer extends Base { type: "image"; src: string; alt: string; fit?: "cover" | "contain"; ratio?: LayerRatio; radius?: LayerRadius; width?: LayerWidth }
export interface ButtonLayer extends Base { type: "button"; text: string; href?: string; variant?: "primary" | "secondary" | "ghost" | "link"; size?: "sm" | "md" | "lg"; icon?: string; width?: "hug" | "fill" }
export interface FieldLayer extends Base { type: "field"; kind: "text" | "email" | "search" | "textarea" | "select" | "checkbox"; label: string; placeholder?: string; options?: string[]; width?: "hug" | "fill" }
export interface IconLayer extends Base { type: "icon"; icon: string; size?: "sm" | "md" | "lg"; color?: ColorRole }
export interface DividerLayer extends Base { type: "divider" }
export interface SpacerLayer extends Base { type: "spacer"; size: SpaceStep }
export interface PieceLayer extends Base { type: "piece"; kind: "pattern" | "part" | "yarn"; ref: string; size?: string; width?: LayerWidth }
/** What a page gives a slot: words, a picture or a link, as a string or in parts; a list's items. */
export type SlotPart = string | { text?: string; href?: string; src?: string; alt?: string };
/** A list's item: its own slots, by name, which may hold a list of their own. */
export type SlotItem = { [slot: string]: SlotValue };
export type SlotValue = SlotPart | SlotItem[];
/**
 * A component placed on a page: a block ("block:hero") or one of the sheet's own, by id or name.
 * It is drawn from the component each time, with this page's slots, way and choices, so a change
 * to the component reaches every page that uses it.
 */
export interface UseLayer extends Base {
  type: "use"; component: string;
  /** Which of the component's ways (its variants): its first, unless this says. */
  way?: string;
  /** Its choices, by name: {"Size": "Large"}. */
  props?: Record<string, string>;
  slots?: Record<string, SlotValue>;
  width?: LayerWidth;
}
export type Layer = StackLayer | GridLayer | TextLayer | ImageLayer | ButtonLayer | FieldLayer | IconLayer | DividerLayer | SpacerLayer | PieceLayer | UseLayer;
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
  | { kind: "src"; what: string }
  | { kind: "slot"; what: string }
  | { kind: "map"; what: string }
  | { kind: "slots"; what: string };
const ROLE: Prop = { kind: "role", what: `a colour role: ${COLOR_ROLES.join(", ")}` };
const RADIUS: Prop = { kind: "enum", choices: ["none", "sm", "md", "lg", "full"], what: "the corners: none, sm, md (the brand's), lg or full" };
const SLOT: Prop = { kind: "slot", what: "in a component, the name of what each page gives this layer, like headline: a letter, then letters, digits, spaces or dashes, up to 40" };
const LIST: Prop = { kind: "bool", what: "with slot: a list, its first layer drawn once for each item a page gives" };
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
    slot: SLOT,
    list: LIST,
    hidden: { kind: "bool", what: "true: not shown" },
  },
  grid: {
    cols: { kind: "int", min: 1, max: 12, what: "how many columns" },
    min: { kind: "int", min: 80, max: 800, what: "the narrowest a column may be, in pixels: as many columns fit as room allows" },
    gap: { kind: "space", what: "the space between its cells" },
    width: { kind: "width", page: true, what: "fill, hug, page, or pixels" },
    slot: SLOT,
    list: LIST,
    hidden: { kind: "bool", what: "true: not shown" },
  },
  text: {
    text: { kind: "text", max: 4000, what: "its words: **bold**, _italic_ and [a link](/path) and nothing else", empty: true },
    style: { kind: "enum", choices: TEXT_STYLE_NAMES, what: `the brand's type style: ${TEXT_STYLE_NAMES.join(", ")}` },
    color: ROLE,
    align: { kind: "enum", choices: ["start", "center", "end"], what: "its alignment" },
    measure: { kind: "enum", choices: ["narrow", "normal", "wide", "none"], what: "how long its lines may get" },
    level: { kind: "int", min: 0, max: 6, what: "its heading level, when not its style's: a card's title in h4's look under an h2 is level 3; 0 for a big number or a price that is not a heading" },
    slot: SLOT,
    hidden: { kind: "bool", what: "true: not shown" },
  },
  image: {
    src: { kind: "src", what: "yarn:<id> or yarn:logo" },
    alt: { kind: "text", max: 300, what: "what it shows, for someone who cannot see it", empty: true },
    fit: { kind: "enum", choices: ["cover", "contain"], what: "cover fills its box; contain shows all of it" },
    ratio: { kind: "enum", choices: ["1:1", "4:3", "3:2", "16:9", "3:4", "9:16", "auto"], what: "its shape" },
    radius: RADIUS,
    width: { kind: "width", what: "fill, hug or pixels" },
    slot: SLOT,
    hidden: { kind: "bool", what: "true: not shown" },
  },
  button: {
    text: { kind: "text", max: 80, what: "its words", empty: true },
    href: { kind: "text", max: 500, what: "where it goes", empty: true },
    variant: { kind: "enum", choices: ["primary", "secondary", "ghost", "link"], what: "primary (one per view), secondary, ghost or link" },
    size: { kind: "enum", choices: ["sm", "md", "lg"], what: "sm, md or lg" },
    icon: { kind: "enum", choices: Object.keys(LAYER_ICONS), what: "an icon after its words" },
    width: { kind: "enum", choices: ["hug", "fill"], what: "hug its words, or fill the width" },
    slot: SLOT,
    hidden: { kind: "bool", what: "true: not shown" },
  },
  field: {
    kind: { kind: "enum", choices: ["text", "email", "search", "textarea", "select", "checkbox"], what: "what is typed or picked" },
    label: { kind: "text", max: 120, what: "its label" },
    placeholder: { kind: "text", max: 120, what: "the grey words in it", empty: true },
    options: { kind: "list", what: "a select's choices" },
    width: { kind: "enum", choices: ["hug", "fill"], what: "hug or fill" },
    slot: SLOT,
    hidden: { kind: "bool", what: "true: not shown" },
  },
  icon: {
    icon: { kind: "enum", choices: Object.keys(LAYER_ICONS), what: "which icon" },
    size: { kind: "enum", choices: ["sm", "md", "lg"], what: "16, 24 or 32 pixels" },
    color: ROLE,
    slot: SLOT,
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
  use: {
    component: { kind: "text", max: 80, what: "the component: a block like block:hero, or one of the sheet's own by id or name" },
    way: { kind: "text", max: 40, what: "which of its ways (its variants), like split", empty: true },
    props: { kind: "map", what: "its choices by name, like {\"Size\": \"Large\"}" },
    slots: { kind: "slots", what: "what this page gives its slots: words, a picture (yarn:<id>), a link, or {text, href, src, alt}; a list slot takes a list of items, each {slot: value}" },
    width: { kind: "width", page: true, what: "fill, hug, page, or pixels" },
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
    case "src": return typeof v === "string" && (v === "" || /^yarn:(logo|yn_[0-9A-Z]{20})$/.test(v)) ? v : bad();
    case "slot": return typeof v === "string" && SLOT_NAME.test(v.trim()) ? v.trim().toLowerCase() : bad();
    case "map": return v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length <= 20
      && Object.entries(v).every(([k, x]) => k.length <= 40 && typeof x === "string" && x.length <= 40) ? v : bad();
    case "slots": return cleanSlots(v, at);
  }
}
/** A slot's name: lower case, so Headline and headline are one. */
const SLOT_NAME = /^[a-zA-Z][a-zA-Z0-9 -]{0,39}$/;
const slotPart = (v: unknown): boolean => typeof v === "string" ? v.length <= 4000
  : !!v && typeof v === "object" && !Array.isArray(v) && Object.entries(v).every(([k, x]) => ["text", "href", "src", "alt"].includes(k) && typeof x === "string" && x.length <= 4000);
/** What a page gives a component's slots, checked: names as slots are named, values in reason, lists two deep. */
function cleanSlots(v: unknown, at: string, deep = 0): Record<string, SlotValue> {
  if (!v || typeof v !== "object" || Array.isArray(v)) fail(`${at}: "slots" is an object, like {"headline": "Coffee by Friday", "picture": "yarn:..."}.`);
  const out: Record<string, SlotValue> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    const name = k.trim().toLowerCase();
    if (!SLOT_NAME.test(name) && !(deep && name === "_")) fail(`${at}: "${k}" is not a slot's name.`);
    if (Array.isArray(x)) {
      if (deep > 1) fail(`${at}: "${k}" is a list inside a list inside a list: two deep at most.`);
      if (x.length > 40) fail(`${at}: "${k}" has ${x.length} items: at most 40.`);
      out[name] = x.map((item, i) => {
        if (typeof item === "string") return { _: item };
        if (!item || typeof item !== "object" || Array.isArray(item)) fail(`${at}: item ${i + 1} of "${k}" is an object of its slots, like {"title": "...", "body": "..."}.`);
        return cleanSlots(item, `${at}, "${k}" item ${i + 1}`, deep + 1);
      });
    } else if (x === null) continue;
    else if (slotPart(x)) out[name] = x as SlotPart;
    else fail(`${at}: "${k}" is words, a picture (yarn:<id>), a link, {"text", "href", "src", "alt"}, or a list of items.`);
  }
  return out;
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
    case "use": return componentWords(l.component);
  }
}
/** A component's ref in words: block:call-to-action is "Call to action"; a sheet's own by name is its name. */
export function componentWords(ref: string): string {
  const r = ref.trim();
  if (/^block:/i.test(r)) { const w = r.slice(6).replace(/[-_]+/g, " ").trim(); return w ? w[0].toUpperCase() + w.slice(1) : "Block"; }
  return /^c\d+$/.test(r) ? "Component" : r.slice(0, 60) || "Component";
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
    if (!short) fail(`${at}: say what it is with "type", or a short form: {"text": ...}, {"image": "yarn:..."}, {"button": ...}, {"stack": "row"}, {"grid": 3}, {"field": "email"}, {"icon": "arrow-right"}, {"divider": true}, {"spacer": 4}, {"piece": "pattern", "ref": "pt_..."} or {"use": "block:hero"}.`);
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
    else if (type === "use") raw.component = v;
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
  if (type === "use" && (typeof props.component !== "string" || !props.component.trim())) fail(`${at}: a component placed on a page needs "use": a block like block:hero, or one of the sheet's own by name.`);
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
  | { op: "rename"; path: string; name: string }
  | { op: "slots"; path: string; slots: Record<string, unknown> }
  | { op: "swap"; path: string; component: string; way?: string }
  | { op: "detach"; path: string };
export const LAYER_OPS = ["add", "set", "text", "move", "remove", "wrap", "duplicate", "rename", "slots", "swap", "detach"] as const;

/**
 * Edits to a page's layers, all or none: a copy is changed, and given back with the paths of
 * what changed. `device` on a set writes a change that holds on that device alone.
 */
export function editLayers(root: Layer, ops: LayerOp[], o: { device?: LayerDevice; components?: FindComponent } = {}): { root: Layer; changed: string[]; made: string[] } {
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
    } else if (op.op === "slots" || op.op === "swap" || op.op === "detach") {
      const f = findLayer(page, op.path);
      if (f.layer.type !== "use") fail(`Op ${n}: "${f.path || "the page"}" is a ${f.layer.type}, not a component placed on the page.`);
      const u = f.layer as UseLayer;
      if (op.op === "slots") {
        const given = cleanSlots(op.slots, `Op ${n}, "${f.path}"`);
        const nulls = Object.entries((op.slots ?? {}) as Record<string, unknown>).filter(([, v]) => v === null).map(([k]) => k.trim().toLowerCase());
        const next: Record<string, SlotValue> = { ...u.slots, ...given };
        for (const k of nulls) delete next[k];
        if (Object.keys(next).length) u.slots = next; else delete u.slots;
      } else if (op.op === "swap") {
        if (typeof op.component !== "string" || !op.component.trim()) fail(`Op ${n}: say which component to swap "${f.path}" for: "component".`);
        if (o.components && !o.components(op.component)) fail(`Op ${n}: there is no component "${op.component}".`);
        u.component = op.component.trim();
        if (op.way != null) u.way = String(op.way); else delete u.way;
      } else {
        if (!o.components) fail(`Op ${n}: a component can be detached only on a sheet.`);
        const ex = expandUse(u, o.components!);
        if (!ex) fail(`Op ${n}: there is no component "${u.component}" to detach "${f.path}" from.`);
        if (!ex!.root) fail(`Op ${n}: ${ex!.def.name} is a code component, and has no layers to detach into. Remove it, or build those layers with add.`);
        const plain = renumber(ex!.root!, id);
        walkLayers(plain, (x) => { delete x.slot; if (hasChildren(x)) delete x.list; });
        plain.name = u.name;
        if (!f.parent) fail(`Op ${n}: the page itself is not a component.`);
        f.parent!.children.splice(f.index, 1, plain);
        made.push(plain.id); touched.add(plain.id);
        return;
      }
      touched.add(u.id);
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
/** The room at the sides of a layer as wide as the page: its content in the centred column. */
const PAGE_SIDES = "padding-inline:max(var(--page-side),calc((100% - var(--page)) / 2))";
function sizing(width: LayerWidth | "hug" | "fill" | undefined, parent: LayerParent | null, fallback?: "fill" | "hug"): string[] {
  const w = width ?? fallback;
  const row = parent?.type === "stack" && parent.dir === "row";
  if (w === "page") return ["align-self:stretch", "width:auto", PAGE_SIDES];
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
/** Whether a layer is seen on a phone: what is hidden there does not decide how its row lays out. */
const onPhone = (l: Layer) => (l.at?.mobile?.hidden ?? l.at?.tablet?.hidden ?? l.hidden) !== true;
export const collapseOf = (l: StackLayer): "mobile" | "tablet" | "never" => {
  if (l.collapse) return l.collapse;
  const seen = l.children.filter(onPhone);
  return seen.length && seen.every(small) ? "never" : "mobile";
};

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
  // A small picture (a logo, a face) keeps its size; a wider box takes the column's width.
  if (typeof w === "number") return l.type === "image" && w <= 240 ? ["max-width:100%"] : ["width:auto", "max-width:100%"];
  if (l.type === "button" || l.type === "icon" || l.type === "field") return [];
  return ["flex:0 0 auto", "align-self:stretch"];
}

// ── components: a layer that is one, drawn from it ────────────────────────────
/** One way of a component (a variant): its layers, or, for a code component, its HTML and CSS. */
export interface ComponentWayDef { name: string; layers?: Layer; html?: string; css?: string }
/** A choice a page makes of a component, like Size: each option sets layer properties by path. */
export interface ComponentPropDef { name: string; options: string[]; default: string; sets: { path: string; prop: string; values: Record<string, unknown> }[] }
/** What drawing a component needs of it: a block or one of the sheet's own. */
export interface ComponentDef { id: string; name: string; ways: ComponentWayDef[]; props?: ComponentPropDef[] }
/** A component by what a page calls it (block:hero, c3, Header), or null when there is none. */
export type FindComponent = (ref: string) => ComponentDef | null;
export type SlotKind = "text" | "image" | "button" | "link" | "icon" | "field" | "list";
export interface SlotInfo { name: string; kind: SlotKind; layer: string; item?: SlotInfo[] }

const SLOT_KIND: Record<string, SlotKind> = { text: "text", image: "image", button: "button", icon: "icon", field: "field", stack: "link", grid: "link" };
/** A stack's slot is the picture behind it when it has one ("image"), else where it links. */
const kindOf = (l: Layer): SlotKind | undefined => (l.type === "stack" && "image" in l ? "image" : SLOT_KIND[l.type]);
/** A component's slots, in order, each once: a list's are its items', from its first layer. */
export function slotsIn(root: Layer): SlotInfo[] {
  const out: SlotInfo[] = [], seen = new Set<string>();
  const visit = (l: Layer) => {
    if (l.slot && !seen.has(l.slot)) {
      seen.add(l.slot);
      if (hasChildren(l) && l.list) { out.push({ name: l.slot, kind: "list", layer: l.name, item: l.children[0] ? slotsIn(l.children[0]) : [] }); return; }
      const kind = kindOf(l);
      if (kind) out.push({ name: l.slot, kind, layer: l.name });
    }
    if (hasChildren(l) && !(l.slot && l.list)) for (const c of l.children) visit(c);
  };
  visit(root);
  return out;
}
/** A code component's slots: data-slot (words), data-slot-src (a picture) and data-slot-href (a link). */
export function slotsInCode(html: string): SlotInfo[] {
  const out: SlotInfo[] = [], seen = new Set<string>();
  for (const m of html.matchAll(/\sdata-slot(-src|-href)?="([^"]+)"/g)) {
    const name = m[2].trim().toLowerCase();
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({ name, kind: m[1] === "-src" ? "image" : m[1] === "-href" ? "link" : "text", layer: name });
  }
  return out;
}
/** A component's slots: its first way's, then any another way has besides. */
export function slotsOf(c: ComponentDef): SlotInfo[] {
  const out: SlotInfo[] = [];
  for (const w of c.ways) for (const x of w.layers ? slotsIn(w.layers) : slotsInCode(w.html ?? "")) if (!out.some((y) => y.name === x.name)) out.push(x);
  return out;
}

const SRC = /^yarn:(logo|yn_[0-9A-Z]{20})$/;
const partText = (v: SlotPart | undefined, k: "text" | "href" | "src" = "text") => (typeof v === "string" ? v : v?.[k]);
/** A slot given what the page gives it, or marked empty, drawn as its name. */
function putSlot(l: Layer, v: SlotValue | undefined, empty: Map<Layer, string>) {
  const part = Array.isArray(v) ? undefined : v;
  switch (l.type) {
    case "text": { const t = partText(part); if (t?.trim()) l.text = t; break; }
    case "button": { const t = partText(part); if (t?.trim()) l.text = t; const h = typeof part === "object" ? part.href : undefined; if (h) l.href = h; break; }
    case "image": { const src = typeof part === "string" ? part : part?.src; if (src && SRC.test(src)) l.src = src; if (typeof part === "object" && part.alt != null) l.alt = part.alt; break; }
    case "icon": { const ic = partText(part); if (ic && LAYER_ICONS[ic]) l.icon = ic; break; }
    case "field": { const t = partText(part); if (t?.trim()) l.label = t; break; }
    case "stack": {
      if ("image" in l) { const src = typeof part === "string" ? part : part?.src; if (src && SRC.test(src)) l.image = src; else if (!l.image) delete l.image; break; }
      const h = typeof part === "string" ? part : part?.href; if (h) l.link = h; break;
    }
  }
  if ((l.type === "text" || l.type === "button") && !l.text.trim()) empty.set(l, l.name);
  if (l.type === "image" && !l.src) empty.set(l, l.name);
}
const tpl0 = (l: LayerParent) => l.children[0];
/** A component's layers given a page's slots: a list's first layer once for each item. */
function fillSlots(l: Layer, values: Record<string, SlotValue>, empty: Map<Layer, string>) {
  if (l.slot && hasChildren(l) && l.list) {
    const items = values[l.slot];
    if (Array.isArray(items) && items.length && l.children.length) {
      const inItem = slotsIn(tpl0(l)), first = (inItem.find((x) => x.kind === "text" || x.kind === "button") ?? inItem[0])?.name;
      const tpl = l.children[0];
      l.children = items.map((item, i) => {
        const c = clone(tpl);
        walkLayers(c, (x) => { x.id = `${x.id}_${i}`; });
        if (i) c.name = `${tpl.name} ${i + 1}`;
        const own: Record<string, SlotValue> = {};
        for (const [k, x] of Object.entries(item)) own[k === "_" && first ? first : k] = x;
        fillSlots(c, own, empty);
        return c;
      });
    } else for (const c of l.children) fillSlots(c, {}, empty);
    return;
  }
  if (l.slot) putSlot(l, values[l.slot], empty);
  if (hasChildren(l)) for (const c of l.children) fillSlots(c, values, empty);
}
/** A component drawn for one page: its layers, or its code, and the slots left empty, by id. */
export interface Expansion { def: ComponentDef; way: string; wayKnown: boolean; root?: Layer; code?: { html: string; css: string; scope: string }; empty: Map<string, string> }
/**
 * A component placed on a page, as that page draws it: its way, its choices set, its slots
 * filled, and every id made the page's own (the instance's, then the component's, so a page that
 * uses it twice has no id twice). Null when there is no such component.
 */
export function expandUse(use: UseLayer, find: FindComponent): Expansion | null {
  const def = find(use.component);
  if (!def || !def.ways.length) return null;
  const want = use.way?.trim().toLowerCase();
  const known = want ? def.ways.find((w) => w.name.toLowerCase() === want) : undefined;
  const way = known ?? def.ways[0];
  const values = use.slots ?? {};
  if (way.layers == null) {
    const scope = `kc_${def.id.replace(/[^a-zA-Z0-9]/g, "")}`;
    const filled = fillCode(way.html ?? "", values);
    return { def, way: way.name, wayKnown: !want || !!known, code: { html: filled.html, css: scopeCss(way.css ?? "", `.${scope}`), scope }, empty: new Map(filled.empty.map((n) => [`${use.id}:${n}`, n])) };
  }
  const root = clone(way.layers);
  for (const p of def.props ?? []) {
    const asked = Object.entries(use.props ?? {}).find(([k]) => k.toLowerCase() === p.name.toLowerCase())?.[1];
    const chosen = p.options.find((x) => x.toLowerCase() === String(asked ?? "").toLowerCase()) ?? p.default;
    for (const set of p.sets) {
      let at: Layer | null = null;
      try { at = findLayer(root, set.path).layer; } catch { at = null; }
      if (!at || !(chosen in set.values)) continue;
      const v = set.values[chosen];
      if (v === null) delete (at as unknown as Record<string, unknown>)[set.prop]; else (at as unknown as Record<string, unknown>)[set.prop] = v;
    }
  }
  const holes = new Map<Layer, string>();
  fillSlots(root, values, holes);
  walkLayers(root, (x) => { x.id = `${use.id}_${x.id}`; });
  root.name = use.name;
  if (use.width != null && (root.type === "stack" || root.type === "grid")) root.width = use.width;
  if (use.hidden) root.hidden = true;
  if (use.at) for (const d of ["tablet", "mobile"] as const) if (use.at[d]) root.at = { ...root.at, [d]: { ...root.at?.[d], ...use.at[d] } };
  return { def, way: way.name, wayKnown: !want || !!known, root, empty: new Map([...holes].map(([l, n]) => [l.id, n])) };
}
/**
 * What a placed component leaves empty, by the names a page fills them by: each empty slot, and
 * each list given no items once (not each layer of the one item drawn in its place), with where
 * it is inside the component and the list it is an item's slot of.
 */
export function emptyOf(use: UseLayer, ex: Expansion): { slot: string; at: string; list?: string; whole?: boolean }[] {
  if (!ex.root) return [...new Set(ex.empty.values())].map((n) => ({ slot: n, at: "" }));
  const out: { slot: string; at: string; list?: string; whole?: boolean }[] = [], done = new Set<string>();
  const walk = (l: Layer, path: string, list: string | undefined) => {
    if (l.slot && hasChildren(l) && l.list) {
      const given = list ? undefined : use.slots?.[l.slot];
      const inside: string[] = [];
      walkLayers(l, (x) => { if (ex.empty.has(x.id)) inside.push(x.id); });
      if (!(Array.isArray(given) && given.length) && inside.length && !list) {
        inside.forEach((x) => done.add(x));
        out.push({ slot: l.slot, at: path, whole: true });
        return;
      }
      for (const c of l.children) walk(c, path ? `${path}/${c.name}` : c.name, l.slot);
      return;
    }
    if (ex.empty.has(l.id) && !done.has(l.id)) out.push({ slot: l.slot ?? ex.empty.get(l.id)!.toLowerCase(), at: path, ...(list ? { list } : {}) });
    if (hasChildren(l)) for (const c of l.children) walk(c, path ? `${path}/${c.name}` : c.name, list);
  };
  walk(ex.root, "", undefined);
  return out;
}
/**
 * A component's own layers with slots filled, for what it says on every page that does not say
 * otherwise (a header's links, say). Its slots stay slots, and a list's items each get ids of
 * their own. Given as a page gives them: "_" in a list's item is its first words.
 */
export function fillComponent(root: Layer, values: Record<string, unknown>): Layer {
  const given = cleanSlots(values, "slots");
  const out = clone(root);
  fillSlots(out, given, new Map());
  const id = nextIdFrom(root);
  const seen = new Set<string>();
  walkLayers(out, (x) => { if (x.id.includes("_") || seen.has(x.id)) x.id = id(); seen.add(x.id); });
  return out;
}
/** A code component's HTML with a page's slots: words in data-slot, pictures in data-slot-src, links in data-slot-href. */
function fillCode(html: string, values: Record<string, SlotValue>): { html: string; empty: string[] } {
  const empty: string[] = [];
  const val = (n: string) => { const v = values[n.trim().toLowerCase()]; return Array.isArray(v) ? undefined : v; };
  let out = html.replace(/<([a-zA-Z][a-zA-Z0-9]*)\b([^>]*?)\sdata-slot="([^"]+)"([^>]*)>([\s\S]*?)<\/\1>/g, (all, tag: string, a: string, name: string, b: string, inner: string) => {
    const t = partText(val(name));
    if (t?.trim()) return `<${tag}${a} data-slot="${name}"${b}>${inlineText(t)}</${tag}>`;
    if (inner.replace(/<[^>]*>/g, "").trim()) return all;
    empty.push(name);
    return `<${tag}${a} data-slot="${name}"${b} data-empty="${escAttr(name)}">${escHtml(name)}</${tag}>`;
  });
  out = out.replace(/<img\b([^>]*?)\sdata-slot-src="([^"]+)"([^>]*)>/g, (all, a: string, name: string, b: string) => {
    const v = val(name), src = typeof v === "string" ? v : v?.src;
    if (!src || !SRC.test(src)) return all;
    const alt = typeof v === "object" && v.alt != null ? v.alt : null;
    const strip = (x: string) => x.replace(/\ssrc="[^"]*"/g, "").replace(alt != null ? /\salt="[^"]*"/g : /$^/, "");
    return `<img${strip(a)} src="${escAttr(src)}"${alt != null ? ` alt="${escAttr(alt)}"` : ""} data-slot-src="${name}"${strip(b)}>`;
  });
  out = out.replace(/<a\b([^>]*?)\sdata-slot-href="([^"]+)"([^>]*)>/g, (all, a: string, name: string, b: string) => {
    const h = partText(val(name), "href");
    return h ? `<a${a.replace(/\shref="[^"]*"/g, "")} href="${escAttr(h)}" data-slot-href="${name}"${b.replace(/\shref="[^"]*"/g, "")}>` : all;
  });
  return { html: out, empty };
}
/**
 * CSS kept to one component: every selector put under `scope`, inside @media and @supports too;
 * html, body and :root become the component itself. @keyframes and @font-face stand as they are.
 */
export function scopeCss(css: string, scope: string): string {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let out = "", i = 0;
  const block = (from: number): number => { let d = 0; for (let j = from; j < text.length; j++) { if (text[j] === "{") d++; else if (text[j] === "}" && --d === 0) return j; } return text.length - 1; };
  while (i < text.length) {
    const open = text.indexOf("{", i);
    if (open < 0) break;
    const head = text.slice(i, open).trim(), end = block(open);
    const body = text.slice(open + 1, end);
    if (/^@(media|supports|container|layer)\b/i.test(head)) out += `${head}{${scopeCss(body, scope)}}`;
    else if (head.startsWith("@")) out += `${head}{${body}}`;
    else {
      const sels = head.split(/,(?![^(]*\))/).map((x) => x.trim()).filter(Boolean)
        .map((x) => (/^(html|body|:root)\b/.test(x) ? x.replace(/^(html|body|:root)(\s+(body)\b)?/, scope) : `${scope} ${x}`));
      out += `${[...new Set(sels)].join(",")}{${body}}`;
    }
    i = end + 1;
  }
  return out;
}

export interface Compiled {
  html: string;
  css: string;
  /** Each layer's path, by id. */
  paths: Record<string, string>;
}
/** How a slot no page has filled is drawn on the sheet: dashed, in its layer's place. A page put to use hides it (EMPTY_HIDE). */
const EMPTY_CSS = "[data-empty]{outline:2px dashed color-mix(in srgb,currentColor 40%,transparent)!important;outline-offset:-2px;color:color-mix(in srgb,currentColor 60%,transparent)!important;background:color-mix(in srgb,currentColor 5%,transparent)!important;box-shadow:none!important}div[data-empty]{display:flex!important;align-items:center;justify-content:center;min-height:120px;font:600 14px/1.3 var(--font-body)}div[data-empty][data-short]{min-height:48px}";
/** For a page put to use (the download): what a page left empty is not there. */
export const EMPTY_HIDE = "[data-empty]{display:none!important}";
const TABLET = "@media (max-width:1024px)";
const PHONE = "@media (max-width:600px)";
/**
 * A page's HTML and CSS, from its layers: one element for each, with a short class (.k3f) and
 * its path in data-k, and CSS only from its properties and the brand's tokens. The rules for a
 * tablet and a phone are media queries, so the same code is right at any width.
 */
export function compileLayers(root: Layer, o: { pieceSrc?: (p: PieceLayer) => string; components?: FindComponent; main?: boolean } = {}): Compiled {
  const css: string[] = [], tablet: string[] = [], phone: string[] = [], paths: Record<string, string> = {};
  const rule = (sel: string, decls: string[]) => (decls.length ? `${sel}{${dedupe(decls).join(";")}}` : "");
  // Components drawn on this page: the slots they leave empty, their code's CSS, and how deep they go.
  const holes = new Map<string, string>(), codeCss = new Map<string, string>();
  // A component's main frame: its own slots with nothing in them are drawn as their names.
  if (o.main) walkLayers(root, (l) => {
    if (!l.slot) return;
    if ((l.type === "text" || l.type === "button") && !l.text.trim()) holes.set(l.id, l.name);
    if (l.type === "image" && !l.src) holes.set(l.id, l.name);
  });
  let depth = 0, missing = false;
  const html = (l: Layer, parent: LayerParent | null, path: string, also = ""): string => {
    paths[l.id] = path;
    if (l.type === "use") {
      const ex = depth < 6 && o.components ? expandUse(l, o.components) : null;
      const at = ` class="k${l.id}${also ? ` ${also}` : ""}" data-k="${escAttr(path)}"`;
      if (!ex) { missing = true; return `<div${at} data-missing="${escAttr(l.component)}">${escHtml(depth >= 6 ? `${l.name}: components inside components go six deep at most` : `${l.name}: there is no component "${l.component}"`)}</div>`; }
      for (const [id, name] of ex.empty) holes.set(id, name);
      if (ex.code) {
        codeCss.set(ex.code.scope, ex.code.css);
        css.push(rule(`.k${l.id}`, [l.hidden ? "display:none" : "display:block", ...sizing(l.width ?? "fill", parent, "fill")]));
        return `<div class="k${l.id} ${ex.code.scope}${also ? ` ${also}` : ""}" data-k="${escAttr(path)}">${ex.code.html}</div>`;
      }
      depth++;
      const out = html(ex.root!, parent, path, `k${l.id}${also ? ` ${also}` : ""}`);
      depth--;
      return out;
    }
    const cls = `k${l.id}`, sel = `.${cls}`;
    const merged = (dev: LayerDevice | null): Record<string, unknown> => ({ ...l, ...(dev === "tablet" || dev === "mobile" ? l.at?.tablet : {}), ...(dev === "mobile" ? l.at?.mobile : {}) });
    css.push(rule(sel, declsFor(l, parent, l as unknown as Record<string, unknown>, null)));
    for (const dev of ["tablet", "mobile"] as const) {
      const own = l.at?.[dev] ? declsFor({ ...l, at: { [dev]: { ...(dev === "mobile" ? l.at?.tablet : {}), ...l.at[dev] } } } as Layer, parent, merged(dev), dev) : [];
      const decls = [...autoRules(merged(dev) as unknown as Layer, dev), ...collapsedChild(l, parent, dev), ...own];
      // Padding changed on a device is all four sides: a page-wide layer keeps its room at the sides.
      if (merged(dev).width === "page" && decls.some((x) => x.startsWith("padding:"))) decls.push(PAGE_SIDES);
      (dev === "tablet" ? tablet : phone).push(rule(sel, decls));
    }
    const k = ` class="${cls}${also ? ` ${also}` : ""}" data-k="${escAttr(path)}"`;
    const kids = () => (hasChildren(l) ? l.children.map((c) => html(c, l, path ? `${path}/${c.name}` : c.name)).join("") : "");
    // A slot no page has filled: drawn as its name, in a dashed box, and left out of a page put to use.
    const hole = holes.get(l.id);
    if (hole != null) {
      const tag = l.type === "text" ? textTag(l) : l.type === "button" ? "span" : "div";
      // A picture of no set shape, like a logo, is a short box: a page has not given it a shape yet.
      const short = l.type === "image" && (l.ratio ?? "auto") === "auto" ? " data-short" : "";
      return `<${tag}${k} data-empty="${escAttr(hole)}"${short}>${escHtml(hole)}</${tag}>`;
    }
    switch (l.type) {
      case "stack": {
        const tag = l.link ? "a" : l.tag ?? "div";
        return `<${tag}${k}${l.link ? ` href="${escAttr(l.link)}"` : ""}>${kids()}</${tag}>`;
      }
      case "grid": return `<div${k}>${kids()}</div>`;
      case "text": { const tag = textTag(l); return `<${tag}${k}>${inlineText(l.text)}</${tag}>`; }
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
  // Kept weaker than any layer's own rule (:where weighs nothing), so a button's colour is its own.
  const base = `[data-k]{box-sizing:border-box}:where([data-k]) a{color:inherit}`;
  const media = (q: string, list: string[]) => { const r = list.filter(Boolean).join(""); return r ? `${q}{${r}}` : ""; };
  const marks = [
    holes.size ? EMPTY_CSS : "",
    missing ? "[data-missing]{display:block;padding:24px;outline:2px dashed #c8281a;outline-offset:-2px;color:#c8281a;font:600 14px/1.4 var(--font-body)}" : "",
  ];
  return { html: body, css: [base, ...codeCss.values(), ...css.filter(Boolean), media(TABLET, tablet), media(PHONE, phone), ...marks].filter(Boolean).join("\n"), paths };
}
/** The element a text layer is: its style's, or a heading of its own level. */
const textTag = (l: TextLayer) => (l.level != null && TEXT_STYLES[l.style].tag.startsWith("h") ? (l.level ? `h${l.level}` : "p") : TEXT_STYLES[l.style].tag);
function iconSvg(name: string, size: number): string {
  const inner = LAYER_ICONS[name] ?? LAYER_ICONS["circle-check"];
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

// ── an outline, for a model ───────────────────────────────────────────────────
/** One line for each layer, indented: its type, its name, and a few words of what it holds. */
export function outlineLayers(root: Layer, o: { max?: number; components?: FindComponent } = {}): string {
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
    if (l.type === "use") {
      const ex = o.components ? expandUse(l, o.components) : null;
      bits.push(ex && !/^block:/i.test(ex.def.id) ? `${ex.def.name}, ${ex.def.id}` : l.component, ...(ex ? [`way ${ex.way}`] : l.way ? [`way ${l.way}`] : []));
      const given = Object.keys(l.slots ?? {});
      if (given.length) bits.push(`slots ${given.join(", ")}`);
      const empty = ex ? [...new Set(emptyOf(l, ex).map((x) => (x.list ? `${x.list}/${x.slot}` : x.whole ? `${x.slot} [no items]` : x.slot)))] : [];
      if (empty.length) bits.push(`empty: ${empty.join(", ")}`);
      if (o.components && !ex) bits.push("no such component");
    }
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
  return pct ? mixHex(c, colorFor(swatch, "background"), Number(pct) / 100) : c;
}
/** `c` at a share `p` over `bg`, as color-mix in srgb draws it. */
function mixHex(c: string, bg: string, p: number): string {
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
 * it sits on, a button's words that do not read on its fill, pictures without alt text, empty
 * words, headings out of order, small type and small buttons on a phone, and more than one
 * primary button in a view.
 */
export function checkLayers(root: Layer, swatch: Swatch, o: { components?: FindComponent } = {}): LayerCheck[] {
  const out: LayerCheck[] = [];
  // Inside a placed component, a problem is fixed in the component, or through its slots.
  let inside: { name: string; block: boolean } | null = null;
  const say = (level: LayerCheck["level"], path: string, message: string, own = false) => out.push({ level, path, message: `"${path || "the page"}": ${message}${inside && !own ? ` It is inside ${inside.block ? `the ${inside.name} block: detach it, or copy the block (edit_components copy), to change it` : `${inside.name}: change it on its main frame, and every page has it`}.` : ""}` });
  let lastHeading = 0, h1s = 0;
  const holes = new Set<string>();
  const visit = (l: Layer, path: string, bg: string, ink: string, hiddenBy: boolean) => {
    if (l.type === "use") {
      const ex = o.components ? expandUse(l, o.components) : null;
      if (!ex) { if (o.components) say("error", path, `there is no component "${l.component}". list_blocks names the blocks and this sheet's components.`); return; }
      if (!ex.wayKnown) say("warning", path, `${ex.def.name} has no way "${l.way}", so it is drawn ${ex.way}. Its ways: ${ex.def.ways.map((w) => w.name).join(", ")}.`);
      const known = new Set(slotsOf(ex.def).map((x) => x.name));
      for (const k of Object.keys(l.slots ?? {})) if (!known.has(k)) say("warning", path, `${ex.def.name} has no slot "${k}". Its slots: ${[...known].join(", ") || "none"}.`);
      if (!ex.root) {
        for (const n of new Set(ex.empty.values())) if (!(l.hidden || hiddenBy)) say("warning", path, `its slot "${n}" is empty: give it with {"op": "slots", "path": "${path}", "slots": {"${n}": "..."}}, or it is left out of the page.`, true);
        return;
      }
      for (const id of ex.empty.keys()) holes.add(id);
      if (!(l.hidden || hiddenBy)) for (const e of emptyOf(l, ex)) {
        const at = e.at ? `${path}/${e.at}` : path;
        say("warning", at, e.whole
          ? `the list "${e.slot}" has no items: one is drawn as dashed boxes here, and the list is left out of the page. Give them with {"op": "slots", "path": "${path}", "slots": {"${e.slot}": [...]}}.`
          : e.list ? `the slot "${e.slot}" of this item of "${e.list}" is empty: it is drawn as a dashed box here, and left out of the page. Give it in that item, with the slots op on "${path}".`
          : `the slot "${e.slot}" is empty: it is drawn as a dashed box here, and left out of the page. Give it with {"op": "slots", "path": "${path}", "slots": {"${e.slot}": "..."}}.`, true);
      }
      const was = inside;
      inside = { name: ex.def.name, block: /^block:/i.test(ex.def.id) };
      visit(ex.root, path, bg, ink, hiddenBy);
      inside = was;
      return;
    }
    const hidden = hiddenBy || l.hidden === true;
    if (holes.has(l.id)) return;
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
      const tag = textTag(l);
      const level = tag.startsWith("h") ? Number(tag.slice(1)) : 0;
      if (level) {
        if (level === 1) h1s++;
        if (lastHeading && level > lastHeading + 1) say("warning", path, `a heading of level ${level} after level ${lastHeading}: a level is skipped. Use ${TEXT_STYLE_NAMES.find((s) => TEXT_STYLES[s].tag === `h${lastHeading + 1}`)}, or keep its look and give it "level": ${lastHeading + 1}.`);
        if (!lastHeading && level > 1) say("warning", path, `the first heading on the page is level ${level}: start with h1 or display.`);
        lastHeading = level;
      }
      const phonePx = TEXT_STYLES[(l.at?.mobile?.style as TextStyle) ?? (l.at?.tablet?.style as TextStyle) ?? l.style].phone;
      if (phonePx < 16 && l.text.length > 140) say("warning", path, `${l.text.length} characters at ${phonePx}px reads small on a phone: use "body" for running text.`);
    }
    if (!hidden && l.type === "image" && !l.alt.trim()) {
      if (inside && l.slot) say("warning", path, `the picture has no alt text: give it with its picture, {"${l.slot}": {"src": "${l.src || "yarn:..."}", "alt": "what it shows"}}.`, true);
      else say("warning", path, "the picture has no alt text: say what it shows.");
    }
    if (!hidden && l.type === "button") {
      const variant = l.variant ?? "primary";
      if (!l.text.trim()) say("error", path, "the button has no words.");
      const size = (l.at?.mobile?.size as string) ?? l.size ?? "md";
      if (size === "sm" && variant !== "link") say("warning", path, "a small button is 36px tall; on a phone knitted makes it 44, the least a finger can press. Use md or lg to keep them the same.");
      // A button's words are 14 to 18px at weight 600: never large text, so they need 4.5 to 1.
      if (variant === "primary") {
        // Its words are the "on" colour of the primary, as the page's tokens make it: the brand's
        // text or background colour, whichever reads better on it. A button takes no colour of its own.
        const fill = colorFor(swatch, "primary"), on = onHex(swatch, "primary")!, r = contrastOf(on, fill);
        if (r < 4.5) {
          const fix = suggestPassing(fill, on, 4.5);
          say("error", path, `its words (${on}) on its primary fill (${fill}) are ${r.toFixed(1)} to 1, and they need 4.5. A button's words are the brand's text or background colour, whichever reads better on the primary, and neither reads on this one: ${fix && fix !== fill ? `a primary of ${fix} in the Swatch would read, ` : "change the primary in the Swatch, "}or make this button "secondary".`);
        }
      } else if (variant === "secondary" || variant === "ghost") {
        // Its words take the colour of what is round it; a ghost button lays 8% of that colour under them.
        if (here) {
          const under = variant === "ghost" ? mixHex(color, here, 0.08) : here;
          const r = contrastOf(color, under);
          if (r < 4.5) say("error", path, `its words (${color}) on ${under} are ${r.toFixed(1)} to 1, and they need 4.5. Change the fill behind it, or use a "primary" button here.`);
        } else say("warning", path, "it sits on a picture: check its words read, or put it on a fill.");
      } else if (here) {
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
