// Design sheets: a whole site's UI on one board, like a Figma file, in labelled sections
// (Foundations, Components, Pages) of frames. A frame is a screen or a piece of one, written
// as HTML and CSS at a device's width, and drawn with the project's Swatch through CSS
// variables, so a change to the brand restyles every frame at once. A section can be placed
// anywhere on the board; one not placed stands in a column under those that are.
//
// Browser-safe and pure: the board, the store, the engine and the model's tools all build a
// frame's page and apply changes through the same functions here.

import { readableOn } from "./contrast.ts";
import { compileLayers, editLayers, expandUse, fillComponent, findLayer, layersSize, LAYERS_LIMIT, LayerProblem, makeLayer, newPage, nextIdFrom, scalesCss, SCALE_TOKEN_NAMES, walkLayers, type ComponentDef, type ComponentPropDef, type FindComponent, type LayerDevice, type Layer, type LayerOp, type SlotValue, type UseLayer } from "./layers-pure.ts";
import { blocks, findBlock } from "./blocks.ts";
import { colorFor, fontFor } from "./tokens.ts";
import { COLOR_ROLES, SIZES, type Swatch } from "./types.ts";

export type DesignDevice = "desktop" | "tablet" | "mobile";
export const DESIGN_DEVICES: Record<DesignDevice, { name: string; width: number; height: number }> = {
  desktop: { name: "Desktop", width: 1440, height: 900 },
  tablet: { name: "Tablet", width: 834, height: 1194 },
  mobile: { name: "Mobile", width: 390, height: 844 },
};

/** The project's own things a sheet can hold beside its frames, drawn as they are now. */
export type PieceKind = "pattern" | "yarn" | "part";
export const PIECE_KINDS: PieceKind[] = ["pattern", "yarn", "part"];
export const PIECE_NAMES: Record<PieceKind, string> = { pattern: "Pattern", yarn: "Yarn", part: "Part" };
/**
 * Which of the project's things a piece is. A pattern can be shown at another of the sizes it
 * knits at (`size`, a SIZES name): laid out again there on the sheet, the pattern itself unchanged.
 */
export interface DesignPiece { kind: PieceKind; id: string; size?: string }
/** A piece as it is now: its own size, and whether it is still in the project. */
export interface PieceNow extends DesignPiece { w: number; h: number; gone?: boolean }

/** One screen, or one piece of a screen: a header, a card, the buttons. */
export interface DesignFrame {
  id: string;
  name: string;
  /** In CSS pixels: 1440 for a desktop screen, 390 for a phone. */
  width: number;
  /** Fixed, like one screen of a phone; absent, it is as tall as what is in it. */
  height?: number;
  html: string;
  css: string;
  /**
   * One of the project's patterns, Yarn pictures or parts in place of code: the thing itself,
   * drawn as it is now, so a change to it shows here. Its html and css are empty, it is drawn
   * `width` wide, and its height keeps the thing's shape. Its name is the thing's.
   */
  piece?: DesignPiece;
  /** What it is for, or what to do next with it. */
  note?: string;
  /** Who changed it last. Absent for a frame the sheet started with. */
  by?: "human" | "model";
  /**
   * The parts of its code that are still as the sheet started them: both for a starter frame
   * no one has changed, "css" when its HTML was rewritten over the starter's styles. Absent
   * once both are someone's own, and on a frame the sheet did not start with.
   */
  starter?: ("html" | "css")[];
  /**
   * A page made of layers (layers-pure.ts). Its html and css are written from them each time they
   * change, and kept beside them, so everything that draws a frame draws this one as it is.
   */
  layers?: Layer;
  /**
   * Another frame's page, shown at this one's width: its phone version, say. Its html and css are
   * that frame's, kept in step; the rules for a phone in them make it right at its width.
   */
  of?: string;
  /**
   * The main frame of one of the sheet's components (its id): one of its ways, drawn. Changing
   * this frame changes the component, and so every page that uses it.
   */
  component?: string;
  updatedAt: string;
}

/**
 * One of the sheet's own components: a part of pages, like the Header, kept on the sheet as its
 * main frames, a frame a way. A page places it as a layer (type "use") with its own slots, and is
 * drawn from it each time, so a change to a main frame reaches every page, on every tab, at once.
 */
export interface DesignComponent {
  id: string;
  /** Unique on the sheet. */
  name: string;
  /** Its ways (variants), each the frame that draws it: layers, or code. The first is the one a page gets unless it says. */
  ways: { name: string; frame: string }[];
  /** Choices a page makes, like Size: each option sets layer properties by path. */
  props?: ComponentPropDef[];
  note?: string;
  /** The block it was copied from, like block:hero. */
  from?: string;
  by?: "human" | "model";
  updatedAt: string;
}
export interface DesignSection {
  id: string;
  name: string;
  note?: string;
  /** Where its top left corner is on the board, in the frames' pixels. Absent, it stands in the column. */
  x?: number;
  y?: number;
  /** How wide it is: its frames wrap into rows to fit. Absent, they stand in one row. */
  width?: number;
  /** The tab it is on. Absent in a sheet kept before tabs: the first tab. */
  tab?: string;
  frames: DesignFrame[];
}

// ── tabs and labels ───────────────────────────────────────────────────────────
// A sheet is a workbook of tabs, each a board of its own, like Excel's sheets. Labels are words
// placed on a tab: a Title naming an area, a Note, a Callout pointing at a frame, or a Status
// chip (Draft, In review, Approved). Each is drawn in a label style, designed once on the sheet
// and reused, so changing a style changes every label in it.

/** The colours a label or a tab can be: fixed, readable on the board in Day and Night alike. */
export const LABEL_COLORS = {
  none: { name: "None", fill: "transparent", ink: null },
  dark: { name: "Dark", fill: "#2a231c", ink: "#f6f3ef" },
  grey: { name: "Grey", fill: "#e3ddd4", ink: "#2a231c" },
  yellow: { name: "Yellow", fill: "#f2d675", ink: "#2a231c" },
  orange: { name: "Orange", fill: "#a35200", ink: "#ffffff" },
  red: { name: "Red", fill: "#c8281a", ink: "#ffffff" },
  green: { name: "Green", fill: "#0f7a4a", ink: "#ffffff" },
  blue: { name: "Blue", fill: "#1f5fd1", ink: "#ffffff" },
  purple: { name: "Purple", fill: "#7a3fc4", ink: "#ffffff" },
} as const satisfies Record<string, { name: string; fill: string; ink: string | null }>;
export type LabelColor = keyof typeof LABEL_COLORS;
export const LABEL_COLOR_NAMES = Object.keys(LABEL_COLORS) as LabelColor[];
/** A tab's colour: a stripe under its name. */
export type TabColor = Exclude<LabelColor, "none" | "dark">;
export const TAB_COLORS = LABEL_COLOR_NAMES.filter((c): c is TabColor => c !== "none" && c !== "dark");

export interface DesignTab { id: string; name: string; color?: TabColor }

export type LabelKind = "title" | "note" | "callout" | "status";
export const LABEL_KINDS: LabelKind[] = ["title", "note", "callout", "status"];
export type LabelSize = "s" | "m" | "l" | "xl";
export const LABEL_SIZES: Record<LabelSize, number> = { s: 32, m: 44, l: 64, xl: 120 };
export type LabelShape = "plain" | "pill" | "card" | "sticky";
export const LABEL_SHAPES: LabelShape[] = ["plain", "pill", "card", "sticky"];
export const LABEL_ICONS = ["pen", "flag", "check", "alert", "star", "message", "clock", "eye"] as const;
export type LabelIcon = (typeof LABEL_ICONS)[number];
export interface LabelStatus { name: string; color: LabelColor }
/** How a kind of label looks: every label made from it is drawn so. */
export interface LabelStyle {
  id: string; name: string; kind: LabelKind;
  fill: LabelColor; size: LabelSize; shape: LabelShape; icon?: LabelIcon;
  /** A status style's statuses, in order: what a click on one moves to next. */
  statuses?: LabelStatus[];
  /** One of the four every sheet has: it can be changed, not deleted. */
  builtin?: boolean;
}
/** What a label is attached to: it moves with it, and a Callout points at it. */
export type LabelOn = { frame: string; section?: undefined } | { section: string; frame?: undefined };
export interface DesignLabel {
  id: string;
  tab: string;
  /** Not attached: its top left on the board. Attached: from the top left of what it is on. */
  x: number;
  y: number;
  /** How wide its words wrap, in the board's pixels. Absent, its style's width. */
  width?: number;
  text: string;
  /** Its LabelStyle's id. */
  style: string;
  /** A status label's status: one of its style's. */
  status?: string;
  on?: LabelOn;
  /** A Callout on a frame: the spot in the frame it points at, in the frame's pixels. Absent, it points at the frame's side. */
  point?: { x: number; y: number };
  /** Who changed it last. Absent for a label the sheet started with. */
  by?: "human" | "model";
  updatedAt: string;
}

/** The label styles every sheet has. A sheet keeps its own copy of each, as changed there. */
export const BUILTIN_LABEL_STYLES: LabelStyle[] = [
  { id: "title", name: "Title", kind: "title", fill: "none", size: "xl", shape: "plain", builtin: true },
  { id: "note", name: "Note", kind: "note", fill: "yellow", size: "m", shape: "sticky", builtin: true },
  { id: "callout", name: "Callout", kind: "callout", fill: "dark", size: "m", shape: "card", builtin: true },
  { id: "status", name: "Status", kind: "status", fill: "grey", size: "s", shape: "pill", builtin: true,
    statuses: [{ name: "Draft", color: "grey" }, { name: "In review", color: "orange" }, { name: "Approved", color: "green" }] },
];

export interface Design {
  id: string;
  projectId: string;
  name: string;
  /** At least one. A sheet kept before tabs reads as one, "Sheet 1". */
  tabs: DesignTab[];
  sections: DesignSection[];
  labels: DesignLabel[];
  labelStyles: LabelStyle[];
  /** The sheet's own components, shared by every tab. */
  components: DesignComponent[];
  version: number;
  /** Whether Undo has a version to go back to. */
  canUndo: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  /** Set on a sheet made as a draft: out of the project's Designs until it is committed. */
  draft: DesignDraft | null;
}
/**
 * A draft sheet, made for a proposal (by Mothership, say): `owner` made it, `label` says what for.
 * Committed, its tabs went into `committedInto` (its own id when it became a sheet of its own),
 * `frames` mapping each of its frames to its copy there. Discarded, it waits in the Trash.
 */
export interface DesignDraft {
  label: string;
  owner: string;
  createdAt: string;
  committedInto?: string;
  committedAt?: string;
  frames?: Record<string, string>;
  discardedAt?: string;
}
/** A draft not yet committed or discarded. */
export const isOpenDraft = (d: Pick<Design, "draft">) => !!d.draft && !d.draft.committedAt && !d.draft.discardedAt;

// A sheet takes as many sections and frames as it is given: the board loads only what is seen.
/**
 * A frame without its code, as the board lays it out and loads it: `code` names its code (a
 * hash of it), `chars` is how long it is, and `measured` is how tall it was last drawn, when it
 * is as tall as what is in it and nothing has changed since.
 */
/** `layered`: a page made of layers, whose layers come with its code. */
export type FrameMeta = Omit<DesignFrame, "html" | "css" | "piece" | "layers"> & { code: string; chars: number; measured?: number; piece?: PieceNow; layered?: boolean };
export type SectionMeta = Omit<DesignSection, "frames"> & { frames: FrameMeta[] };
/** A sheet without its frames' code: what the board needs to lay it out, a small part of the whole. */
export interface DesignMeta extends Omit<Design, "sections"> {
  sections: SectionMeta[];
  /** What names how the sheet's pieces look now: it changes when one of their things does, though the sheet has not. Empty without pieces. */
  pieces?: string;
}
export interface FrameCode { code: string; html: string; css: string; layers?: Layer }
/** A frame as drawn: its code at its size. A height measured for it is kept under this. */
export const frameRev = (f: Pick<FrameMeta, "code" | "width" | "height">) => `${f.code}-${f.width}${f.height ? `x${f.height}` : ""}`;

export const DESIGN_LIMITS = { html: 200_000, css: 100_000, minWidth: 240, maxWidth: 3840, minHeight: 160, maxHeight: 20_000, far: 1_000_000 };

/** The device a width is, if it is one of them. */
export function deviceOf(width: number): DesignDevice | null {
  return (Object.keys(DESIGN_DEVICES) as DesignDevice[]).find((d) => DESIGN_DEVICES[d].width === width) ?? null;
}
/** "Desktop 1440", "Mobile 390", or "1200 wide"; a piece by what it is and its own size, "Pattern 1080 x 1350". */
export function frameSize(f: Pick<DesignFrame, "width" | "height"> & { piece?: DesignPiece & { w?: number; h?: number } }): string {
  if (f.piece) return `${PIECE_NAMES[f.piece.kind] ?? "Piece"}${f.piece.w && f.piece.h ? ` ${f.piece.w} x ${f.piece.h}` : ""}`;
  const d = deviceOf(f.width);
  return `${d ? `${DESIGN_DEVICES[d].name} ${f.width}` : `${f.width} wide`}${f.height ? ` x ${f.height}` : ""}`;
}

// ── what a frame's code may do ────────────────────────────────────────────────
// A design is a picture of a site, drawn the same way every time and on any computer: no
// scripts, and nothing from the web. Forms and links are fine; they go nowhere here.
export interface DesignLint { level: "error" | "warning"; message: string }
// Each rule says what it found, by name: "<meta> is not allowed" can be fixed, "that element is not" cannot.
const cut = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n)}...` : s);
const RULES: [RegExp, "error" | "warning", (m: RegExpExecArray) => string][] = [
  [/<\s*script\b/i, "error", () => "<script> does not run in a design. Show each state as a frame of its own: the menu open, the menu closed."],
  [/\s(on[a-z]+)\s*=/i, "error", (m) => `${m[1]}= (an event handler) does nothing in a design. Show each state as a frame of its own.`],
  [/javascript:/i, "error", () => "javascript: links are not allowed in a design."],
  [/<\s*(iframe|object|embed|link|meta|base|frame|frameset|html|head|body)\b/i, "error", (m) => `<${m[1].toLowerCase()}> is not allowed in a frame. A frame's html is only what goes inside <body>, and its styles go in css. Fonts come from the Swatch, and pictures from Yarn as yarn:<id>.`],
  [/@import\b[^;]*/i, "error", (m) => `${cut(m[0])} is not allowed in a design. Fonts come from the Swatch: var(--font-display) and var(--font-body).`],
  [/\b(src|srcset|poster|data|background)\s*=\s*["']?\s*((?:https?:)?\/\/[^\s"'>]*)/i, "error", (m) => `${m[1]}="${cut(m[2])}" loads from the web, and a design cannot. Add the picture to Yarn and use yarn:<id> instead.`],
  [/url\(\s*["']?\s*((?:https?:)?\/\/[^\s"')]*)/i, "error", (m) => `url(${cut(m[1])}) loads from the web, and a design cannot. Add the picture to Yarn and use url(yarn:<id>) instead.`],
];

// ── a whole page, taken as given ──────────────────────────────────────────────
// Most HTML a model has seen is a whole document, so that is what many write: <!doctype>,
// <head> with <meta>, <title> and a <style>, then <body>. A frame is only the body and its CSS,
// so a whole document is taken apart for it, and the answer says what was done, rather than
// refused for an element it never names.
const WHOLE = /<!doctype\b|<\s*html\b|<\s*head\b|<\s*body\b/i;
/** A whole HTML document made into a frame's html and css, with notes on what was moved and dropped. Anything else comes back as it was. */
export function takeDocument(html: string, css: string | undefined): { html: string; css: string | undefined; notes: string[] } {
  if (!WHOLE.test(html)) return { html, css, notes: [] };
  const notes: string[] = [];
  const styles: string[] = [];
  let h = html.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_, c: string) => { styles.push(c.trim()); return ""; });
  const body = /<body\b[^>]*>([\s\S]*?)(?:<\/body\s*>|$)/i.exec(h);
  const dropped = new Set<string>();
  const head = /<head\b[^>]*>([\s\S]*?)<\/head\s*>/i.exec(h)?.[1] ?? "";
  for (const t of head.matchAll(/<\s*([a-z]+)/gi)) dropped.add(t[1].toLowerCase());
  h = body ? body[1] : h.replace(/<head\b[\s\S]*?<\/head\s*>/i, "");
  h = h.replace(/<!doctype[^>]*>/gi, "").replace(/<\/?\s*(html|head|body)\b[^>]*>/gi, "");
  // What can stand outside <head> but has no place in a frame.
  // (Not <title>: inside an <svg> it names the drawing.)
  h = h.replace(/<\s*(meta|base|link)\b[^>]*>/gi, (_, t: string) => { dropped.add(t.toLowerCase()); return ""; });
  let scripts = 0;
  h = h.replace(/<script\b[\s\S]*?(?:<\/script\s*>|$)/gi, () => { scripts++; return ""; });
  const fontLink = /fonts\.googleapis|fonts\.gstatic/i.test(head + html);
  notes.push(`Taken as a whole page: kept what was inside <body>${styles.length ? `, moved ${styles.length === 1 ? "its <style>" : `${styles.length} <style> blocks`} into css${css?.trim() ? ", ahead of the css you sent" : ""}` : ""}${dropped.size ? `, and left out ${[...dropped].filter((t) => t !== "style").map((t) => `<${t}>`).join(", ")}` : ""}. Next time send only the body as html and the styles as css.`);
  if (fontLink) notes.push("A font link was left out: fonts come from the Swatch, as var(--font-display) and var(--font-body).");
  if (scripts) notes.push(`${scripts === 1 ? "A <script> was" : `${scripts} <script> blocks were`} left out: scripts do not run in a design. Show each state as a frame of its own.`);
  const joined = [...styles, ...(css?.trim() ? [css.trim()] : [])].join("\n\n");
  return { html: h.trim(), css: joined || css, notes };
}
// ── which classes the CSS styles ──────────────────────────────────────────────
// A class in the HTML that no rule names is drawn as plain text and boxes: the commonest way
// a frame comes out unstyled, as when its HTML is rewritten and its old CSS kept.
const CLASS_ATTR = /\sclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
/** An opening tag, whose quoted values may hold a > (comments are taken out first). */
const OPEN_TAG = /<[a-zA-Z][^>"']*(?:(?:"[^"]*"|'[^']*')[^>"']*)*>/g;
/**
 * The classes an HTML fragment's tags use, in order, once each. Only in tags: words that read
 * like code, as `&lt;p class="x"&gt;` shown in a frame, name no class.
 */
export function classesInHtml(html: string): string[] {
  const out = new Set<string>();
  for (const tag of html.replace(/<!--[\s\S]*?-->/g, "").match(OPEN_TAG) ?? [])
    for (const m of tag.matchAll(CLASS_ATTR)) for (const c of (m[1] ?? m[2] ?? m[3] ?? "").split(/\s+/)) if (c) out.add(c);
  return [...out];
}
/** The classes a stylesheet's selectors name, or null when it picks classes some other way ([class...]) and so cannot be told. */
export function classesInCss(css: string): Set<string> | null {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
  const out = new Set<string>();
  // A selector is what stands before a {; a declaration block holds no {, so it is never read as one.
  for (const m of text.matchAll(/([^{}]*)\{/g)) {
    const sel = m[1];
    if (/^\s*@/.test(sel)) continue;
    if (/\[\s*class\b/i.test(sel)) return null;
    for (const c of sel.matchAll(/\.((?:\\.|[_a-zA-Z\u00a0-\uffff-])(?:\\.|[\w\u00a0-\uffff-])*)/g)) out.add(c[1].replace(/\\(.)/g, "$1"));
  }
  return out;
}
/** The classes in the HTML that no rule in the CSS names. */
export function unstyledClasses(html: string, css: string): string[] {
  const styled = classesInCss(css);
  return styled ? classesInHtml(html).filter((c) => !styled.has(c)) : [];
}
const listed = (xs: string[], n = 12) => (xs.length > n ? `${xs.slice(0, n).join(", ")} and ${xs.length - n} more` : xs.join(", "));

export function lintDesignCode(html: string, css: string): DesignLint[] {
  const text = `${html}\n${css}`;
  const out: DesignLint[] = RULES.flatMap(([re, level, say]) => { const m = re.exec(text); return m ? [{ level, message: say(m) }] : []; });
  const bare = unstyledClasses(html, css);
  if (bare.length) out.push({ level: "warning", message: `No CSS rule names ${bare.length === 1 ? "the class" : "the classes"} ${listed(bare)}, so ${bare.length === 1 ? "it is" : "they are"} drawn unstyled. Style ${bare.length === 1 ? "it" : "them"} in css.` });
  const imgs = html.match(/<img\b[^>]*>/gi) ?? [];
  if (imgs.some((t) => !/\balt\s*=/.test(t))) out.push({ level: "warning", message: "A picture has no alt text. Say what it shows, or alt=\"\" when it is only decoration." });
  if (html.length > DESIGN_LIMITS.html) out.push({ level: "error", message: `The HTML is ${Math.round(html.length / 1000)} KB. Keep a frame under ${DESIGN_LIMITS.html / 1000} KB: split it into frames.` });
  if (css.length > DESIGN_LIMITS.css) out.push({ level: "error", message: `The CSS is ${Math.round(css.length / 1000)} KB. Keep it under ${DESIGN_LIMITS.css / 1000} KB.` });
  return out;
}

// ── the brand, as CSS variables ───────────────────────────────────────────────
const quote = (f: string) => `"${f.replace(/"/g, "")}"`;
/** The Swatch as CSS variables: what every frame draws with, so the brand can change under it. */
export function tokensCss(swatch: Swatch): string {
  const text = colorFor(swatch, "text");
  const bg = colorFor(swatch, "background");
  const colors = COLOR_ROLES.map((r) => `--color-${r}:${colorFor(swatch, r)};`).join("");
  const on = (["primary", "secondary", "accent", "neutral"] as const).map((r) => `--color-on-${r}:${readableOn(colorFor(swatch, r), text, bg)};`).join("");
  const radius = Math.max(0, Math.min(48, Math.round((swatch.rules?.cornerRadius ?? 0.012) * 1080)));
  return `:root{${colors}${on}--font-display:${quote(fontFor(swatch, "display"))},system-ui,sans-serif;--font-body:${quote(fontFor(swatch, "body"))},system-ui,sans-serif;--font-mono:${quote(fontFor(swatch, "mono"))},ui-monospace,monospace;--radius:${radius}px;--radius-sm:${Math.round(radius / 2)}px;--radius-lg:${radius * 2}px}${scalesCss()}`;
}
/** The variables, as a model or a person reads them. */
export const TOKEN_NAMES = [
  ...COLOR_ROLES.map((r) => `--color-${r}`), "--color-on-primary", "--color-on-secondary", "--color-on-accent", "--color-on-neutral",
  "--font-display", "--font-body", "--font-mono", "--radius", "--radius-sm", "--radius-lg", ...SCALE_TOKEN_NAMES,
];

// ── a frame as a page ─────────────────────────────────────────────────────────
const YARN_REF = /yarn:(logo|yn_[0-9A-Z]{20})/g;
/** The Yarn a frame's code uses, by id, and whether it asks for the logo. */
export function yarnIn(html: string, css: string): string[] {
  return [...new Set([...`${html}\n${css}`.matchAll(YARN_REF)].map((m) => m[1]))];
}
/** What stands in for a picture that is not in Yarn any more. */
const MISSING = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#d8d2c8"/><path d="M150 190l40-50 30 35 20-20 40 35z" fill="#b0a798"/></svg>')}`;

export interface FrameCtx {
  swatch: Swatch;
  /** Where a Yarn file is, for this page: a URL in the studio, a file in a render, a path in a download. */
  yarnUrl: (id: string) => string | undefined;
  /** @font-face rules, or a stylesheet that has them. */
  fontFaces?: string;
  fontsHref?: string;
  /** A stylesheet with the tokens, in place of putting them in the page. */
  tokensHref?: string;
  /** As wide as the window it is opened in, not the frame's width: a page made of layers fits any. */
  fluid?: boolean;
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** A frame as a whole page, at its width: the brand's tokens and fonts, then its own code. */
export function framePage(f: Pick<DesignFrame, "name" | "width" | "height" | "html" | "css">, ctx: FrameCtx): string {
  const logo = ctx.swatch.logos.find((l) => l.use === "full")?.yarnId ?? ctx.swatch.logos[0]?.yarnId;
  const withYarn = (s: string) => s.replace(YARN_REF, (_, id: string) => (id === "logo" ? (logo && ctx.yarnUrl(logo)) : ctx.yarnUrl(id)) ?? MISSING);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=${ctx.fluid ? "device-width" : f.width}">
<title>${esc(f.name)}</title>
${ctx.fontsHref ? `<link rel="stylesheet" href="${esc(ctx.fontsHref)}">` : ""}${ctx.tokensHref ? `<link rel="stylesheet" href="${esc(ctx.tokensHref)}">` : ""}
<style>${ctx.fontFaces ?? ""}
${ctx.tokensHref ? "" : tokensCss(ctx.swatch)}
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0${ctx.fluid ? "" : `;width:${f.width}px${f.height ? `;height:${f.height}px` : ""}`}}
body{background:var(--color-background);color:var(--color-text);font-family:var(--font-body);line-height:1.5;-webkit-font-smoothing:antialiased;overflow:hidden}
img,svg,video{max-width:100%;display:block}
</style>
<style>${withYarn(f.css)}</style>
<style>*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent}</style>
</head><body>
${withYarn(f.html)}
</body></html>`;
}

// ── a sheet's parts, as kept ──────────────────────────────────────────────────
/** A sheet's tabs, sections, labels and label styles: what is kept, and what changes take. */
export interface SheetData { name: string; tabs: DesignTab[]; sections: DesignSection[]; labels: DesignLabel[]; labelStyles: LabelStyle[]; components: DesignComponent[] }
type SheetIn = { name: string; sections: DesignSection[]; tabs?: DesignTab[]; labels?: DesignLabel[]; labelStyles?: LabelStyle[]; components?: DesignComponent[] };

/**
 * A sheet as it is read: a sheet kept before tabs is one tab, "Sheet 1", and every section says
 * which tab it is on; the four built-in label styles are there as the sheet last changed them.
 */
export function sheetOf(d: SheetIn): SheetData {
  const tabs = d.tabs?.length ? d.tabs : [{ id: "t1", name: "Sheet 1" }];
  const tabIds = new Set(tabs.map((t) => t.id));
  const sections = d.sections.map((s) => (s.tab && tabIds.has(s.tab) ? s : { ...s, tab: tabs[0].id }));
  const kept = d.labelStyles ?? [];
  const labelStyles = [...BUILTIN_LABEL_STYLES.map((b) => kept.find((s) => s.id === b.id) ?? b), ...kept.filter((s) => !BUILTIN_LABEL_STYLES.some((b) => b.id === s.id))];
  const labels = (d.labels ?? []).filter((l) => tabIds.has(l.tab));
  return { name: d.name, tabs, sections, labels, labelStyles, components: d.components ?? [] };
}

/**
 * The components a sheet's pages can use, by what they call them: a block (block:hero, drawn from
 * blocks.ts), or one of the sheet's own by id or name, drawn from its main frames as they are now.
 */
export function componentFinder(sections: DesignSection[], components: DesignComponent[]): FindComponent {
  const frames = new Map(sections.flatMap((s) => s.frames).map((f) => [f.id, f]));
  const defs = new Map<string, ComponentDef>();
  const defOf = (c: DesignComponent): ComponentDef => {
    let d = defs.get(c.id);
    if (!d) {
      const ways = c.ways.flatMap((w) => {
        const f = frames.get(w.frame);
        if (!f || f.piece) return [];
        return [f.layers ? { name: w.name, layers: f.layers } : { name: w.name, html: f.html, css: f.css }];
      });
      d = { id: c.id, name: c.name, ways, props: c.props };
      defs.set(c.id, d);
    }
    return d;
  };
  return (ref) => {
    const r = String(ref ?? "").trim();
    if (/^block:/i.test(r)) return findBlock(r);
    const c = components.find((x) => x.id === r) ?? components.find((x) => norm(x.name) === norm(r));
    return c ? defOf(c) : null;
  };
}
/**
 * A page's layers with every component of its own sheet made plain layers (blocks stay placed):
 * for a page copied to another sheet, which has not got those components.
 */
export function detachOwn(root: Layer, find: FindComponent): Layer {
  let page = root;
  for (let round = 0; round < 8; round++) {
    const own = usesIn(page).filter((u) => !/^block:/i.test(u.component));
    if (!own.length) return page;
    const ops: LayerOp[] = [];
    for (const u of own) {
      // A code component has no layers to give, so it is not copied.
      if (expandUse(u, find)?.root) ops.push({ op: "detach", path: `#${u.id}` });
      else ops.push({ op: "remove", path: `#${u.id}` });
    }
    try { page = editLayers(page, ops, { components: find }).root; } catch { return page; }
  }
  return page;
}
/** Every layer that places a component, in a page's layers. */
export function usesIn(root: Layer): UseLayer[] {
  const out: UseLayer[] = [];
  walkLayers(root, (l) => { if (l.type === "use") out.push(l); });
  return out;
}
/** A tab's sections, in order. */
export const sectionsOn = <S extends Pick<DesignSection, "tab">>(sections: S[], tab: string) => sections.filter((s) => s.tab === tab);

/** A label's style, or the built-in one of its kind when it is not there. */
export function styleOf(styles: LabelStyle[], id: string): LabelStyle {
  return styles.find((s) => s.id === id) ?? styles.find((s) => s.id === "note") ?? BUILTIN_LABEL_STYLES[1];
}

// ── review, one at a time ─────────────────────────────────────────────────────
// A status chip on a frame or a section that asks the person to look (In review, Waiting on
// you) puts it in Review: the board goes to each in turn, with Back and Next.

/** A status that asks the person to look at what it is on. */
export const asksForReview = (status: string | undefined) => !!status && /review|waiting|on you|to check|feedback/i.test(status);

export interface ReviewStop {
  /** The status label. */
  label: string;
  tab: string;
  section: string;
  /** Absent for a chip on the section itself. */
  frame?: string;
  /** The frame's name, or the section's. */
  name: string;
  /** The section a frame is in; absent for a section. */
  in?: string;
  status: string;
}

/**
 * Every frame and section whose status chip asks for review, in the order a reader meets them:
 * tab by tab, section by section, a section's own chip before its frames'.
 */
export function reviewStops(d: { tabs: DesignTab[]; sections: (Pick<DesignSection, "id" | "name" | "tab"> & { frames: { id: string; name: string }[] })[]; labels: DesignLabel[]; labelStyles: LabelStyle[] }): ReviewStop[] {
  const on = new Map<string, { label: DesignLabel; status: string }[]>();
  for (const l of d.labels) {
    if (!l.on) continue;
    const st = styleOf(d.labelStyles, l.style);
    if (st.kind !== "status") continue;
    const status = l.status ?? st.statuses?.[0]?.name;
    if (!asksForReview(status)) continue;
    const key = l.on.frame ? `f:${l.on.frame}` : `s:${l.on.section}`;
    on.set(key, [...(on.get(key) ?? []), { label: l, status: status! }]);
  }
  const out: ReviewStop[] = [];
  const first = d.tabs[0]?.id;
  for (const t of d.tabs) {
    for (const s of d.sections.filter((x) => (x.tab ?? first) === t.id)) {
      for (const c of on.get(`s:${s.id}`) ?? []) out.push({ label: c.label.id, tab: t.id, section: s.id, name: s.name, status: c.status });
      for (const f of s.frames) for (const c of on.get(`f:${f.id}`) ?? []) out.push({ label: c.label.id, tab: t.id, section: s.id, frame: f.id, name: f.name, in: s.name, status: c.status });
    }
  }
  return out;
}

/** The status a click on a status label moves it to: the next of its style's, round to the first. */
export function nextStatus(style: LabelStyle, status: string | undefined): string | null {
  const list = style.statuses ?? [];
  if (list.length < 2) return null;
  return list[(list.findIndex((x) => x.name === status) + 1) % list.length]!.name;
}
/** The colours a label is drawn in: a status label in its status's colour. `ink` null: the board's own ink. */
export function labelColors(style: LabelStyle, status?: string): { fill: string; ink: string | null; color: LabelColor } {
  const st = style.kind === "status" ? style.statuses?.find((x) => x.name === status) ?? style.statuses?.[0] : undefined;
  const color = st?.color ?? style.fill;
  const c = LABEL_COLORS[color] ?? LABEL_COLORS.none;
  return { fill: c.fill, ink: c.ink, color };
}
/** How wide a label's words wrap by default, in the board's pixels: null for one line. */
const LABEL_WIDTH: Record<LabelKind, number | null> = { title: null, note: 520, callout: 560, status: null };
/**
 * How a label is drawn, in the board's pixels: the studio's board and the sheet's pictures both
 * draw from this, so a change to its style shows the same in each.
 */
export function labelLook(style: LabelStyle, status?: string) {
  const font = LABEL_SIZES[style.size] ?? LABEL_SIZES.m;
  const { fill, ink, color } = labelColors(style, status);
  const pad = style.shape === "plain" ? [0, 0] : style.shape === "pill" ? [0.28, 0.75] : [0.6, 0.75];
  return {
    kind: style.kind, shape: style.shape, icon: style.icon ?? null, color, fill, ink, font,
    weight: style.kind === "title" ? 700 : style.kind === "status" ? 600 : 500,
    lineHeight: style.kind === "title" ? 1.1 : 1.4,
    padY: Math.round(pad[0] * font), padX: Math.round(pad[1] * font),
    radius: style.shape === "pill" ? 999 : style.shape === "card" ? Math.round(font * 0.35) : style.shape === "sticky" ? Math.round(font * 0.12) : 0,
    shadow: style.shape === "sticky" || style.shape === "card",
    width: LABEL_WIDTH[style.kind],
  };
}
/** A label's words as drawn: a status label says its status. */
export const labelText = (l: Pick<DesignLabel, "text" | "status">, style: LabelStyle) => (style.kind === "status" ? l.status ?? style.statuses?.[0]?.name ?? "Status" : l.text);
/** A label's size, near enough, for a board laid out before it is drawn: the board itself measures it. */
export function labelSize(l: Pick<DesignLabel, "text" | "status" | "width">, style: LabelStyle): { w: number; h: number } {
  const k = labelLook(style, l.status);
  const words = labelText(l, style) || " ";
  const charW = k.font * 0.56;
  const longest = Math.max(...words.split("\n").map((x) => x.length)) * charW;
  const inner = l.width ?? k.width ?? Math.min(longest, 1800);
  const lines = words.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil((line.length * charW) / Math.max(charW, inner))), 0);
  return { w: Math.round(Math.min(inner, Math.max(longest, charW)) + 2 * k.padX + (k.icon ? k.font * 1.3 : 0)), h: Math.round(lines * k.font * k.lineHeight + 2 * k.padY) };
}

/** Where a label is drawn on its tab's laid-out board, and for a Callout what it points at. A status on a frame or a section is a chip by its name instead. */
export interface LaidLabel {
  id: string; x: number; y: number; w: number; h: number;
  /** A Callout's: the box of what it is on. */
  to: { x: number; y: number; w: number; h: number } | null;
  /** A Callout's that points at a spot: the spot, on the board. */
  point?: { x: number; y: number };
  /** An attached Callout's: the margin it is in. */
  side?: "left" | "right";
  chip: { frame?: string; section?: string } | null;
}
/**
 * Each of a tab's labels where it goes: placed ones where they are, attached ones from what they
 * are on, and an attached Callout in its section's margin, clear of the frames and of the others.
 */
export function layoutLabels(labels: DesignLabel[], styles: LabelStyle[], lay: BoardLayout, size: (l: DesignLabel, st: LabelStyle) => { w: number; h: number } = labelSize): LaidLabel[] {
  const sec = new Map(lay.sections.map((s) => [s.id, s] as const));
  const secOf = new Map(lay.sections.flatMap((s) => s.frames.map((f) => [f.id, s] as const)));
  const frm = new Map(lay.sections.flatMap((s) => s.frames.map((f) => [f.id, f] as const)));
  const railed = new Map<string, InRail>();
  for (const s of lay.sections) {
    const frames = s.frames.map((f) => ({ ...f, x: f.x - s.x, y: f.y - s.y }));
    for (const [id, r] of stackRails({ id: s.id, w: s.w, frames }, { labels, styles, size }).at) railed.set(id, r);
  }
  const out: LaidLabel[] = [];
  for (const l of labels) {
    const st = styleOf(styles, l.style);
    const target = l.on?.frame ? frm.get(l.on.frame) : l.on?.section ? sec.get(l.on.section) : undefined;
    if (l.on && !target) continue;
    if (st.kind === "status" && target) { out.push({ id: l.id, x: target.x, y: target.y, w: 0, h: 0, to: null, chip: l.on!.frame ? { frame: l.on!.frame } : { section: l.on!.section } }); continue; }
    const box = target ? { x: target.x, y: target.y, w: target.w, h: target.h } : null;
    const r = railed.get(l.id), s = l.on?.frame ? secOf.get(l.on.frame) : l.on?.section ? sec.get(l.on.section) : undefined;
    if (r && s && box) {
      const point = l.on?.frame && l.point ? { x: box.x + Math.min(Math.max(l.point.x, 0), box.w), y: box.y + Math.min(Math.max(l.point.y, 0), box.h) } : undefined;
      out.push({ id: l.id, x: r.side === "right" ? s.x + s.w + RAIL.gap : s.x - RAIL.gap - r.w, y: s.y + r.y, w: r.w, h: r.h, to: box, ...(point ? { point } : {}), side: r.side, chip: null });
      continue;
    }
    const { w, h } = size(l, st);
    out.push({ id: l.id, x: (box?.x ?? 0) + l.x, y: (box?.y ?? 0) + l.y, w, h, to: st.kind === "callout" ? box : null, chip: null });
  }
  return out;
}
/** The board's box with its labels in it too: what the fit, the map and a picture of the tab take in. */
export function withLabels(lay: BoardLayout, laid: LaidLabel[]): BoardLayout {
  const boxes = laid.filter((l) => !l.chip);
  if (!boxes.length) return lay;
  const all = [...(lay.sections.length ? [{ x: lay.x, y: lay.y, w: lay.w, h: lay.h }] : []), ...boxes];
  const x = Math.min(...all.map((b) => b.x)), y = Math.min(...all.map((b) => b.y));
  return { ...lay, x, y, w: Math.max(...all.map((b) => b.x + b.w)) - x, h: Math.max(...all.map((b) => b.y + b.h)) - y };
}
/** The point on a box's edge nearest a point outside it: where a Callout's arrow ends. */
export function edgePoint(b: { x: number; y: number; w: number; h: number }, px: number, py: number): { x: number; y: number } {
  const x = Math.min(Math.max(px, b.x), b.x + b.w), y = Math.min(Math.max(py, b.y), b.y + b.h);
  if (x !== px || y !== py) return { x, y };
  // Inside it: out to the nearest side.
  const d = [px - b.x, b.x + b.w - px, py - b.y, b.y + b.h - py], m = Math.min(...d);
  return m === d[0] ? { x: b.x, y: py } : m === d[1] ? { x: b.x + b.w, y: py } : m === d[2] ? { x: px, y: b.y } : { x: px, y: b.y + b.h };
}

// ── changes ───────────────────────────────────────────────────────────────────
/** A change to a sheet. Tabs, sections, frames, labels and label styles are named by id, or by name. */
export type DesignOp =
  | { op: "rename"; name: string }
  | { op: "addTab"; name: string; at?: number; color?: TabColor | null }
  | { op: "updateTab"; tab: string; name?: string; color?: TabColor | null }
  | { op: "moveTab"; tab: string; to: number }
  /** A copy of a tab, with copies of its sections, frames and labels, after it. */
  | { op: "duplicateTab"; tab: string; name?: string }
  /** With its sections, frames and labels. The last tab stays. */
  | { op: "removeTab"; tab: string }
  | { op: "addSection"; name: string; note?: string; at?: number; x?: number; y?: number; width?: number; tab?: string }
  | { op: "updateSection"; section: string; name?: string; note?: string; width?: number | null }
  /** `to` counts among the sections of its tab; `tab` moves it to another, at the end unless `to` says. */
  | { op: "moveSection"; section: string; to?: number; tab?: string }
  /** To a place on the board, its top left corner at x, y; null for both puts it back in the column. */
  | { op: "placeSection"; section: string; x: number | null; y: number | null }
  | { op: "removeSection"; section: string }
  /**
   * A section and its frames, copied: from this sheet, or from another of the project's
   * (`source`, which the store fills in from `from`). The copies get new ids.
   */
  | { op: "copySection"; section: string; from?: string; name?: string; at?: number; x?: number | null; y?: number | null; tab?: string; source?: DesignSection; sourceLabels?: DesignLabel[] }
  /** On a pattern placed on the sheet, `size` shows it at one of SIZES (null: its own). A frame changed by id stays in its section when none is given. */
  | { op: "setFrame"; section?: string; frameId?: string; name?: string; width?: number; height?: number | null; html?: string; css?: string; note?: string; at?: number; size?: string | null; asCode?: boolean }
  /**
   * A page made of layers, and (unless `phone` is false) its phone version beside it: a frame
   * that shows the same page at 390. `layers` are the page's top layers, short or whole.
   */
  | { op: "addPage"; section: string; name: string; layers?: unknown[]; blocks?: PageBlock[]; header?: boolean; width?: number; phone?: boolean; note?: string; at?: number }
  /** Edits to a page's layers, by path, all or none. On a linked frame they change its source's. */
  | { op: "editFrame"; frameId: string; ops: LayerOp[]; device?: LayerDevice }
  /**
   * A block copied into the sheet as a component of its own, to change: a main frame for each of
   * its ways (all, unless `ways` says), in the sheet's Components section unless `section` says.
   */
  | { op: "copyBlock"; block: string; name?: string; ways?: string[]; section?: string; tab?: string }
  /** A component of the sheet's own: layers (one way, or `ways`), or code with data-slot marks. */
  | { op: "addComponent"; name: string; layers?: unknown; ways?: { name: string; layers?: unknown; html?: string; css?: string }[]; html?: string; css?: string; props?: ComponentPropDef[]; note?: string; section?: string; tab?: string; width?: number }
  /**
   * A layer of a page made a component: its layers become the component's main frame, and a
   * placed component stands where it was, with the words and pictures of `slots` (paths inside it,
   * each made a slot named as its layer) given back to it, so the page looks as it did.
   */
  | { op: "makeComponent"; frameId: string; path: string; name: string; slots?: string[]; section?: string; tab?: string }
  /**
   * A component's name, note or choices; what it says on every page that does not say otherwise
   * (`slots`, filled into its main frames, or the one `way` names); and, for a code component, small changes to its code:
   * each `find` is there once in that way's html or css. `addWay` copies a way (the first, unless
   * `copy` says) into a new main frame; `removeWay` takes one away.
   */
  | { op: "updateComponent"; component: string; name?: string; note?: string | null; props?: ComponentPropDef[] | null; slots?: Record<string, unknown>; way?: string; replace?: { find: string; with: string; in?: "html" | "css"; way?: string }[]; addWay?: { name: string; copy?: string }; removeWay?: string }
  /** A component and its main frames, when no page uses it. */
  | { op: "removeComponent"; component: string }
  /** Another version of a frame's page, at another width (a phone's, 390, unless said), after it. */
  | { op: "addVersion"; frameId: string; width?: number; name?: string }
  /**
   * One of the project's patterns, Yarn pictures or videos, or parts, onto the sheet as it is. The
   * store fills in its name and its size from the thing itself; `width` draws it that wide instead.
   */
  | { op: "addPiece"; section: string; kind: PieceKind; id: string; name?: string; width?: number; height?: number; note?: string; at?: number; size?: string }
  | { op: "moveFrame"; frameId: string; section: string; at?: number }
  | { op: "duplicateFrame"; frameId: string; name?: string }
  | { op: "removeFrame"; frameId: string }
  /**
   * A label: on a tab at x, y, or attached to a frame or a section (`on`, or `frame` or `section`
   * for short) at x, y from its top left. A status label on a frame that has one in that style
   * already changes that one's status.
   */
  | { op: "addLabel"; text?: string; style?: string; status?: string; tab?: string; x?: number; y?: number; width?: number; on?: { frame?: string; section?: string }; frame?: string; section?: string; point?: { x: number; y: number } }
  /** `on` null lets it go, where it is unless x and y say; `tab` moves a label not attached to another tab. */
  | { op: "setLabel"; label: string; text?: string; style?: string; status?: string; x?: number; y?: number; width?: number | null; on?: { frame?: string; section?: string } | null; frame?: string; section?: string; tab?: string; point?: { x: number; y: number } | null }
  | { op: "removeLabel"; label: string }
  | { op: "addLabelStyle"; name: string; kind: LabelKind; fill?: LabelColor; size?: LabelSize; shape?: LabelShape; icon?: LabelIcon | null; statuses?: LabelStatus[] }
  /** A status given with `was` renames that status: its labels keep up. One left out moves its labels to the first. */
  | { op: "setLabelStyle"; labelStyle: string; name?: string; fill?: LabelColor; size?: LabelSize; shape?: LabelShape; icon?: LabelIcon | null; statuses?: (LabelStatus & { was?: string })[] }
  /** Its labels become the built-in style of their kind. */
  | { op: "removeLabelStyle"; labelStyle: string };

/** A change that cannot be made, in words for the person or the model who asked. */
export class DesignProblem extends Error {}

const cleanName = (s: unknown, what: string) => {
  const n = String(s ?? "").trim().replace(/\s+/g, " ");
  if (!n) throw new DesignProblem(`Give the ${what} a name.`);
  if (n.length > 80) throw new DesignProblem(`That ${what} name is too long. Keep it under 80 characters.`);
  return n;
};
const cleanNote = (s: unknown) => { const n = String(s ?? "").trim(); if (n.length > 1000) throw new DesignProblem("Keep a note under 1,000 characters."); return n || undefined; };
/** The next id with this prefix, one past the highest: "s4", "f12", "t3", "l7", "ls2". */
const nextId = (ids: string[], p: string) => `${p}${1 + Math.max(0, ...ids.map((i) => (i.startsWith(p) ? Number(i.slice(p.length)) || 0 : 0)))}`;
const newSectionId = (sections: DesignSection[]) => nextId(sections.map((s) => s.id), "s");
const newFrameId = (sections: DesignSection[]) => nextId(sections.flatMap((s) => s.frames.map((f) => f.id)), "f");
const place = <T,>(list: T[], item: T, at?: number) => { const i = at == null ? list.length : Math.max(0, Math.min(list.length, Math.round(at))); list.splice(i, 0, item); };
/** A section put among its tab's sections: before the `at`-th of them, or after the last. */
function placeOnTab(sections: DesignSection[], s: DesignSection, at?: number) {
  const same = sections.filter((x) => x.tab === s.tab);
  const i = at == null ? same.length : Math.max(0, Math.min(same.length, Math.round(at)));
  if (!same.length) sections.push(s);
  else if (i < same.length) sections.splice(sections.indexOf(same[i]), 0, s);
  else sections.splice(sections.indexOf(same[same.length - 1]) + 1, 0, s);
}
const norm = (s: unknown) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** The section an op names: by id, or by its name when only one section has it. */
export function findSection(sections: DesignSection[], ref: string, tabs?: DesignTab[]): DesignSection {
  const byId = sections.find((x) => x.id === ref);
  if (byId) return byId;
  const named = sections.filter((x) => norm(x.name) === norm(ref));
  const tabName = (s: DesignSection) => tabs?.find((t) => t.id === s.tab)?.name;
  if (named.length > 1) throw new DesignProblem(`More than one section is called "${ref}": ${named.map((x) => `${x.id}${tabName(x) ? ` on the tab ${tabName(x)}` : ""}`).join(", ")}. Give its id.`);
  if (named.length) return named[0];
  const many = tabs && tabs.length > 1;
  const list = many
    ? tabs.map((t) => `on ${t.name}: ${sections.filter((x) => x.tab === t.id).map((x) => `${x.name} (${x.id})`).join(", ") || "none"}`).join("; ")
    : sections.map((x) => `${x.name} (${x.id})`).join(", ") || "none yet";
  throw new DesignProblem(`There is no section "${ref}". The sections are ${list}.`);
}
/** Whether a problem is that a section of that name is not there, so a new one can be made for it. */
export const noSuchSection = (e: unknown) => e instanceof Error && e.message.startsWith("There is no section ");

/** The tab an op names: by id, or by its name. */
export function findTab(tabs: DesignTab[], ref: string): DesignTab {
  const t = tabs.find((x) => x.id === ref) ?? tabs.find((x) => norm(x.name) === norm(ref));
  if (!t) throw new DesignProblem(`There is no tab "${ref}". The tabs are ${tabs.map((x) => `${x.name} (${x.id})`).join(", ")}.`);
  return t;
}
/** A label style by id or name. */
export function findLabelStyle(styles: LabelStyle[], ref: string): LabelStyle {
  const s = styles.find((x) => x.id === ref) ?? styles.find((x) => norm(x.name) === norm(ref));
  if (!s) throw new DesignProblem(`There is no label style "${ref}". The styles are ${styles.map((x) => `${x.name} (${x.id}, ${x.kind})`).join(", ")}.`);
  return s;
}
/** A label by id, or by its words when only one label has them. */
function findLabel(labels: DesignLabel[], ref: string): DesignLabel {
  const l = labels.find((x) => x.id === ref);
  if (l) return l;
  const named = labels.filter((x) => x.text && norm(x.text) === norm(ref));
  if (named.length === 1) return named[0];
  throw new DesignProblem(named.length > 1 ? `More than one label says "${ref}". Give its id.` : `There is no label "${ref}" on this sheet.${labels.length ? ` Its labels: ${labels.slice(0, 20).map((x) => `${x.id}${x.text ? ` "${cut(x.text, 30)}"` : x.status ? ` (${x.status})` : ""}`).join(", ")}${labels.length > 20 ? ` and ${labels.length - 20} more` : ""}.` : " It has none yet."}`);
}
const LIMITS = { tabs: 50, labels: 2000, styles: 40, statuses: 12, text: 2000 };
/** A frame by its id, or by its name when only one frame has it; not there, the answer lists the frames. */
function findFrame(sections: DesignSection[], id: string): { section: DesignSection; frame: DesignFrame; index: number } {
  for (const section of sections) {
    const index = section.frames.findIndex((f) => f.id === id);
    if (index >= 0) return { section, frame: section.frames[index], index };
  }
  const all = sections.flatMap((section) => section.frames.map((frame, index) => ({ section, frame, index })));
  const want = String(id ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  const named = all.filter(({ frame }) => frame.name.trim().replace(/\s+/g, " ").toLowerCase() === want);
  if (named.length === 1) return named[0];
  if (named.length > 1) throw new DesignProblem(`More than one frame is called "${id}": ${named.map(({ frame, section }) => `${frame.id} in ${section.name}`).join(", ")}. Give its id.`);
  const shown = all.slice(0, 20).map(({ frame }) => `${frame.name} (${frame.id})`);
  throw new DesignProblem(`There is no frame "${id}" in this design. ${all.length ? `Its frames: ${shown.join(", ")}${all.length > shown.length ? ` and ${all.length - shown.length} more` : ""}.` : "It has no frames yet."}`);
}
function cleanSize(width: unknown, height: unknown): { width?: number; height?: number | null } {
  const out: { width?: number; height?: number | null } = {};
  if (width !== undefined) {
    const w = Math.round(Number(width));
    if (!(w >= DESIGN_LIMITS.minWidth && w <= DESIGN_LIMITS.maxWidth)) throw new DesignProblem(`A frame is ${DESIGN_LIMITS.minWidth} to ${DESIGN_LIMITS.maxWidth} pixels wide: 1440 for desktop, 834 for a tablet, 390 for a phone.`);
    out.width = w;
  }
  if (height === null) out.height = null;
  else if (height !== undefined) {
    const h = Math.round(Number(height));
    if (!(h >= DESIGN_LIMITS.minHeight && h <= DESIGN_LIMITS.maxHeight)) throw new DesignProblem(`A fixed height is ${DESIGN_LIMITS.minHeight} to ${DESIGN_LIMITS.maxHeight} pixels. Leave it out for a frame as tall as what is in it.`);
    out.height = h;
  }
  return out;
}

/** A place on the board, in whole pixels. */
function cleanAt(v: unknown, what: string, whose = "section's"): number {
  const n = Math.round(Number(v));
  if (v === null || v === undefined || v === "" || !Number.isFinite(n) || Math.abs(n) > DESIGN_LIMITS.far) throw new DesignProblem(`Give the ${whose} ${what} on the board, in pixels: a number from -${DESIGN_LIMITS.far.toLocaleString("en")} to ${DESIGN_LIMITS.far.toLocaleString("en")}.`);
  return n;
}
/** The spot in a frame a Callout points at, in the frame's pixels. */
function cleanPoint(v: unknown): { x: number; y: number } {
  const p = v as { x?: unknown; y?: unknown } | null;
  const x = Math.round(Number(p?.x)), y = Math.round(Number(p?.y));
  if (!p || typeof p !== "object" || p.x == null || p.y == null || !(x >= 0 && x <= 100_000) || !(y >= 0 && y <= 100_000)) throw new DesignProblem("Give the spot a Callout points at as { x, y }, in its frame's pixels from the frame's top left: 0 or more each.");
  return { x, y };
}
/** A section's width: its frames wrap into rows to fit it. */
function cleanSectionWidth(v: unknown): number {
  const n = Math.round(Number(v));
  if (!(n >= 400 && n <= 100_000)) throw new DesignProblem("A section is 400 to 100,000 pixels wide. Leave the width out for its frames in one row.");
  return n;
}
/** A piece's size on the sheet: as wide as a frame can be, and as tall as its shape makes it. */
function cleanPieceSize(width: unknown, height: unknown): { width: number; height: number } {
  const w = Math.round(Number(width)), h = Math.round(Number(height));
  if (!(w >= 40 && w <= DESIGN_LIMITS.maxWidth)) throw new DesignProblem(`A piece is drawn 40 to ${DESIGN_LIMITS.maxWidth} pixels wide.`);
  if (!(h >= 1 && h <= DESIGN_LIMITS.maxHeight)) throw new DesignProblem(`At that width the piece would be ${h} pixels tall. Draw it narrower.`);
  return { width: w, height: h };
}
function cleanPiece(kind: unknown, id: unknown, size?: unknown): DesignPiece {
  if (!PIECE_KINDS.includes(kind as PieceKind)) throw new DesignProblem(`A piece is a pattern, yarn or a part, not "${String(kind)}".`);
  const i = String(id ?? "").trim();
  if (!i || i.length > 64) throw new DesignProblem(`Say which ${kind === "yarn" ? "Yarn file" : kind} to add, by its id.`);
  const p: DesignPiece = { kind: kind as PieceKind, id: i };
  if (size != null) p.size = pieceSize(p, size).name;
  return p;
}
/** One of the sizes a pattern knits at, to show it at on the sheet. Only a pattern has sizes. */
function pieceSize(p: DesignPiece, size: unknown) {
  if (p.kind !== "pattern") throw new DesignProblem(`Only a pattern can be shown at another size: this is ${p.kind === "yarn" ? "a file from Yarn" : "a part"}.`);
  const sz = SIZES.find((x) => x.name.toLowerCase() === String(size).trim().toLowerCase());
  if (!sz) throw new DesignProblem(`A pattern on the sheet is shown at its own size or one of: ${SIZES.map((x) => x.name).join(", ")}.`);
  return sz;
}
/** What a piece is, in words for the one who asked to change its code. */
const pieceWords = (f: DesignFrame) => `${f.name} (${f.id}) is ${f.piece!.kind === "yarn" ? "a file from Yarn" : `a ${f.piece!.kind}`} placed on the sheet, not code`;

function place2(s: DesignSection, x: unknown, y: unknown) {
  if (x === null && y === null) { delete s.x; delete s.y; return; }
  s.x = cleanAt(x, "x"); s.y = cleanAt(y, "y");
}

/** A section copied: where from, its copy, and each frame's copy by the old frame's id. */
export interface SectionCopy { from?: string; section: string; to: string; frames: Record<string, string> }
/** One block or component of a page made with add_page: what it is, its way, and what it says. */
export interface PageBlock { block: string; way?: string; variant?: string; name?: string; props?: Record<string, string>; slots?: Record<string, unknown>; width?: number | "fill" | "hug" | "page" }
/** The ids a change made: tabs, sections, frames, labels and label styles, and what each copied section became. */
export interface DesignMade {
  sections: string[]; frames: string[]; copies?: SectionCopy[]; tabs?: string[]; labels?: string[]; labelStyles?: string[]; components?: string[];
  /** Each page whose layers were edited: the paths that changed, and those made. */
  edits?: { frame: string; changed: string[]; made: string[] }[];
}
/** What a version at a width is called: "Home, mobile". */
const versionWord = (w: number) => (w === DESIGN_DEVICES.mobile.width ? "mobile" : w === DESIGN_DEVICES.tablet.width ? "tablet" : w === DESIGN_DEVICES.desktop.width ? "desktop" : `${w}`);
/** A layer's problem, as the sheet's. */
function asDesign<T>(f: () => T, said = ""): T {
  try { return f(); } catch (e) { if (e instanceof LayerProblem) throw new DesignProblem(`${said}${e.message}`); throw e; }
}

const cleanText = (s: unknown) => {
  const t = String(s ?? "").replace(/\r\n?/g, "\n").trim();
  if (t.length > LIMITS.text) throw new DesignProblem(`Keep a label under ${LIMITS.text.toLocaleString("en")} characters.`);
  return t;
};
const cleanLabelWidth = (v: unknown) => {
  const n = Math.round(Number(v));
  if (!(n >= 80 && n <= 4000)) throw new DesignProblem("A label is 80 to 4,000 pixels wide. Leave the width out for its style's own.");
  return n;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], what: string): T => {
  if (!list.includes(v as T)) throw new DesignProblem(`A label style's ${what} is one of ${list.join(", ")}, not "${String(v)}".`);
  return v as T;
};
const cleanTabColor = (v: unknown): TabColor | undefined => {
  if (v === null || v === undefined || v === "none") return undefined;
  if (!TAB_COLORS.includes(v as TabColor)) throw new DesignProblem(`A tab's colour is one of ${TAB_COLORS.join(", ")}, or null for none.`);
  return v as TabColor;
};
/** A status style's statuses: one to twelve, each named once. */
function cleanStatuses(list: unknown): LabelStatus[] {
  if (!Array.isArray(list) || !list.length) throw new DesignProblem("A status style has at least one status, like Draft.");
  if (list.length > LIMITS.statuses) throw new DesignProblem(`A status style has at most ${LIMITS.statuses} statuses.`);
  const out: LabelStatus[] = [];
  for (const x of list as { name?: unknown; color?: unknown }[]) {
    const name = cleanName(x?.name, "status");
    if (name.length > 40) throw new DesignProblem("Keep a status's name under 40 characters.");
    if (out.some((y) => norm(y.name) === norm(name))) throw new DesignProblem(`There are two statuses called "${name}".`);
    out.push({ name, color: oneOf(x?.color ?? "grey", LABEL_COLOR_NAMES, "status colour") });
  }
  return out;
}
/** What a label op attaches to: `on`, or `frame` or `section` for short; null to let go. */
const onOf = (o: { on?: { frame?: string; section?: string } | null; frame?: string; section?: string }) =>
  o.on === null ? null : o.on ?? (o.frame ? { frame: o.frame } : o.section ? { section: o.section } : undefined);

/**
 * Apply changes in order, all or none. Returns the sheet as it is after them, and the ids of
 * what they made, so the caller can say where its work went.
 */
export function applyDesignOps(design: SheetIn, ops: DesignOp[], by: "human" | "model", now = new Date().toISOString()):
  SheetData & { made: DesignMade; lint: Record<string, DesignLint[]> } {
  const start = sheetOf(design);
  let name = start.name;
  const tabs: DesignTab[] = structuredClone(start.tabs);
  const sections: DesignSection[] = structuredClone(start.sections);
  let labels: DesignLabel[] = structuredClone(start.labels);
  const labelStyles: LabelStyle[] = structuredClone(start.labelStyles);
  const components: DesignComponent[] = structuredClone(start.components);
  const made: DesignMade = { sections: [], frames: [] };
  const lint: Record<string, DesignLint[]> = {};
  const add = (k: "tabs" | "labels" | "labelStyles" | "components", id: string) => (made[k] ??= []).push(id);
  const tabOf = (ref: string | undefined, fallback: () => string) => (ref == null ? fallback() : findTab(tabs, ref).id);
  const lastTab = () => tabs[tabs.length - 1].id;
  /** A section by id or name. A name two sections have means the one made in this call, when one was. */
  const sec = (ref: string) => {
    const fresh = sections.filter((x) => made.sections.includes(x.id) && norm(x.name) === norm(ref));
    return fresh.length === 1 && !sections.some((x) => x.id === ref) ? fresh[0] : findSection(sections, ref, tabs);
  };
  /** What a label is on, checked: a frame or a section of this sheet. */
  const target = (on: { frame?: string; section?: string }): { on: LabelOn; tab: string; w: number; frame: boolean } => {
    if (on.frame) { const f = findFrame(sections, on.frame); return { on: { frame: f.frame.id }, tab: f.section.tab!, w: f.frame.width, frame: true }; }
    if (on.section) {
      const s = sec(on.section);
      const box = layoutDesign(sectionsOn(sections, s.tab!)).sections.find((x) => x.id === s.id);
      return { on: { section: s.id }, tab: s.tab!, w: box?.w ?? BOARD.emptyW, frame: false };
    }
    throw new DesignProblem("Say what the label is on: a frame (by id or name) or a section.");
  };
  /** Where a label attached to it goes first: a title above it, a note or a callout beside it. */
  /** Where a label attached to a frame or a section goes first. A note or callout goes beside it, under the ones already there, so none covers another. */
  const besideIt = (kind: LabelKind, t: { on: LabelOn; w: number; frame: boolean }, self?: string) => {
    if (kind === "status") return { x: 0, y: 0 };
    if (kind === "title") return { x: 0, y: t.frame ? -260 : -480 };
    const x = t.w + 120;
    let y = 0;
    for (const l of labels) {
      if (l.id === self || JSON.stringify(l.on) !== JSON.stringify(t.on) || l.x < x - 40) continue;
      const st = styleOf(labelStyles, l.style);
      if (st.kind === "status" || st.kind === "title") continue;
      y = Math.max(y, l.y + labelSize(l, st).h + 40);
    }
    return { x, y };
  };
  /** Where a label on a tab and on nothing goes first: above what is on the tab, after the others there. */
  const aboveAll = (tab: string) => {
    const lay = layoutDesign(sectionsOn(sections, tab));
    const free = labels.filter((l) => l.tab === tab && !l.on).length;
    return { x: (lay.sections.length ? lay.x : 0) + free * 640, y: (lay.sections.length ? lay.y : 0) - 600 };
  };
  /** A section and its frames copied onto a tab, with new ids, and the labels on them. */
  const copySection = (src: DesignSection, tab: string, o: { name?: string; at?: number; keepPlace?: boolean; labels: DesignLabel[] }) => {
    const s: DesignSection = { ...structuredClone(src), id: newSectionId(sections), name: o.name ?? src.name, tab, frames: [] };
    if (!o.keepPlace) { delete s.x; delete s.y; }
    placeOnTab(sections, s, o.at);
    const frames: Record<string, string> = {};
    for (const f of src.frames) {
      const copy: DesignFrame = { ...structuredClone(f), id: newFrameId(sections), by, updatedAt: now };
      s.frames.push(copy); frames[f.id] = copy.id; made.frames.push(copy.id);
    }
    made.sections.push(s.id);
    for (const l of o.labels) {
      const on = l.on?.frame ? (frames[l.on.frame] ? { frame: frames[l.on.frame] } : null) : l.on?.section === src.id ? { section: s.id } : null;
      if (!on) continue;
      const copy: DesignLabel = { ...structuredClone(l), id: nextId(labels.map((x) => x.id), "l"), tab, on, by, updatedAt: now };
      labels.push(copy); add("labels", copy.id);
    }
    return { s, frames };
  };
  /**
   * Copies that show another frame's page show the copy of it, when it was copied with them. One
   * copied from another sheet without it keeps the code it has, as its own.
   */
  const relink = (frames: Record<string, string>, foreign: boolean) => {
    for (const id of Object.values(frames)) {
      const f = findFrame(sections, id).frame;
      if (!f.of) continue;
      if (frames[f.of]) f.of = frames[f.of]; else if (foreign) delete f.of;
    }
  };
  /** The labels on a section or its frames. */
  const labelsOnSection = (list: DesignLabel[], s: DesignSection) => {
    const ids = new Set(s.frames.map((f) => f.id));
    return list.filter((l) => l.on?.section === s.id || (l.on?.frame && ids.has(l.on.frame)));
  };
  /** A status for a label in this style: one of its statuses, by name, or its first. */
  const statusIn = (st: LabelStyle, status: unknown) => {
    if (st.kind !== "status") return undefined;
    if (status == null || status === "") return st.statuses?.[0]?.name;
    const s = st.statuses?.find((x) => norm(x.name) === norm(status));
    if (!s) throw new DesignProblem(`"${String(status)}" is not one of ${st.name}'s statuses: ${st.statuses?.map((x) => x.name).join(", ")}. Add it to the style first (updateLabelStyle).`);
    return s.name;
  };

  // ── components ──
  const allFrames = () => sections.flatMap((x) => x.frames);
  const compWords = () => (components.length ? `Its components: ${components.map((x) => `${x.name} (${x.id})`).join(", ")}.` : "It has none yet.");
  /** One of the sheet's own components, by id or name. */
  const findComp = (ref: unknown): DesignComponent => {
    const r = String(ref ?? "").trim();
    const c = components.find((x) => x.id === r) ?? components.find((x) => norm(x.name) === norm(r));
    if (!c) throw new DesignProblem(/^block:/i.test(r) ? `${r} is a block, and blocks are read-only: copy it into the sheet first (copyBlock), and change the copy.` : `There is no component "${r}" on this sheet. ${compWords()}`);
    return c;
  };
  const compName = (n: unknown, but?: DesignComponent) => {
    const name = cleanName(n, "component");
    if (components.some((x) => x !== but && norm(x.name) === norm(name))) throw new DesignProblem(`There is a component called ${name} already. Give this one another name.`);
    return name;
  };
  const freeCompName = (n: string) => { let name = n, i = 2; while (components.some((x) => norm(x.name) === norm(name))) name = `${n} ${i++}`; return name; };
  /** What a page names a component by, made the sheet's id, or a block's ref; a mistake lists what there is. */
  const compRef = (ref: unknown): string => {
    const r = String(ref ?? "").trim();
    const own = /^block:/i.test(r) ? undefined : components.find((x) => x.id === r) ?? components.find((x) => norm(x.name) === norm(r));
    if (own) return own.id;
    const b = findBlock(r);
    if (b) return b.id;
    throw new DesignProblem(`There is no block or component "${r}". Blocks: ${[...blocks().keys()].join(", ")}. ${compWords()}`);
  };
  /** The section a component's main frames go in: the one asked for, else the sheet's Components section, made when there is none. */
  const compSection = (o: { section?: string; tab?: string }): DesignSection => {
    if (o.section) {
      try { return sec(o.section); } catch (e) {
        if (!noSuchSection(e)) throw e;
        const s: DesignSection = { id: newSectionId(sections), name: cleanName(o.section, "section"), tab: tabOf(o.tab, () => tabs[0].id), frames: [] };
        placeOnTab(sections, s); made.sections.push(s.id); return s;
      }
    }
    const tab = o.tab != null ? findTab(tabs, o.tab).id : undefined;
    const have = sections.find((x) => norm(x.name) === "components" && (!tab || x.tab === tab));
    if (have) return have;
    const s: DesignSection = { id: newSectionId(sections), name: "Components", tab: tab ?? tabs[0].id, frames: [] };
    placeOnTab(sections, s); made.sections.push(s.id); return s;
  };
  const wayFrameName = (c: DesignComponent, way: string) => (norm(way) === "default" ? c.name : `${c.name}, ${way}`).slice(0, 120);
  /** One layer from what was given: a layer, or a list of them (more than one, a column). */
  const compLayers = (v: unknown, name: string): Layer => {
    const list = Array.isArray(v) ? v : [v];
    if (!list.length || list.some((x) => !x || typeof x !== "object")) throw new DesignProblem(`"layers" is the component's layer, like {"stack": "row", "name": "${name}", "children": [...]}.`);
    const id = nextIdFrom(undefined);
    const root = asDesign(() => (list.length === 1 ? makeLayer(list[0], { id, at: name }) : makeLayer({ stack: "column", name, children: list }, { id, at: name })), `${name}: `);
    if (layersSize(root) > LAYERS_LIMIT) throw new DesignProblem(`${name}'s layers are ${Math.round(layersSize(root) / 1000)} KB. Keep a component under ${LAYERS_LIMIT / 1000} KB.`);
    return root;
  };
  /** A main frame for one of a component's ways, in its section. */
  const addWay = (c: DesignComponent, s: DesignSection, way: string, def: { layers?: Layer; html?: string; css?: string }, width?: number) => {
    const name = cleanName(way, "way");
    if (c.ways.some((w) => norm(w.name) === norm(name))) throw new DesignProblem(`${c.name} has a way called ${name} already.`);
    const page = def.layers && (def.layers.type === "stack" || def.layers.type === "grid") && def.layers.width === "page";
    const w = width != null ? cleanSize(width, undefined).width! : page || !def.layers ? DESIGN_DEVICES.desktop.width : 480;
    const f: DesignFrame = { id: newFrameId(sections), name: wayFrameName(c, name), width: w, html: def.html ?? "", css: def.css ?? "", component: c.id, by, updatedAt: now };
    if (def.layers) f.layers = def.layers;
    else {
      const problems = lintDesignCode(f.html, f.css);
      const errors = problems.filter((p) => p.level === "error");
      if (errors.length) throw new DesignProblem(`${c.name}, ${name}: ${errors.map((p) => p.message).join(" ")}`);
      if (problems.length) lint[f.id] = problems;
    }
    s.frames.push(f); made.frames.push(f.id);
    c.ways.push({ name, frame: f.id });
    return f;
  };
  /** A component's choices, checked: each sets a property its layers have, to a value that property takes. */
  const cleanProps = (v: unknown, c: DesignComponent): ComponentPropDef[] | undefined => {
    if (v == null) return undefined;
    if (!Array.isArray(v)) throw new DesignProblem(`"props" is a list of choices, like [{"name": "Size", "options": ["Small", "Large"], "default": "Small", "sets": [{"path": "Title", "prop": "style", "values": {"Small": "h3", "Large": "h1"}}]}].`);
    if (v.length > 12) throw new DesignProblem("A component has at most 12 choices.");
    const out: ComponentPropDef[] = [];
    for (const raw of v as Record<string, unknown>[]) {
      const pname = cleanName(raw?.name, "choice");
      const options = Array.isArray(raw?.options) ? (raw.options as unknown[]).map((x) => cleanName(x, "option")) : [];
      if (!options.length || options.length > 12) throw new DesignProblem(`${pname} has 1 to 12 options.`);
      const def = options.find((x) => norm(x) === norm(raw?.default)) ?? options[0];
      const sets = Array.isArray(raw?.sets) ? (raw.sets as Record<string, unknown>[]) : [];
      for (const s of sets) {
        if (typeof s?.path !== "string" || typeof s?.prop !== "string" || !s.values || typeof s.values !== "object") throw new DesignProblem(`${pname}: each of "sets" is {"path": a layer inside the component, "prop": a property of it, "values": {option: value}}.`);
        for (const [opt, val] of Object.entries(s.values as Record<string, unknown>)) {
          if (!options.some((x) => x === opt)) throw new DesignProblem(`${pname}: "${opt}" is not one of its options (${options.join(", ")}).`);
          if (val === null) continue;
          for (const w of c.ways) {
            const f = allFrames().find((x) => x.id === w.frame);
            if (!f?.layers) continue;
            try { findLayer(f.layers, s.path); } catch { continue; }
            asDesign(() => editLayers(f.layers!, [{ op: "set", path: String(s.path), [String(s.prop)]: val }]), `${c.name}, ${pname}: `);
          }
        }
      }
      out.push({ name: pname, options, default: def, sets: sets.map((s) => ({ path: String(s.path), prop: String(s.prop), values: structuredClone(s.values as Record<string, unknown>) })) });
    }
    return out.length ? out : undefined;
  };
  /** The frames whose pages place a component, each once. */
  const usedBy = (c: DesignComponent): DesignFrame[] => allFrames().filter((f) => f.component !== c.id && f.layers && usesIn(f.layers).some((u) => u.component === c.id || norm(u.component) === norm(c.name)));

  for (const o of ops) {
    switch (o.op) {
      case "rename": name = cleanName(o.name, "design"); break;

      // ── tabs ──
      case "addTab": {
        if (tabs.length >= LIMITS.tabs) throw new DesignProblem(`A sheet has at most ${LIMITS.tabs} tabs.`);
        const t: DesignTab = { id: nextId(tabs.map((x) => x.id), "t"), name: cleanName(o.name, "tab") };
        const color = cleanTabColor(o.color); if (color) t.color = color;
        place(tabs, t, o.at); add("tabs", t.id); break;
      }
      case "updateTab": {
        const t = findTab(tabs, o.tab);
        if (o.name !== undefined) t.name = cleanName(o.name, "tab");
        if (o.color !== undefined) { const c = cleanTabColor(o.color); if (c) t.color = c; else delete t.color; }
        break;
      }
      case "moveTab": { const t = findTab(tabs, o.tab); tabs.splice(tabs.indexOf(t), 1); place(tabs, t, o.to); break; }
      case "duplicateTab": {
        if (tabs.length >= LIMITS.tabs) throw new DesignProblem(`A sheet has at most ${LIMITS.tabs} tabs.`);
        const t = findTab(tabs, o.tab);
        const copy: DesignTab = { ...t, id: nextId(tabs.map((x) => x.id), "t"), name: o.name ? cleanName(o.name, "tab") : `${t.name} copy`.slice(0, 80) };
        tabs.splice(tabs.indexOf(t) + 1, 0, copy); add("tabs", copy.id);
        const before = [...labels];
        const map: Record<string, string> = {}, framesCopied: Record<string, string> = {};
        for (const src of sectionsOn(sections, t.id)) {
          const { s, frames } = copySection(src, copy.id, { keepPlace: true, labels: labelsOnSection(before, src) });
          map[src.id] = s.id;
          Object.assign(framesCopied, frames);
          (made.copies ??= []).push({ section: src.id, to: s.id, frames });
        }
        relink(framesCopied, false);
        // The labels on the tab itself, where they are.
        for (const l of before.filter((x) => x.tab === t.id && !x.on)) {
          const c: DesignLabel = { ...structuredClone(l), id: nextId(labels.map((x) => x.id), "l"), tab: copy.id, by, updatedAt: now };
          labels.push(c); add("labels", c.id);
        }
        break;
      }
      case "removeTab": {
        const t = findTab(tabs, o.tab);
        if (tabs.length === 1) throw new DesignProblem(`${t.name} is the sheet's only tab, and a sheet keeps one. Delete its sections instead.`);
        tabs.splice(tabs.indexOf(t), 1);
        for (let i = sections.length - 1; i >= 0; i--) if (sections[i].tab === t.id) sections.splice(i, 1);
        labels = labels.filter((l) => l.tab !== t.id);
        break;
      }

      // ── sections ──
      case "addSection": {
        const s: DesignSection = { id: newSectionId(sections), name: cleanName(o.name, "section"), tab: tabOf(o.tab, lastTab), frames: [] };
        const note = cleanNote(o.note); if (note) s.note = note;
        if (o.x !== undefined || o.y !== undefined) place2(s, o.x, o.y);
        if (o.width != null) s.width = cleanSectionWidth(o.width);
        placeOnTab(sections, s, o.at); made.sections.push(s.id); break;
      }
      case "updateSection": {
        const s = sec(o.section);
        if (o.name !== undefined) s.name = cleanName(o.name, "section");
        if (o.note !== undefined) { const note = cleanNote(o.note); if (note) s.note = note; else delete s.note; }
        if (o.width === null) delete s.width; else if (o.width !== undefined) s.width = cleanSectionWidth(o.width);
        break;
      }
      case "moveSection": {
        const s = sec(o.section);
        if (o.to == null && o.tab == null) throw new DesignProblem("Say where the section goes: to (its place among the sections of its tab, from 0), or tab.");
        const tab = o.tab != null ? findTab(tabs, o.tab).id : s.tab!;
        sections.splice(sections.indexOf(s), 1);
        // On another tab it stands in that tab's column, where nothing is in its way.
        if (tab !== s.tab) { s.tab = tab; delete s.x; delete s.y; }
        placeOnTab(sections, s, o.to);
        break;
      }
      case "placeSection": { place2(sec(o.section), o.x, o.y); break; }
      case "removeSection": { const s = sec(o.section); sections.splice(sections.indexOf(s), 1); break; }
      case "copySection": {
        const src = o.source ?? sec(o.section);
        const fromHere = !o.source;
        const tab = tabOf(o.tab, () => (fromHere ? src.tab! : lastTab()));
        const { s, frames } = copySection(src, tab, { name: o.name ? cleanName(o.name, "section") : undefined, at: o.at, labels: fromHere ? labelsOnSection(labels, src) : (o.sourceLabels ?? []) });
        relink(frames, !fromHere);
        // Copied, it stands in the column unless placed: on top of the one it came from, it would hide it.
        if (o.x != null || o.y != null) place2(s, o.x, o.y);
        (made.copies ??= []).push({ ...(o.from ? { from: o.from } : {}), section: src.id, to: s.id, frames });
        break;
      }

      // ── frames ──
      case "setFrame": {
        const found = o.frameId ? findFrame(sections, o.frameId) : null;
        const s = o.section == null && found ? found.section : sec(o.section as string);
        // A piece is the thing itself: it has no code to change, and keeps the thing's shape.
        if (found?.frame.piece) {
          const f = found.frame;
          if (o.html !== undefined || o.css !== undefined) {
            throw new DesignProblem(`${pieceWords(f)}: change the ${f.piece!.kind === "pattern" ? "pattern itself (describe_pattern, then update_stitch or apply_batch)" : f.piece!.kind === "part" ? "part itself (edit_part)" : "file in Yarn"}, and the sheet shows it as it is.`);
          }
          if (o.width !== undefined) { const size = cleanPieceSize(o.width, ((f.height ?? f.width) * Number(o.width)) / f.width); f.width = size.width; f.height = size.height; }
          // Its own size again, or another: as tall as that shape makes it. The store fills in its own shape.
          if (o.size === null) { if (f.piece!.kind !== "pattern") pieceSize(f.piece!, null); delete f.piece!.size; }
          else if (o.size !== undefined) { const sz = pieceSize(f.piece!, o.size); f.piece = { ...f.piece!, size: sz.name }; f.height = cleanPieceSize(f.width, (f.width * sz.h) / sz.w).height; }
          if (o.note !== undefined) f.note = cleanNote(o.note);
          f.by = by; f.updatedAt = now;
          if (found.section !== s) { found.section.frames.splice(found.index, 1); place(s.frames, f, o.at); }
          break;
        }
        // A page of layers is changed by path, and one showing another's page through that page; asCode makes either a code frame.
        if (found && (found.frame.layers || found.frame.of)) {
          const f = found.frame;
          if ((o.html !== undefined || o.css !== undefined) && !o.asCode) {
            const src = f.of ? sections.flatMap((x) => x.frames).find((x) => x.id === f.of) : undefined;
            throw new DesignProblem(f.of
              ? `${f.name} shows ${src ? `${src.name}'s` : "another frame's"} page at ${f.width}. Change that page with edit_frame (by path), with "device": "mobile" for a change on a phone only. To give ${f.name} code of its own instead, send asCode: true with its html and css.`
              : `${f.name} is a page made of layers: change it with edit_frame, by path, and knitted writes its code. To turn it into a code frame instead, send asCode: true with its html and css.`);
          }
          if (o.asCode) { delete f.layers; delete f.of; }
        }
        const size = cleanSize(o.width, o.height);
        // A whole document is taken apart into body and styles, and the answer says so.
        const taken = o.html !== undefined ? takeDocument(String(o.html), o.css) : { html: undefined, css: o.css, notes: [] };
        const html = taken.html ?? found?.frame.html ?? "";
        const css = taken.css ?? found?.frame.css ?? "";
        const problems = [...taken.notes.map((message): DesignLint => ({ level: "warning", message })), ...lintDesignCode(html, css)];
        // New HTML over the CSS it had: said, since the CSS was written for other HTML.
        const was = found?.frame;
        if (was && taken.html !== undefined && taken.html !== was.html && taken.css === undefined && was.css.trim()) {
          const starter = was.starter?.includes("css");
          const theirs = [...(classesInCss(was.css) ?? [])];
          problems.unshift({ level: "warning", message: `css was left out, so the frame kept the CSS it had${starter ? ", the starter's" : ""}, written for its old HTML${theirs.length ? ` (it styles ${listed(theirs)})` : ""}. Send css with every rule the new HTML needs.` });
        }
        const errors = problems.filter((p) => p.level === "error");
        if (errors.length) throw new DesignProblem(errors.map((p) => p.message).join(" "));
        if (found) {
          const f = found.frame;
          if (o.name !== undefined) f.name = cleanName(o.name, "frame");
          if (size.width) f.width = size.width;
          if (size.height === null) delete f.height; else if (size.height) f.height = size.height;
          // What is still the starter's: a part is someone's own once it differs.
          const still = (f.starter ?? []).filter((p) => (p === "html" ? html === f.html : css === f.css));
          if (still.length) f.starter = still; else delete f.starter;
          f.html = html; f.css = css;
          if (o.note !== undefined) f.note = cleanNote(o.note);
          f.by = by; f.updatedAt = now;
          if (found.section !== s) { found.section.frames.splice(found.index, 1); place(s.frames, f, o.at); }
          if (problems.length) lint[f.id] = problems;
        } else {
          if (o.frameId) throw new DesignProblem(`There is no frame "${o.frameId}" in this design.`);
          const f: DesignFrame = { id: newFrameId(sections), name: cleanName(o.name, "frame"), width: size.width ?? DESIGN_DEVICES.desktop.width, html, css, by, updatedAt: now };
          if (size.height) f.height = size.height;
          const note = cleanNote(o.note); if (note) f.note = note;
          place(s.frames, f, o.at); made.frames.push(f.id);
          if (problems.length) lint[f.id] = problems;
        }
        break;
      }
      case "addPiece": {
        const s = sec(o.section);
        const piece = cleanPiece(o.kind, o.id, o.size);
        const size = cleanPieceSize(o.width, o.height);
        const f: DesignFrame = { id: newFrameId(sections), name: cleanName(o.name, "piece"), width: size.width, height: size.height, html: "", css: "", piece, by, updatedAt: now };
        const note = cleanNote(o.note); if (note) f.note = note;
        place(s.frames, f, o.at); made.frames.push(f.id);
        break;
      }
      case "addPage": {
        const s = sec(o.section);
        if (o.layers != null && !Array.isArray(o.layers)) throw new DesignProblem('"layers" is a list of the page\'s top layers, like [{"stack": "column", "name": "Hero", "children": [...]}].');
        if (o.blocks != null && !Array.isArray(o.blocks)) throw new DesignProblem('"blocks" is a list of the page\'s blocks, top to bottom, like [{"block": "hero", "way": "Split", "slots": {"headline": "..."}}].');
        let top = (o.layers as unknown[] | undefined) ?? [];
        if (o.blocks?.length) {
          const placed = o.blocks.map((b, i) => {
            if (!b || typeof b !== "object") throw new DesignProblem(`Block ${i + 1}: give {"block": "hero"} and its slots.`);
            const ref = compRef(b.block);
            const def = componentFinder(sections, components)(ref)!;
            const way = b.way ?? b.variant;
            if (way != null && !def.ways.some((w) => norm(w.name) === norm(way))) throw new DesignProblem(`Block ${i + 1}: ${def.name} has no way "${way}". Its ways: ${def.ways.map((w) => w.name).join(", ")}.`);
            return { use: ref, name: b.name ? String(b.name) : def.name, ...(way != null ? { way: def.ways.find((w) => norm(w.name) === norm(way))!.name } : {}), ...(b.props ? { props: b.props } : {}), ...(b.slots ? { slots: b.slots } : {}), ...(b.width != null ? { width: b.width } : {}) };
          });
          // A page made of blocks has the sheet's Header and Footer, unless it has its own or says not to.
          const own = (n: string) => components.find((c) => norm(c.name) === n);
          const has = (n: string) => placed.some((p) => p.use === `block:${n}` || p.use === own(n)?.id);
          const head = o.header !== false && own("header") && !has("header") ? [{ use: own("header")!.id, name: own("header")!.name }] : [];
          const foot = o.header !== false && own("footer") && !has("footer") ? [{ use: own("footer")!.id, name: own("footer")!.name }] : [];
          top = [...head, ...top, ...placed, ...foot];
        }
        const root = asDesign(() => newPage(top));
        if (layersSize(root) > LAYERS_LIMIT) throw new DesignProblem(`The page's layers are ${Math.round(layersSize(root) / 1000)} KB. Keep a page under ${LAYERS_LIMIT / 1000} KB: split it into pages.`);
        const size = cleanSize(o.width, undefined);
        const f: DesignFrame = { id: newFrameId(sections), name: cleanName(o.name, "frame"), width: size.width ?? DESIGN_DEVICES.desktop.width, html: "", css: "", layers: root, by, updatedAt: now };
        const note = cleanNote(o.note); if (note) f.note = note;
        place(s.frames, f, o.at); made.frames.push(f.id);
        if (o.phone !== false && f.width > DESIGN_DEVICES.mobile.width) {
          const v: DesignFrame = { id: newFrameId(sections), name: `${f.name}, mobile`.slice(0, 120), width: DESIGN_DEVICES.mobile.width, html: "", css: "", of: f.id, by, updatedAt: now };
          s.frames.splice(s.frames.indexOf(f) + 1, 0, v); made.frames.push(v.id);
        }
        break;
      }
      case "editFrame": {
        const found = findFrame(sections, o.frameId);
        const src = found.frame.of ? sections.flatMap((x) => x.frames).find((x) => x.id === found.frame.of) : found.frame;
        if (!src) throw new DesignProblem(`${found.frame.name} showed a page that is not on the sheet any more.`);
        if (src.piece) throw new DesignProblem(`${pieceWords(src)}: it has no layers. Change the thing itself, and the sheet shows it as it is.`);
        if (!src.layers) throw new DesignProblem(`${src.name} is a code frame: change its code with set_design_frame, or build it again as a page of layers with add_page.`);
        // A component placed by name is placed by its id, so renaming it keeps the page.
        const ops2 = (Array.isArray(o.ops) ? o.ops : []).map((x) => (x?.op === "swap" && typeof x.component === "string" ? { ...x, component: compRef(x.component) } : x));
        const out = asDesign(() => editLayers(src.layers!, ops2, { device: o.device, components: componentFinder(sections, components) }), `${src.name}: `);
        if (layersSize(out.root) > LAYERS_LIMIT) throw new DesignProblem(`${src.name}'s layers would be ${Math.round(layersSize(out.root) / 1000)} KB. Keep a page under ${LAYERS_LIMIT / 1000} KB.`);
        src.layers = out.root; src.by = by; src.updatedAt = now;
        delete src.starter;
        (made.edits ??= []).push({ frame: src.id, changed: out.changed, made: out.made });
        break;
      }
      case "addVersion": {
        const { section, frame, index } = findFrame(sections, o.frameId);
        const src = frame.of ? sections.flatMap((x) => x.frames).find((x) => x.id === frame.of) ?? frame : frame;
        if (src.piece) throw new DesignProblem(`${pieceWords(src)}: show it at another size with its "size" instead.`);
        const size = cleanSize(o.width ?? DESIGN_DEVICES.mobile.width, undefined);
        const v: DesignFrame = { id: newFrameId(sections), name: o.name ? cleanName(o.name, "frame") : `${src.name}, ${versionWord(size.width!)}`.slice(0, 120), width: size.width!, html: src.html, css: src.css, of: src.id, by, updatedAt: now };
        section.frames.splice(index + 1, 0, v); made.frames.push(v.id);
        break;
      }
      case "moveFrame": {
        const { section, frame, index } = findFrame(sections, o.frameId);
        const to = sec(o.section);
        section.frames.splice(index, 1); place(to.frames, frame, o.at); break;
      }
      case "duplicateFrame": {
        const { section, frame, index } = findFrame(sections, o.frameId);
        const copy: DesignFrame = { ...structuredClone(frame), id: newFrameId(sections), name: o.name ? cleanName(o.name, "frame") : `${frame.name} copy`, by, updatedAt: now };
        section.frames.splice(index + 1, 0, copy); made.frames.push(copy.id); break;
      }
      case "removeFrame": { const { section, index } = findFrame(sections, o.frameId); section.frames.splice(index, 1); break; }

      // ── components ──
      case "copyBlock": {
        const b = findBlock(String(o.block ?? ""));
        if (!b) throw new DesignProblem(`There is no block "${o.block}". The blocks: ${[...blocks().keys()].join(", ")}.`);
        const pick = o.ways?.length
          ? o.ways.map((w) => b.ways.find((x) => norm(x.name) === norm(w)) ?? (() => { throw new DesignProblem(`${b.name} has no way "${w}". Its ways: ${b.ways.map((x) => x.name).join(", ")}.`); })())
          : b.ways;
        const c: DesignComponent = { id: nextId(components.map((x) => x.id), "c"), name: o.name ? compName(o.name) : freeCompName(b.name), ways: [], from: b.id, by, updatedAt: now };
        if (b.props) c.props = structuredClone(b.props);
        components.push(c);
        const s = compSection(o);
        for (const w of pick) addWay(c, s, w.name, { layers: structuredClone(w.layers!) });
        add("components", c.id);
        break;
      }
      case "addComponent": {
        const c: DesignComponent = { id: nextId(components.map((x) => x.id), "c"), name: compName(o.name), ways: [], by, updatedAt: now };
        const note = cleanNote(o.note); if (note) c.note = note;
        components.push(c);
        const s = compSection(o);
        const ways = o.ways?.length ? o.ways : [{ name: "Default", layers: o.layers, html: o.html, css: o.css }];
        if (ways.length > 12) throw new DesignProblem("A component has at most 12 ways.");
        for (const w of ways) {
          const wname = cleanName(w?.name ?? "Default", "way");
          if (w?.layers != null) addWay(c, s, wname, { layers: compLayers(w.layers, c.name) }, o.width);
          else if (w?.html != null) {
            const taken = takeDocument(String(w.html), w.css);
            addWay(c, s, wname, { html: taken.html ?? "", css: taken.css ?? "" }, o.width);
          } else throw new DesignProblem(`${c.name}, ${wname}: give its "layers", or its "html" and "css" for a code component (slots marked data-slot="headline", data-slot-src="photo").`);
        }
        c.props = cleanProps(o.props, c); if (!c.props) delete c.props;
        add("components", c.id);
        break;
      }
      case "makeComponent": {
        const found = findFrame(sections, o.frameId);
        const page = found.frame.of ? allFrames().find((x) => x.id === found.frame.of) : found.frame;
        if (!page?.layers) throw new DesignProblem(`${found.frame.name} is not a page of layers: a component is made from a layer of one.`);
        const at = asDesign(() => findLayer(page.layers!, String(o.path ?? "")), `${page.name}: `);
        if (!at.parent) throw new DesignProblem(`Pick a layer inside ${page.name}, not the whole page: duplicate the frame to copy a page.`);
        if (at.layer.type === "use") throw new DesignProblem(/^block:/i.test(at.layer.component) ? `"${at.path}" is the ${at.layer.component} block. Copy the block into the sheet (copyBlock) and swap to the copy, or detach it and make a component of its layers.` : `"${at.path}" is a component already.`);
        const c: DesignComponent = { id: nextId(components.map((x) => x.id), "c"), name: compName(o.name), ways: [], by, updatedAt: now };
        components.push(c);
        const root = structuredClone(at.layer);
        // Each layer named becomes a slot, and gives its words, picture or link back to the page.
        const slots: Record<string, SlotValue> = {};
        for (const p of o.slots ?? []) {
          const l = asDesign(() => findLayer(root, p), `${c.name}: `).layer;
          const sname = (l.slot ?? l.name).trim().toLowerCase();
          if (slots[sname] !== undefined) throw new DesignProblem(`${c.name}: two slots would be called "${sname}". Rename one of the layers first.`);
          l.slot = sname;
          if (l.type === "text" || l.type === "button") slots[sname] = l.type === "button" && l.href ? { text: l.text, href: l.href } : l.text;
          else if (l.type === "image") slots[sname] = l.alt ? { src: l.src, alt: l.alt } : l.src;
          else if (l.type === "stack" && "image" in l && l.image) slots[sname] = l.image;
          else if (l.type === "stack" && l.link) slots[sname] = { href: l.link };
          else if (l.type === "icon") slots[sname] = l.icon;
          else if (l.type === "field") slots[sname] = l.label;
          else throw new DesignProblem(`${c.name}: "${p}" is a ${l.type}. A slot is words, a picture, a button, an icon, a field or a link.`);
        }
        addWay(c, compSection(o), "Default", { layers: root });
        const use: UseLayer = { id: at.layer.id, type: "use", name: at.layer.name, component: c.id };
        if (Object.keys(slots).length) use.slots = slots;
        at.parent.children.splice(at.index, 1, use);
        page.by = by; page.updatedAt = now; delete page.starter;
        (made.edits ??= []).push({ frame: page.id, changed: [at.path], made: [] });
        add("components", c.id);
        break;
      }
      case "updateComponent": {
        const c = findComp(o.component);
        if (o.name !== undefined) {
          const was = c.name;
          c.name = compName(o.name, c);
          for (const w of c.ways) { const f = allFrames().find((x) => x.id === w.frame); if (f && f.name === wayFrameName({ ...c, name: was }, w.name)) f.name = wayFrameName(c, w.name); }
        }
        if (o.note !== undefined) { const note = o.note === null ? undefined : cleanNote(o.note); if (note) c.note = note; else delete c.note; }
        if (o.props !== undefined) { const p = o.props === null ? undefined : cleanProps(o.props, c); if (p) c.props = p; else delete c.props; }
        if (o.slots !== undefined) {
          if (!o.slots || typeof o.slots !== "object" || Array.isArray(o.slots)) throw new DesignProblem(`"slots" is what ${c.name} says on every page, by slot, like {"links": ["Shop", "About"]}.`);
          const ways = o.way != null ? c.ways.filter((w) => norm(w.name) === norm(o.way)) : c.ways;
          if (!ways.length) throw new DesignProblem(`${c.name} has no way "${o.way}". Its ways: ${c.ways.map((x) => x.name).join(", ")}.`);
          for (const w of ways) {
            const f = allFrames().find((x) => x.id === w.frame);
            if (!f) continue;
            if (!f.layers) throw new DesignProblem(`${c.name} is a code component: write what it says into its html, with replace.`);
            f.layers = asDesign(() => fillComponent(f.layers!, o.slots!), `${c.name}: `);
            f.by = by; f.updatedAt = now; delete f.starter;
          }
        }
        for (const [i, r] of (o.replace ?? []).entries()) {
          const w = r.way != null ? c.ways.find((x) => norm(x.name) === norm(r.way)) : c.ways[0];
          if (!w) throw new DesignProblem(`${c.name} has no way "${r.way}". Its ways: ${c.ways.map((x) => x.name).join(", ")}.`);
          const f = allFrames().find((x) => x.id === w.frame);
          if (!f) throw new DesignProblem(`${c.name}'s ${w.name} has no main frame any more.`);
          if (f.layers) throw new DesignProblem(`${c.name} is made of layers: change its main frame, ${f.name}, with edit_frame.`);
          const part = r.in === "css" ? "css" : "html";
          const find = String(r.find ?? "");
          if (!find) throw new DesignProblem(`Change ${i + 1}: say what to find.`);
          const code = f[part];
          const at: number[] = [];
          for (let k = code.indexOf(find); k >= 0 && at.length < 6; k = code.indexOf(find, k + 1)) at.push(code.slice(0, k).split("\n").length);
          if (!at.length) throw new DesignProblem(`Change ${i + 1}: "${cut(find, 60)}" is not in ${f.name}'s ${part}.`);
          if (at.length > 1) throw new DesignProblem(`Change ${i + 1}: "${cut(find, 60)}" is in ${f.name}'s ${part} ${at.length > 5 ? "more than 5" : at.length} times, on ${[...new Set(at)].length === 1 ? `line ${at[0]}` : `lines ${[...new Set(at)].join(", ")}`}. Give more of it, so it is there once.`);
          f[part] = code.replace(find, () => String(r.with ?? ""));
          const problems = lintDesignCode(f.html, f.css);
          const errors = problems.filter((p) => p.level === "error");
          if (errors.length) throw new DesignProblem(`Change ${i + 1}: ${errors.map((p) => p.message).join(" ")}`);
          if (problems.length) lint[f.id] = problems; else delete lint[f.id];
          f.by = by; f.updatedAt = now; delete f.starter;
        }
        if (o.addWay) {
          const from = o.addWay.copy != null ? c.ways.find((x) => norm(x.name) === norm(o.addWay!.copy)) : c.ways[0];
          if (!from) throw new DesignProblem(`${c.name} has no way "${o.addWay.copy}" to copy. Its ways: ${c.ways.map((x) => x.name).join(", ")}.`);
          const f = allFrames().find((x) => x.id === from.frame)!;
          const s = sections.find((x) => x.frames.includes(f))!;
          const nf = addWay(c, s, o.addWay.name, f.layers ? { layers: structuredClone(f.layers) } : { html: f.html, css: f.css }, f.width);
          // Beside the one it came from.
          s.frames.splice(s.frames.indexOf(nf), 1); s.frames.splice(s.frames.indexOf(f) + 1, 0, nf);
        }
        if (o.removeWay != null) {
          const w = c.ways.find((x) => norm(x.name) === norm(o.removeWay));
          if (!w) throw new DesignProblem(`${c.name} has no way "${o.removeWay}". Its ways: ${c.ways.map((x) => x.name).join(", ")}.`);
          if (c.ways.length === 1) throw new DesignProblem(`${w.name} is ${c.name}'s only way. Remove the component instead (removeComponent).`);
          const using = allFrames().filter((f) => f.layers && usesIn(f.layers).some((u) => (u.component === c.id || norm(u.component) === norm(c.name)) && norm(u.way) === norm(w.name)));
          if (using.length) throw new DesignProblem(`${using.map((f) => f.name).join(", ")} ${using.length === 1 ? "uses" : "use"} ${c.name}'s ${w.name}. Swap ${using.length === 1 ? "it" : "them"} to another way first.`);
          c.ways.splice(c.ways.indexOf(w), 1);
          const f = findFrame(sections, w.frame); f.section.frames.splice(f.index, 1);
        }
        c.by = by; c.updatedAt = now;
        break;
      }
      case "removeComponent": {
        const c = findComp(o.component);
        const using = usedBy(c);
        if (using.length) throw new DesignProblem(`${c.name} is on ${using.length === 1 ? "a page" : `${using.length} pages`}: ${listed(using.map((f) => f.name))}. Remove it from ${using.length === 1 ? "that page" : "them"}, or detach it there, first.`);
        for (const w of c.ways) { try { const f = findFrame(sections, w.frame); f.section.frames.splice(f.index, 1); } catch { /* gone already */ } }
        components.splice(components.indexOf(c), 1);
        break;
      }

      // ── labels ──
      case "addLabel": {
        if (labels.length >= LIMITS.labels) throw new DesignProblem(`A sheet has at most ${LIMITS.labels.toLocaleString("en")} labels.`);
        const st = findLabelStyle(labelStyles, o.style ?? (o.status != null ? "status" : "note"));
        const onRef = onOf(o);
        const t = onRef ? target(onRef) : null;
        const status = statusIn(st, o.status);
        // A frame or a section has one status in a style: another sets that one's.
        const same = t && st.kind === "status" ? labels.find((l) => l.style === st.id && JSON.stringify(l.on) === JSON.stringify(t.on)) : undefined;
        if (same) { same.status = status; same.by = by; same.updatedAt = now; add("labels", same.id); break; }
        const tab = t ? t.tab : tabOf(o.tab, () => tabs[0].id);
        const at = o.x != null || o.y != null ? { x: cleanAt(o.x ?? 0, "x", "label's"), y: cleanAt(o.y ?? 0, "y", "label's") } : t ? besideIt(st.kind, t) : aboveAll(tab);
        const text = st.kind === "status" ? "" : cleanText(o.text) || (st.kind === "title" ? "Title" : st.kind === "callout" ? "Callout" : "Note");
        const l: DesignLabel = { id: nextId(labels.map((x) => x.id), "l"), tab, x: at.x, y: at.y, text, style: st.id, by, updatedAt: now };
        if (status) l.status = status;
        if (t) l.on = t.on;
        if (o.width != null) l.width = cleanLabelWidth(o.width);
        if (o.point != null) {
          if (st.kind !== "callout" || !l.on?.frame) throw new DesignProblem("Only a Callout on a frame points at a spot in it: give it a frame, and the Callout style.");
          l.point = cleanPoint(o.point);
        }
        labels.push(l); add("labels", l.id);
        break;
      }
      case "setLabel": {
        const l = findLabel(labels, o.label);
        if (o.style !== undefined) {
          const st = findLabelStyle(labelStyles, o.style);
          l.style = st.id;
          if (st.kind === "status") { l.status = statusIn(st, o.status ?? l.status); } else delete l.status;
        } else if (o.status !== undefined) {
          const st = styleOf(labelStyles, l.style);
          if (st.kind !== "status") throw new DesignProblem(`${l.id} is a ${st.kind}, not a status: give it a status style first.`);
          l.status = statusIn(st, o.status);
        }
        if (o.text !== undefined) l.text = cleanText(o.text);
        const onRef = onOf(o);
        if (onRef === null) {
          // Let go where it is drawn now, unless told where.
          if (l.on) {
            const onTab = labels.filter((x) => x.tab === l.tab);
            const lay = layoutDesign(sectionsOn(sections, l.tab), guessHeight, { callouts: { labels: onTab, styles: labelStyles } });
            const drawn = layoutLabels(onTab, labelStyles, lay).find((x) => x.id === l.id);
            if (drawn) { l.x = drawn.x; l.y = drawn.y; }
            delete l.on; delete l.point;
          }
        } else if (onRef) {
          const t = target(onRef);
          if (JSON.stringify(t.on) !== JSON.stringify(l.on)) {
            const at = besideIt(styleOf(labelStyles, l.style).kind, t, l.id);
            l.on = t.on; l.tab = t.tab; l.x = at.x; l.y = at.y;
            delete l.point;
          }
        }
        if (styleOf(labelStyles, l.style).kind !== "callout") delete l.point;
        if (o.point === null) delete l.point;
        else if (o.point !== undefined) {
          if (styleOf(labelStyles, l.style).kind !== "callout" || !l.on?.frame) throw new DesignProblem(`${l.id} is not a Callout on a frame: only one of those points at a spot in it.`);
          l.point = cleanPoint(o.point);
        }
        if (o.tab !== undefined) {
          const tab = findTab(tabs, o.tab).id;
          if (l.on && tab !== l.tab) throw new DesignProblem(`${l.id} is attached, so it is on its ${l.on.frame ? "frame's" : "section's"} tab. Let it go first (on: null).`);
          l.tab = tab;
        }
        if (o.x !== undefined) l.x = cleanAt(o.x, "x", "label's");
        if (o.y !== undefined) l.y = cleanAt(o.y, "y", "label's");
        if (o.width === null) delete l.width; else if (o.width !== undefined) l.width = cleanLabelWidth(o.width);
        l.by = by; l.updatedAt = now;
        break;
      }
      case "removeLabel": { const l = findLabel(labels, o.label); labels.splice(labels.indexOf(l), 1); break; }

      // ── label styles ──
      case "addLabelStyle": {
        if (labelStyles.length >= LIMITS.styles) throw new DesignProblem(`A sheet has at most ${LIMITS.styles} label styles.`);
        const kind = oneOf(o.kind, LABEL_KINDS, "kind");
        const nm = cleanName(o.name, "label style");
        if (labelStyles.some((x) => norm(x.name) === norm(nm))) throw new DesignProblem(`There is a label style called ${nm} already.`);
        const base = BUILTIN_LABEL_STYLES.find((b) => b.kind === kind)!;
        const st: LabelStyle = {
          id: nextId(labelStyles.map((x) => x.id), "ls"), name: nm, kind,
          fill: o.fill != null ? oneOf(o.fill, LABEL_COLOR_NAMES, "fill") : base.fill,
          size: o.size != null ? oneOf(o.size, Object.keys(LABEL_SIZES) as LabelSize[], "size") : base.size,
          shape: o.shape != null ? oneOf(o.shape, LABEL_SHAPES, "shape") : base.shape,
        };
        if (o.icon) st.icon = oneOf(o.icon, LABEL_ICONS, "icon");
        if (kind === "status") st.statuses = o.statuses ? cleanStatuses(o.statuses) : structuredClone(base.statuses!);
        labelStyles.push(st); add("labelStyles", st.id);
        break;
      }
      case "setLabelStyle": {
        const st = findLabelStyle(labelStyles, o.labelStyle);
        if (o.name !== undefined) {
          const nm = cleanName(o.name, "label style");
          if (labelStyles.some((x) => x !== st && norm(x.name) === norm(nm))) throw new DesignProblem(`There is a label style called ${nm} already.`);
          st.name = nm;
        }
        if (o.fill !== undefined) st.fill = oneOf(o.fill, LABEL_COLOR_NAMES, "fill");
        if (o.size !== undefined) st.size = oneOf(o.size, Object.keys(LABEL_SIZES) as LabelSize[], "size");
        if (o.shape !== undefined) st.shape = oneOf(o.shape, LABEL_SHAPES, "shape");
        if (o.icon === null) delete st.icon; else if (o.icon !== undefined) st.icon = oneOf(o.icon, LABEL_ICONS, "icon");
        if (o.statuses !== undefined) {
          if (st.kind !== "status") throw new DesignProblem(`${st.name} is a ${st.kind} style: only a status style has statuses.`);
          const next = cleanStatuses(o.statuses);
          // A status renamed takes its labels with it; one gone sends its labels to the first.
          const renamed = new Map(o.statuses.filter((x) => x.was).map((x) => [norm(x.was), x.name.trim().replace(/\s+/g, " ")] as const));
          for (const l of labels) if (l.style === st.id && l.status != null) {
            const to = renamed.get(norm(l.status)) ?? next.find((x) => norm(x.name) === norm(l.status))?.name;
            l.status = to ?? next[0].name;
          }
          st.statuses = next;
        }
        break;
      }
      case "removeLabelStyle": {
        const st = findLabelStyle(labelStyles, o.labelStyle);
        if (st.builtin) throw new DesignProblem(`${st.name} is one of the four styles every sheet has: change it, but it stays.`);
        const to = BUILTIN_LABEL_STYLES.find((b) => b.kind === st.kind)!;
        const kept = labelStyles.find((x) => x.id === to.id) ?? to;
        for (const l of labels) if (l.style === st.id) { l.style = to.id; if (to.kind === "status") l.status = statusIn(kept, l.status && kept.statuses?.some((x) => x.name === l.status) ? l.status : undefined); }
        labelStyles.splice(labelStyles.indexOf(st), 1);
        break;
      }
      default: throw new DesignProblem(`"${(o as { op: string }).op}" is not a change a design takes.`);
    }
  }
  // Pages of layers are written again (the compiler may have learned since), and the frames that
  // show a page keep in step with it. One whose page is gone keeps that page as its own.
  const before = new Map(start.sections.flatMap((x) => x.frames).map((f) => [f.id, f]));
  const frames = new Map(sections.flatMap((x) => x.frames).map((f) => [f.id, f]));
  settleComponents(components, frames, before);
  const find = componentFinder(sections, components);
  for (const f of frames.values()) if (f.layers) { const c = compileLayers(f.layers, { components: find, main: !!f.component }); if (c.html !== f.html || c.css !== f.css) { f.html = c.html; f.css = c.css; } }
  for (const f of frames.values()) {
    if (!f.of) continue;
    const src = frames.get(f.of);
    if (src && !src.of && src.id !== f.id) { if (f.html !== src.html || f.css !== src.css) { f.html = src.html; f.css = src.css; } continue; }
    const was = before.get(f.of);
    if (was?.layers && !src) f.layers = structuredClone(was.layers);
    delete f.of;
  }
  // A label goes with what it is on: to its tab, and away with it.
  const tabOfThing = new Map<string, string>();
  for (const s of sections) { tabOfThing.set(`s:${s.id}`, s.tab!); for (const f of s.frames) tabOfThing.set(`f:${f.id}`, s.tab!); }
  const tabIds = new Set(tabs.map((t) => t.id));
  labels = labels.flatMap((l) => {
    if (!l.on) return tabIds.has(l.tab) ? [l] : [];
    const tab = tabOfThing.get(l.on.frame ? `f:${l.on.frame}` : `s:${l.on.section}`);
    return tab ? [tab === l.tab ? l : { ...l, tab }] : [];
  });
  return { name, tabs, sections, labels, labelStyles, components, made, lint };
}

/**
 * The sheet's components, kept true after a change: a way whose main frame is gone goes with it, a
 * copy of a main frame is a frame of its own, a component with no ways left goes unless a page
 * uses it, and a page that places one by name places it by id. A page changed in this change may
 * place only what there is, and no component may place itself.
 */
function settleComponents(components: DesignComponent[], frames: Map<string, DesignFrame>, before: Map<string, DesignFrame>) {
  for (const c of components) c.ways = c.ways.filter((w) => frames.get(w.frame)?.component === c.id);
  const mains = new Set(components.flatMap((c) => c.ways.map((w) => w.frame)));
  for (const f of frames.values()) if (f.component && !mains.has(f.id)) delete f.component;
  const pages = [...frames.values()].filter((f) => f.layers);
  const using = (c: DesignComponent) => pages.filter((f) => f.component !== c.id && usesIn(f.layers!).some((u) => u.component === c.id || norm(u.component) === norm(c.name)));
  for (const c of [...components]) {
    if (c.ways.length) continue;
    const on = using(c);
    if (on.length) throw new DesignProblem(`That takes away ${c.name}'s last main frame, and ${listed(on.map((f) => f.name))} ${on.length === 1 ? "uses" : "use"} it. Detach or remove it there first.`);
    components.splice(components.indexOf(c), 1);
  }
  // By id from here on, so a component renamed keeps its pages.
  for (const f of pages) for (const u of usesIn(f.layers!)) {
    if (/^block:/i.test(u.component) || components.some((c) => c.id === u.component)) continue;
    const c = components.find((x) => norm(x.name) === norm(u.component));
    if (c) u.component = c.id;
  }
  const sections = [{ id: "", name: "", frames: [...frames.values()] }];
  const find = componentFinder(sections, components);
  for (const f of pages) {
    const was = before.get(f.id);
    if (was && JSON.stringify(was.layers) === JSON.stringify(f.layers)) continue;
    const missing = usesIn(f.layers!).filter((u) => !find(u.component));
    if (missing.length) throw new DesignProblem(`${f.name} places ${listed([...new Set(missing.map((u) => `"${u.component}"`))])}, and there is no such block or component. Blocks: ${[...blocks().keys()].join(", ")}. ${components.length ? `The sheet's components: ${components.map((c) => `${c.name} (${c.id})`).join(", ")}.` : "The sheet has no components of its own yet."}`);
  }
  // A component may place others, but never, through them, itself.
  const inside = new Map(components.map((c) => [c.id, [...new Set(c.ways.flatMap((w) => { const f = frames.get(w.frame); return f?.layers ? usesIn(f.layers).map((u) => u.component) : []; }))]]));
  const clear = new Set<string>();
  const walk = (id: string, trail: string[]) => {
    if (clear.has(id)) return;
    if (trail.includes(id)) {
      const names = [...trail.slice(trail.indexOf(id)), id].map((x) => components.find((c) => c.id === x)?.name ?? x);
      throw new DesignProblem(`${names[0]} would place itself: ${names.join(" > ")}. A component cannot hold itself.`);
    }
    for (const next of inside.get(id) ?? []) walk(next, [...trail, id]);
    clear.add(id);
  };
  for (const c of components) walk(c.id, []);
}

// ── the board ─────────────────────────────────────────────────────────────────
// Where everything is, in the frames' own pixels: the board in the studio, the sheet drawn as
// a picture and the model's view of it all lay it out here, so they agree. A section placed
// on the board is where it was put; the others stand in a column under those, in order.

/** The board's spacing, in the frames' pixels. Sections snap to `grid`. */
export const BOARD = { grid: 40, pad: 80, gap: 80, rowGap: 120, stack: 320, emptyW: 560, emptyH: 320 } as const;

export interface LaidFrame { id: string; x: number; y: number; w: number; h: number }
/** A section's margins for its Callouts, left and right of it, in the board's pixels: 0 where it has none. */
export interface Rails { left: number; right: number; /** How far down from the section's top its Callouts reach. */ h: number }
export interface LaidSection { id: string; x: number; y: number; w: number; h: number; placed: boolean; frames: LaidFrame[]; rails: Rails }
export interface BoardLayout { sections: LaidSection[]; x: number; y: number; w: number; h: number }
type LayoutSection = Pick<DesignSection, "id" | "x" | "y" | "width"> & { frames: Pick<DesignFrame, "id" | "width" | "height">[] };

/** How tall a frame is drawn before it has been measured: a desktop screen's shape. */
export const guessHeight = (f: Pick<DesignFrame, "width" | "height">) => f.height ?? Math.round(f.width * 0.625);

/** A section's frames in rows, from its top left corner. */
function laySection(s: LayoutSection, heightOf: (f: Pick<DesignFrame, "id" | "width" | "height">) => number): { w: number; h: number; frames: LaidFrame[] } {
  const { pad, gap, rowGap } = BOARD;
  if (!s.frames.length) return { w: Math.max(s.width ?? 0, BOARD.emptyW), h: BOARD.emptyH, frames: [] };
  const widest = Math.max(...s.frames.map((f) => f.width));
  const room = s.width ? Math.max(s.width - 2 * pad, widest) : Infinity;
  const frames: LaidFrame[] = [];
  let x = 0, y = 0, rowH = 0, right = 0;
  for (const f of s.frames) {
    if (x > 0 && x + f.width > room) { y += rowH + rowGap; x = 0; rowH = 0; }
    const h = f.height ?? heightOf(f);
    frames.push({ id: f.id, x: pad + x, y: pad + y, w: f.width, h });
    right = Math.max(right, x + f.width);
    x += f.width + gap;
    rowH = Math.max(rowH, h);
  }
  return { w: Math.max(s.width ?? 0, right + 2 * pad), h: y + rowH + 2 * pad, frames };
}

/**
 * The whole board: each section and frame where it is drawn, and the box round them all.
 *
 * Placed sections never overlap. Taken from the top (`first`, one just put down, before the
 * rest), a section that would overlap one already laid goes under it instead, so one that grows,
 * by wrapping or by more frames, pushes those below it down rather than covering them. One being
 * dragged (`float`) is drawn where it is, over the others, and moves none of them until it is put down.
 */
export function layoutDesign(sections: LayoutSection[], heightOf: (f: Pick<DesignFrame, "id" | "width" | "height">) => number = guessHeight, { first, float, callouts }: { first?: string; float?: string; callouts?: CalloutsIn } = {}): BoardLayout {
  const laid = sections.map((s) => { const L = laySection(s, heightOf); return { s, ...L, rails: stackRails({ id: s.id, ...L }, callouts).rails }; });
  // What a section takes up downwards: its card, or its Callouts where they reach further.
  const tall = (l: (typeof laid)[number]) => Math.max(l.h, l.rails.h);
  const isPlaced = (l: (typeof laid)[number]) => l.s.x != null && l.s.y != null;
  // Margins push what is beside them along, so a section's Callouts never cover the next one:
  // left to right, a section starts no nearer the one before it, on the same rows, than their
  // margins need, or than the gap there was between them.
  const cardX = new Map<string, number>();
  const placedByX = laid.filter((l) => isPlaced(l) && l.s.id !== float).sort((a, b) => a.s.x! - b.s.x!);
  for (const S of placedByX) {
    let x = S.s.x!;
    for (const T of placedByX) {
      if (T === S || !cardX.has(T.s.id) || T.s.x! + T.w > S.s.x!) continue;
      if (!(T.s.y! < S.s.y! + tall(S) && S.s.y! < T.s.y! + tall(T))) continue;
      x = Math.max(x, cardX.get(T.s.id)! + T.w + Math.max(S.s.x! - (T.s.x! + T.w), T.rails.right + S.rails.left));
    }
    cardX.set(S.s.id, x);
  }
  const order = laid.filter((l) => isPlaced(l) && l.s.id !== float).sort((a, b) => (a.s.id === first ? -1 : b.s.id === first ? 1 : a.s.y! - b.s.y! || a.s.x! - b.s.x!));
  const put = new Map<string, { x: number; y: number }>();
  // Each section's room on the board: its card and its margins.
  const boxes: { x: number; y: number; w: number; h: number }[] = [];
  for (const l of order) {
    const x = cardX.get(l.s.id) ?? l.s.x!;
    const fx = x - l.rails.left, fw = l.rails.left + l.w + l.rails.right, fh = tall(l);
    let y = l.s.y!;
    for (let hit = true; hit;) {
      hit = false;
      for (const b of boxes) if (fx < b.x + b.w && b.x < fx + fw && y < b.y + b.h && b.y < y + fh) { y = b.y + b.h + BOARD.stack; hit = true; }
    }
    put.set(l.s.id, { x, y });
    boxes.push({ x: fx, y, w: fw, h: fh });
  }
  const floating = laid.find((l) => l.s.id === float && isPlaced(l));
  if (floating) put.set(floating.s.id, { x: floating.s.x!, y: floating.s.y! });
  let y = boxes.length ? Math.max(...boxes.map((b) => b.y + b.h)) + BOARD.stack : 0;
  const out: LaidSection[] = laid.map((l) => {
    const p = put.get(l.s.id);
    const at = p ? { ...p, placed: true } : { x: l.rails.left, y, placed: false };
    if (!at.placed) y += tall(l) + BOARD.stack;
    return { id: l.s.id, x: at.x, y: at.y, w: l.w, h: l.h, placed: at.placed, rails: l.rails, frames: l.frames.map((f) => ({ ...f, x: f.x + at.x, y: f.y + at.y })) };
  });
  if (!out.length) return { sections: [], x: 0, y: 0, w: 0, h: 0 };
  const x0 = Math.min(...out.map((s) => s.x - s.rails.left)), y0 = Math.min(...out.map((s) => s.y));
  const x1 = Math.max(...out.map((s) => s.x + s.w + s.rails.right)), y1 = Math.max(...out.map((s) => s.y + Math.max(s.h, s.rails.h)));
  return { sections: out, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// ── Callouts, in their section's margins ─────────────────────────────────────

/** A Callout's margin: the gap on each side of it, and between two Callouts in one margin. */
export const RAIL = { gap: 120, between: 40 } as const;
/** What a layout needs to give each section room for its Callouts. */
export interface CalloutsIn { labels: DesignLabel[]; styles: LabelStyle[]; size?: (l: DesignLabel, st: LabelStyle) => { w: number; h: number } }
/** Which side of its section a frame's Callouts go: the side its middle is nearer, the right when it is in the middle. */
const sideOf = (secW: number, f: { x: number; w: number }): "left" | "right" => (f.x + f.w / 2 < secW / 2 - 1 ? "left" : "right");
/** Where a Callout is in its section's margin, from the section's top left. */
interface InRail { side: "left" | "right"; y: number; w: number; h: number }
/**
 * A section's Callouts in its margins: a frame's on the side it is nearer, the section's own on
 * the right, each as near the height it was put at (or of the spot it points at) as it can be,
 * and none over another.
 */
function stackRails(sec: { id: string; w: number; frames: LaidFrame[] }, c: CalloutsIn | undefined): { at: Map<string, InRail>; rails: Rails } {
  const rails: Rails = { left: 0, right: 0, h: 0 };
  const at = new Map<string, InRail>();
  if (!c) return { at, rails };
  const size = c.size ?? labelSize;
  const want: { id: string; side: "left" | "right"; want: number; w: number; h: number; i: number }[] = [];
  c.labels.forEach((l, i) => {
    if (!l.on) return;
    const f = l.on.frame ? sec.frames.find((x) => x.id === l.on!.frame) : undefined;
    if (l.on.frame ? !f : l.on.section !== sec.id) return;
    const st = styleOf(c.styles, l.style);
    if (st.kind !== "callout") return;
    const { w, h } = size(l, st);
    const box = f ?? { x: 0, y: 0, w: sec.w, h: 0 };
    const y = f && l.point ? box.y + Math.min(Math.max(l.point.y, 0), box.h) - Math.min(h / 2, 36) : box.y + l.y;
    want.push({ id: l.id, side: f ? sideOf(sec.w, f) : "right", want: Math.max(0, y), w, h, i });
  });
  for (const side of ["left", "right"] as const) {
    let bottom = -Infinity;
    for (const x of want.filter((x) => x.side === side).sort((a, b) => a.want - b.want || a.i - b.i)) {
      const y = Math.round(Math.max(x.want, bottom + RAIL.between));
      at.set(x.id, { side, y, w: x.w, h: x.h });
      bottom = y + x.h;
      rails[side] = Math.max(rails[side], x.w + 2 * RAIL.gap);
      rails.h = Math.max(rails.h, bottom);
    }
  }
  return { at, rails };
}

/** A Callout's line: from its edge to the spot it points at, or across to the side of what it is on. */
export function calloutLine(L: Pick<LaidLabel, "x" | "y" | "w" | "h" | "to" | "point">): { from: { x: number; y: number }; to: { x: number; y: number }; dot: boolean } | null {
  const b = L.to;
  if (!b) return null;
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  const right = L.x >= b.x + b.w, left = L.x + L.w <= b.x;
  if (L.point) {
    const fx = right ? L.x : left ? L.x + L.w : clamp(L.point.x, L.x, L.x + L.w);
    return { from: { x: fx, y: clamp(L.point.y, L.y + 18, L.y + L.h - 18) }, to: L.point, dot: true };
  }
  if (right || left) {
    const fy = L.y + Math.min(L.h / 2, 36);
    return { from: { x: right ? L.x : L.x + L.w, y: fy }, to: { x: right ? b.x + b.w : b.x, y: clamp(fy, b.y + 12, b.y + b.h - 12) }, dot: false };
  }
  const near = (r: { x: number; y: number; w: number; h: number }, px: number, py: number) => ({ x: clamp(px, r.x, r.x + r.w), y: clamp(py, r.y, r.y + r.h) });
  const to = near(b, L.x + L.w / 2, L.y + L.h / 2);
  return { from: near(L, to.x, to.y), to, dot: false };
}

/** The nearest point on the grid. */
export const snapToGrid = (v: number, grid: number = BOARD.grid) => Math.round(v / grid) * grid;

/**
 * Where a frame dropped at a point of the board goes in a section: the index among its frames,
 * not counting the frame being moved. The row nearest the point, then the gap nearest it; in a
 * row of one frame, before or after it by which way the point is furthest off its middle.
 */
export function dropIndex(section: LaidSection, frameId: string | null, bx: number, by: number): number {
  const others = section.frames.filter((f) => f.id !== frameId);
  if (!others.length) return 0;
  // Rows: frames that share a top.
  const rows: LaidFrame[][] = [];
  for (const f of others) { const r = rows.find((row) => row[0].y === f.y); if (r) r.push(f); else rows.push([f]); }
  const dist = (r: LaidFrame[]) => { const top = r[0].y, bottom = Math.max(...r.map((f) => f.y + f.h)); return by < top ? top - by : by > bottom ? by - bottom : 0; };
  const row = rows.reduce((a, b) => (dist(b) < dist(a) ? b : a));
  // A frame alone in its row, as in a section wrapped to one frame a row: before it or after it by
  // the way the point is furthest from its middle, for its size, across or down.
  if (row.length === 1) {
    const f = row[0], dx = (bx - (f.x + f.w / 2)) / f.w, dy = (by - (f.y + f.h / 2)) / f.h;
    return others.indexOf(f) + ((Math.abs(dy) > Math.abs(dx) ? dy : dx) > 0 ? 1 : 0);
  }
  const before = row.findIndex((f) => bx < f.x + f.w / 2);
  const at = before === -1 ? row[row.length - 1] : row[before];
  return others.indexOf(at) + (before === -1 ? 1 : 0);
}

// ── a sheet to start from ─────────────────────────────────────────────────────
// Foundations, Components and Pages, drawn only with the tokens, so they follow the Swatch.

const SHEET_CSS = `.sheet{padding:96px 120px}
.eyebrow{font:600 13px/1 var(--font-mono);letter-spacing:.14em;text-transform:uppercase;color:var(--color-primary);margin:0 0 16px}
.title{font:700 64px/1.05 var(--font-display);letter-spacing:-.02em;margin:0 0 16px}
.lede{font-size:20px;line-height:1.5;max-width:680px;margin:0 0 56px;color:color-mix(in srgb,var(--color-text) 78%,transparent)}
code{font:13px/1.4 var(--font-mono);color:color-mix(in srgb,var(--color-text) 70%,transparent)}`;

/** The buttons on the Foundations tab's "Buttons and fields". */
const CONTROLS_CSS = `.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:48px;padding:0 24px;border-radius:var(--radius);font:600 16px/1 var(--font-body);text-decoration:none;border:1.5px solid transparent;white-space:nowrap}
.btn.primary{background:var(--color-primary);color:var(--color-on-primary)}
.btn.secondary{background:var(--color-secondary);color:var(--color-on-secondary)}
.btn.ghost{border-color:currentColor;color:var(--color-text)}
.btn.on{background:var(--color-on-primary);color:var(--color-primary)}
h1,h2,h3{font-family:var(--font-display);letter-spacing:-.02em;margin:0}
.actions{display:flex;gap:16px;flex-wrap:wrap}`;

/** The sections a new sheet starts with, from the brand: "brand", or nothing for "blank". */
export function designStarter(start: "brand" | "blank", o: { brand: string; hasLogo: boolean; now: string }): DesignSection[] {
  if (start === "blank") return [{ id: "s1", name: "Pages", tab: "t1", frames: [] }];
  const b = esc(o.brand || "Your brand");
  const frame = (id: string, name: string, width: number, html: string, css: string, note?: string): DesignFrame => ({ id, name, width, html, css, ...(note ? { note } : {}), starter: ["html", "css"], updatedAt: o.now });
  const swatchChip = (role: string, label: string) => `<figure><div class="chip" style="background:var(--color-${role})"></div><figcaption><b>${label}</b><code>--color-${role}</code></figcaption></figure>`;
  const pair = (role: string, label: string) => `<div class="pair" style="background:var(--color-${role});color:var(--color-on-${role})"><b>Aa</b> Text on ${label.toLowerCase()}</div>`;
  return [
    {
      id: "s1", tab: "t1", name: "Foundations", note: "The brand as the site uses it. The colours and fonts follow the Swatch.",
      frames: [
        frame("f1", "Colours", 1440,
          `<main class="sheet">\n  <p class="eyebrow">Foundations</p>\n  <h1 class="title">Colours</h1>\n  <p class="lede">Every colour in this design comes from the Swatch. Change the Swatch, and the whole design follows.</p>\n  <div class="grid">\n    ${[["primary", "Primary"], ["secondary", "Secondary"], ["accent", "Accent"], ["neutral", "Neutral"], ["background", "Background"], ["text", "Text"]].map(([r, l]) => swatchChip(r, l)).join("\n    ")}\n  </div>\n  <div class="pairs">\n    ${[["primary", "Primary"], ["secondary", "Secondary"], ["accent", "Accent"], ["neutral", "Neutral"]].map(([r, l]) => pair(r, l)).join("\n    ")}\n  </div>\n</main>`,
          `${SHEET_CSS}\n.grid{display:grid;grid-template-columns:repeat(6,1fr);gap:24px}\nfigure{margin:0}\n.chip{height:160px;border-radius:var(--radius);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--color-text) 12%,transparent)}\nfigcaption{display:grid;gap:4px;margin-top:12px;font-size:15px}\n.pairs{display:grid;grid-template-columns:repeat(4,1fr);gap:24px;margin-top:48px}\n.pair{padding:28px 24px;border-radius:var(--radius);font-size:16px}\n.pair b{font:700 32px/1 var(--font-display);margin-right:8px}`),
        frame("f2", "Type", 1440,
          `<main class="sheet">\n  <p class="eyebrow">Foundations</p>\n  <h1 class="title">Type</h1>\n  <p class="lede">Headings in the display font, everything else in the body font.</p>\n  <div class="row"><span>Display 72</span><p class="d1">${b}, said big</p></div>\n  <div class="row"><span>Heading 48</span><p class="h2">A heading for a section</p></div>\n  <div class="row"><span>Heading 32</span><p class="h3">A heading for a card</p></div>\n  <div class="row"><span>Body 18</span><p class="b">Body text for the paragraphs that explain. It reads easily at length, with room between the lines.</p></div>\n  <div class="row"><span>Small 14</span><p class="s">Small print, captions and labels.</p></div>\n  <div class="row"><span>Mono 14</span><p class="m">Numbers and code: 1,240 orders</p></div>\n</main>`,
          `${SHEET_CSS}\n.row{display:grid;grid-template-columns:200px 1fr;align-items:baseline;gap:32px;padding:28px 0;border-top:1px solid color-mix(in srgb,var(--color-text) 10%,transparent)}\n.row span{font:500 14px/1 var(--font-mono);color:color-mix(in srgb,var(--color-text) 65%,transparent)}\n.row p{margin:0}\n.d1{font:700 72px/1.05 var(--font-display);letter-spacing:-.02em}\n.h2{font:700 48px/1.1 var(--font-display);letter-spacing:-.02em}\n.h3{font:600 32px/1.2 var(--font-display)}\n.b{font-size:18px;line-height:1.6;max-width:720px}\n.s{font-size:14px}\n.m{font:14px/1.4 var(--font-mono)}`),
        frame("f3", "Buttons and fields", 1440,
          `<main class="sheet">\n  <p class="eyebrow">Foundations</p>\n  <h1 class="title">Buttons and fields</h1>\n  <p class="lede">One main action on a screen, in the primary colour. The rest are quieter.</p>\n  <div class="actions"><a class="btn primary" href="#">Get started</a><a class="btn secondary" href="#">Learn more</a><a class="btn ghost" href="#">Contact us</a></div>\n  <div class="split">\n    <form class="form" action="#">\n      <label>Email<input type="email" placeholder="you@example.com"></label>\n      <label>Message<textarea rows="3" placeholder="How can we help?"></textarea></label>\n      <button class="btn primary" type="button">Send</button>\n    </form>\n    <article class="card"><div class="pic" role="img" aria-label="A picture"></div><h3>A card</h3><p>A short line on what this is, and why it matters.</p><a href="#">Read more</a></article>\n  </div>\n</main>`,
          `${SHEET_CSS}\n${CONTROLS_CSS}\n.split{display:grid;grid-template-columns:1fr 1fr;gap:48px;margin-top:56px;align-items:start}\n.form{display:grid;gap:20px}\nlabel{display:grid;gap:8px;font-weight:600;font-size:14px}\ninput,textarea{font:16px/1.4 var(--font-body);padding:12px 14px;border-radius:var(--radius-sm);border:1.5px solid color-mix(in srgb,var(--color-text) 25%,transparent);background:var(--color-background);color:var(--color-text)}\n.form .btn{justify-self:start;border:0}\n.card{border-radius:var(--radius);overflow:hidden;box-shadow:0 1px 0 color-mix(in srgb,var(--color-text) 8%,transparent),0 12px 32px -16px color-mix(in srgb,var(--color-text) 30%,transparent)}\n.pic{aspect-ratio:16/9;background:linear-gradient(135deg,var(--color-accent),var(--color-primary))}\n.card h3{font-size:24px;margin:24px 24px 8px}\n.card p{margin:0 24px 16px;color:color-mix(in srgb,var(--color-text) 78%,transparent)}\n.card a{display:inline-block;margin:0 24px 24px;color:var(--color-primary);font-weight:600}`),
      ],
    },
    // Filled by designStartOps: the Header and Footer components, and Home made of blocks.
    { id: "s2", tab: "t1", name: "Components", note: "The parts every page shares. Change one here, and every page that places it changes.", frames: [] },
    { id: "s3", tab: "t2", name: "Pages", note: "Whole pages, on a computer and on a phone. Each dashed box is a slot to fill with the business's own words or pictures.", frames: [] },
  ];
}

/**
 * The rest of a brand sheet's start, as changes made by knitted: the Header and Footer copied
 * from blocks into the sheet's components (its logo, and the year and brand in the small print,
 * the only words it knows are true), and Home built from blocks between them, with its phone
 * version, both marked Draft. Nothing else is filled: an empty slot is a dashed box with its name.
 */
export function designStartOps(start: "brand" | "blank", o: { brand: string; hasLogo: boolean; now: string }): DesignOp[] {
  if (start === "blank") return [];
  const brand = (o.brand || "Your brand").trim();
  const logo = o.hasLogo ? { logo: { src: "yarn:logo", alt: brand } } : {};
  const noLogo = (frame: string, path: string): DesignOp[] => (o.hasLogo ? [] : [{ op: "editFrame", frameId: frame, ops: [{ op: "set", path, src: "" }] }]);
  return [
    { op: "copyBlock", block: "header", name: "Header", ways: ["With a button"], section: "s2" },
    { op: "copyBlock", block: "footer", name: "Footer", ways: ["Simple"], section: "s2" },
    ...noLogo("Header, With a button", "Logo"), ...noLogo("Footer, Simple", "Top/Logo"),
    ...(o.hasLogo ? [{ op: "updateComponent", component: "Header", slots: logo } as DesignOp] : []),
    { op: "updateComponent", component: "Footer", slots: { ...logo, "small print": `© ${o.now.slice(0, 4)} ${brand}` } },
    { op: "addPage", section: "s3", name: "Home", blocks: [{ block: "hero", way: "Split" }, { block: "features", way: "3 across" }, { block: "call-to-action", way: "Band" }] },
    { op: "addLabel", style: "status", status: "Draft", frame: "Home" },
    { op: "addLabel", style: "status", status: "Draft", frame: "Home, mobile" },
  ];
}

/**
 * A new sheet's tabs, sections and labels. From the brand: a Foundations tab (the foundations and
 * the shared components) and a Pages tab under a Title; designStartOps fills them. Blank: one tab.
 */
export function designStartSheet(start: "brand" | "blank", o: { brand: string; hasLogo: boolean; now: string }): { tabs: DesignTab[]; sections: DesignSection[]; labels: DesignLabel[] } {
  const sections = designStarter(start, o);
  if (start === "blank") return { tabs: [{ id: "t1", name: "Pages" }], sections, labels: [] };
  return {
    tabs: [{ id: "t1", name: "Foundations" }, { id: "t2", name: "Pages" }],
    sections,
    labels: [{ id: "l1", tab: "t2", x: 0, y: -480, text: `${(o.brand || "Your brand").trim()} website`, style: "title", on: { section: "s3" }, updatedAt: o.now }],
  };
}
