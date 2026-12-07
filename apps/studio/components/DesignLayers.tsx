"use client";

// A page made of layers, on a design sheet, as a person changes it: picked on the board (click,
// click again, double-click to go a level deeper, Cmd or Ctrl-click for the deepest, Esc back up),
// its tree in the Layers panel, the picked layer's settings in the pane in the brand's own terms
// (a style of the type scale, a colour role, a step of the spacing scale), what is different on a
// phone or a tablet grouped at the bottom, and its words typed where they are. Every change is one
// editFrame op on the page, so Undo takes each one back, whoever made it.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import {
  COLOR_ROLES, LAYER_DEVICE_PROPS, LAYER_PROPS, SPACE_PX, TEXT_STYLES, TEXT_STYLE_NAMES, addPlace, checkLayers, colorFor, hasChildren, layerById, moveOp, propsOn,
  type ColorRole, type Layer, type LayerDevice, type LayerOp, type LayerType, type Swatch, type TextStyle,
} from "@knitted/core";
import { Button, IconButton, Input, Menu, SegmentedControl, Select, Slider, Switch, Textarea, icons, type MenuItems } from "@knitted/ui";

const { AlertTriangle, ChevronDown, ChevronRight, Columns3, Copy, Diamond, Eye, EyeOff, Image, LayoutGrid, Link2, Minus, MoreHorizontal, MoveVertical, PanelLeft, PanelRight, Pencil, Plus, Puzzle, RectangleHorizontal, RotateCcw, Rows3, Shapes, TextCursorInput, Trash2, Type, X } = icons;

// ── what each layer is called ─────────────────────────────────────────────────
export const LAYER_WORDS: Record<LayerType, string> = { stack: "Stack", grid: "Grid", text: "Text", image: "Picture", button: "Button", field: "Field", icon: "Icon", divider: "Divider", spacer: "Space", piece: "Pattern or part", use: "Component" };
/** A few words on what a stack or a grid is, beside its name. */
const kindOf = (l: Layer) => (l.type === "stack" ? l.dir : l.type === "grid" ? (l.min ? "columns that fit" : `${l.cols} column${l.cols === 1 ? "" : "s"}`) : l.type === "piece" ? l.kind : l.type === "use" ? l.way ?? "" : "");
export function LayerIcon({ l, size = 14 }: { l: Layer; size?: number }) {
  const I = l.type === "stack" ? (l.dir === "row" ? Columns3 : Rows3) : l.type === "grid" ? LayoutGrid : l.type === "text" ? Type : l.type === "image" ? Image
    : l.type === "button" ? RectangleHorizontal : l.type === "field" ? TextCursorInput : l.type === "icon" ? Shapes : l.type === "divider" ? Minus : l.type === "spacer" ? MoveVertical : l.type === "use" ? Diamond : Puzzle;
  return <I size={size} aria-hidden className="layer-icon" />;
}

// ── where layers are on the board ─────────────────────────────────────────────
export interface LayerBox { x: number; y: number; w: number; h: number }
const frameBoxEl = (frameId: string) => document.querySelector(`[data-frame-box="${CSS.escape(frameId)}"]`);
const docIn = (box: Element | null) => (box?.querySelector("iframe") as HTMLIFrameElement | null)?.contentDocument ?? null;
const idOfEl = (el: Element) => { for (const c of el.classList) if (/^k[0-9a-z]+$/.test(c)) return c.slice(1); return null; };
const layerEl = (frameId: string, id: string) => docIn(frameBoxEl(frameId))?.querySelector(`[data-k].k${id}`) ?? null;

/**
 * The layers under a point on the screen, in a frame drawn live, from the page down to the
 * deepest, by id. Read from where each layer is drawn, not by hit-testing: the frame is inert.
 */
export function layersAt(frameId: string, width: number, cx: number, cy: number): string[] {
  const box = frameBoxEl(frameId), doc = docIn(box);
  if (!box || !doc) return [];
  const r = box.getBoundingClientRect(), k = r.width / width || 1;
  const x = (cx - r.left) / k, y = (cy - r.top) / k;
  let best: Element | null = null, deep = -1;
  for (const el of doc.querySelectorAll("[data-k]")) {
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height || x < b.left || x > b.right || y < b.top || y > b.bottom) continue;
    let d = 0;
    for (let p = el.parentElement; p; p = p.parentElement) if (p.hasAttribute("data-k")) d++;
    if (d >= deep) { best = el; deep = d; }
  }
  const out: string[] = [];
  for (let el: Element | null = best; el; el = el.parentElement) { const id = el.hasAttribute("data-k") ? idOfEl(el) : null; if (id) out.unshift(id); }
  return out;
}
/** Where a layer is drawn in a frame, in the frame's own pixels: null when it is not drawn live, or not shown. */
export function layerBox(frameId: string, id: string): LayerBox | null {
  const el = layerEl(frameId, id);
  if (!el) return null;
  const b = el.getBoundingClientRect();
  return b.width || b.height ? { x: b.left, y: b.top, w: b.width, h: b.height } : null;
}
/** A layer's path, as the page drawn in a frame has it. */
export const layerPath = (frameId: string, id: string) => layerEl(frameId, id)?.getAttribute("data-k") ?? null;
/** The same, by its path, for a model's marks. */
export function pathBox(frameId: string, path: string): LayerBox | null {
  const el = docIn(frameBoxEl(frameId))?.querySelector(`[data-k="${CSS.escape(path)}"]`);
  if (!el) return null;
  const b = el.getBoundingClientRect();
  return b.width || b.height ? { x: b.left, y: b.top, w: b.width, h: b.height } : null;
}

/**
 * What a press picks, from the layers under it (the page first): the one at the level of the
 * layer picked now, or the top level when none is; with Cmd or Ctrl, the deepest. Null: the page.
 */
export function pickFrom(under: string[], pickedDepth: number | null, deepest: boolean): string | null {
  if (under.length < 2) return null;
  if (deepest) return under[under.length - 1];
  return under[Math.min(Math.max(1, pickedDepth ?? 1), under.length - 1)];
}
/** A double-click: one level deeper than the layer picked, where the cursor is. Null: nothing deeper. */
export function digFrom(under: string[], picked: string | null): string | null {
  const i = picked ? under.indexOf(picked) : 0;
  if (i < 0) return pickFrom(under, null, false);
  return under[i + 1] ?? null;
}

// ── the outlines over a frame ─────────────────────────────────────────────────
export interface LayerMark extends LayerBox { key: string; kind: "pick" | "level" | "hover" | "twin" | "model"; tag?: string; color?: string }
/** Drawn over a frame and never in the way: the picked layer, the level it is in, the one under the cursor, and a model's. */
export function LayerMarks({ marks, z }: { marks: LayerMark[]; z: number }) {
  if (!marks.length) return null;
  return (
    <div className="layer-marks" aria-hidden>
      {marks.map((m) => (
        <div key={m.key} className="layer-mark" data-kind={m.kind} data-top={m.y * z < 22 || undefined} style={{ left: m.x, top: m.y, width: m.w, height: m.h, ...(m.color ? { "--model": m.color } : {}) } as CSSProperties}>
          {m.tag && <span className="layer-mark-tag">{m.tag}</span>}
        </div>
      ))}
    </div>
  );
}

// ── typing in place ───────────────────────────────────────────────────────────
/** The page's own fonts, copied once into the studio's page, so words typed over it are in them. */
function borrowFonts(doc: Document) {
  const rules: string[] = [];
  for (const sheet of doc.styleSheets) {
    let list: CSSRuleList;
    try { list = sheet.cssRules; } catch { continue; }
    for (const r of list) if (r instanceof doc.defaultView!.CSSFontFaceRule || r.constructor.name === "CSSFontFaceRule") rules.push(r.cssText);
  }
  if (!rules.length) return;
  let el = document.getElementById("layer-type-fonts") as HTMLStyleElement | null;
  if (!el) { el = document.createElement("style"); el.id = "layer-type-fonts"; document.head.append(el); }
  const have = new Set(el.textContent?.split("\n") ?? []);
  const add = rules.filter((r) => !have.has(r));
  if (add.length) el.textContent = [...have, ...add].filter(Boolean).join("\n");
}
const LOOK = ["font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing", "text-transform", "text-align", "color", "padding-top", "padding-right", "padding-bottom", "padding-left"] as const;

/**
 * A text layer's or a button's words, typed where they are: a field laid over it in its own font
 * and size. Enter, or a click away, keeps them; Esc leaves them as they were.
 */
export function TypeInPlace({ frameId, id, text, label, onDone }: { frameId: string; id: string; text: string; label: string; onDone: (text: string | null) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const [at, setAt] = useState<{ box: LayerBox; style: CSSProperties } | null>(null);
  const [value, setValue] = useState(text);
  useLayoutEffect(() => {
    const el = layerEl(frameId, id) as HTMLElement | null;
    const box = layerBox(frameId, id);
    if (!el || !box) { onDone(null); return; }
    const doc = el.ownerDocument;
    borrowFonts(doc);
    // A button's words are in a span inside it: its look is the button's.
    const cs = doc.defaultView!.getComputedStyle(el);
    const style: Record<string, string> = {};
    for (const k of LOOK) style[k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = cs.getPropertyValue(k);
    // Measured from the frame, which React does not draw: the field is placed once it is known.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAt({ box, style: style as CSSProperties });
    const was = el.style.visibility;
    el.style.visibility = "hidden";
    return () => { el.style.visibility = was; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameId, id]);
  useEffect(() => { const t = ref.current; if (t) { t.focus(); t.select(); } }, [at]);
  // As tall as the words need, never less than the layer was.
  useLayoutEffect(() => { const t = ref.current; if (t && at) { t.style.height = "auto"; t.style.height = `${Math.max(at.box.h, t.scrollHeight)}px`; } }, [value, at]);
  const finish = (keep: boolean) => { if (done.current) return; done.current = true; onDone(keep && value !== text ? value : null); };
  if (!at) return null;
  return (
    <textarea ref={ref} className="layer-type" aria-label={label} value={value} spellCheck
      style={{ ...at.style, left: at.box.x, top: at.box.y, width: Math.max(at.box.w, 24), minHeight: at.box.h }}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(true)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); finish(false); }
        else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); finish(true); }
      }} />
  );
}

// ── adding ────────────────────────────────────────────────────────────────────
/** A new layer of each kind, ready to show: something to see and to write over. */
export const NEW_LAYER: Record<Exclude<LayerType, "image" | "piece" | "use">, () => Record<string, unknown>> = {
  stack: () => ({ stack: "column", gap: 4, children: [{ text: "Something new", style: "h3" }, { text: "A sentence or two about it.", style: "body" }] }),
  grid: () => ({ grid: 3, gap: 5, children: [1, 2, 3].map((n) => ({ stack: "column", name: `Card ${n}`, gap: 2, pad: 5, radius: "md", border: "neutral", children: [{ text: "A title", style: "h4" }, { text: "A sentence or two about it.", style: "body" }] })) }),
  text: () => ({ text: "New text", style: "body" }),
  button: () => ({ button: "Find out more", variant: "secondary" }),
  field: () => ({ field: "text", label: "Your name" }),
  icon: () => ({ icon: "circle-check" }),
  divider: () => ({ divider: true }),
  spacer: () => ({ spacer: 4 }),
};
/** Where Add puts a layer, in words: inside the one picked, after it, or at the end of the page. */
export function addWords(page: Layer, picked: string | null, pageName: string): string {
  const p = addPlace(page, picked);
  const into = p.parent === page.id ? pageName : layerById(page, p.parent)?.layer.name ?? pageName;
  return p.after ? `Add after ${p.after}, in ${into}` : p.parent === page.id ? `Add at the end of ${pageName}` : `Add inside ${into}`;
}
/** The Add menu: the kinds of layer, each with what it is. */
export function addItems(o: { add: (type: Exclude<LayerType, "image" | "piece" | "use">) => void; pick: (kind: "yarn" | "pattern" | "part") => void }): MenuItems {
  const icon = (type: LayerType, extra: Record<string, unknown> = {}) => <LayerIcon l={{ type, id: "", name: "", ...extra } as unknown as Layer} />;
  return [
    { label: "Stack", hint: "A row or a column", icon: icon("stack", { dir: "column" }), onSelect: () => o.add("stack") },
    { label: "Grid", hint: "Columns that wrap", icon: icon("grid"), onSelect: () => o.add("grid") },
    { label: "Text", hint: "In a style of the brand's", icon: icon("text"), onSelect: () => o.add("text") },
    { label: "Picture", hint: "From Yarn", icon: icon("image"), onSelect: () => o.pick("yarn") },
    { label: "Button", icon: icon("button"), onSelect: () => o.add("button") },
    { label: "Field", hint: "For a form", icon: icon("field"), onSelect: () => o.add("field") },
    { label: "Icon", icon: icon("icon"), onSelect: () => o.add("icon") },
    { label: "Divider", icon: icon("divider"), onSelect: () => o.add("divider") },
    { label: "Space", icon: icon("spacer"), onSelect: () => o.add("spacer") },
    "separator",
    { label: "A pattern", hint: "From this project, as it is", icon: icon("piece"), onSelect: () => o.pick("pattern") },
    { label: "A part", hint: "A saved piece of a pattern", icon: icon("piece"), onSelect: () => o.pick("part") },
  ];
}

/** What can be done to a layer, from its menu in the panel and the pane. */
export function layerMenu(l: Layer, o: { rename?: () => void; edit: Edit; onPick: (id: string | null) => void; parentId: string | null; path: string }): MenuItems {
  const path = `#${l.id}`;
  return [
    ...(o.rename ? [{ label: "Rename", icon: <Pencil size={14} />, shortcut: "F2", onSelect: o.rename }] : []),
    { label: "Duplicate", icon: <Copy size={14} />, shortcut: "Ctrl+D", onSelect: () => void o.edit([{ op: "duplicate", path }], `Duplicated ${l.name}`) },
    { label: "Wrap in a stack", icon: <Rows3 size={14} />, onSelect: () => void o.edit([{ op: "wrap", paths: [path] }], `Wrapped ${l.name} in a stack`) },
    { label: "Copy path", icon: <Link2 size={14} />, hint: "Its name from the page down, for your model", onSelect: () => void navigator.clipboard?.writeText(o.path) },
    { label: l.hidden ? "Show" : "Hide", icon: l.hidden ? <Eye size={14} /> : <EyeOff size={14} />, onSelect: () => void o.edit([{ op: "set", path, hidden: l.hidden ? null : true }], l.hidden ? `Showing ${l.name}` : `Hid ${l.name}`) },
    "separator",
    { label: "Delete", icon: <Trash2 size={14} />, danger: true, shortcut: "Del", onSelect: async () => { if (await o.edit([{ op: "remove", path }], `Deleted ${l.name}`)) o.onPick(o.parentId); } },
  ];
}
export type Edit = (ops: LayerOp[], said?: string) => Promise<boolean>;

// ── the Layers panel ──────────────────────────────────────────────────────────
interface Row { l: Layer; depth: number; parent: string; open: boolean }
/** How deep the tree is open at first: a page's parts and what they hold, so its shape shows. */
const OPEN_AT_FIRST = 2;
/**
 * The rows the tree shows: the page's layers, and the layers in each one open. `chosen` is what the
 * person opened or closed; the rest are open down to OPEN_AT_FIRST.
 */
function rowsOf(page: Layer, chosen: ReadonlyMap<string, boolean>): Row[] {
  const out: Row[] = [];
  const walk = (l: Layer, depth: number) => {
    if (!hasChildren(l)) return;
    for (const c of l.children) {
      const isOpen = hasChildren(c) && (chosen.get(c.id) ?? depth < OPEN_AT_FIRST);
      out.push({ l: c, depth, parent: l.id, open: isOpen });
      if (isOpen) walk(c, depth + 1);
    }
  };
  walk(page, 0);
  return out;
}
type Drop = { id: string; where: "before" | "after" | "inside" };

/**
 * The tree of the page picked, docked beside the board on the side the person pinned it to:
 * each layer's kind and name, picked as on the board. Drag to reorder, or into a stack; double-
 * click or F2 renames; the arrow keys walk it, Enter goes in, Esc goes out, Delete removes,
 * Ctrl or Cmd+D duplicates.
 */
export function LayersPanel({ side, onSide, onClose, page, pageName, picked, onPick, edit, add, modelPaths, empty }: {
  side: "left" | "right"; onSide: (s: "left" | "right") => void; onClose: () => void;
  /** The page's layers, once here: null with no page picked, or while they load. */
  page: Layer | null; pageName: string; picked: string | null; onPick: (id: string | null) => void; edit: Edit;
  /** The Add menu, with the words for where it adds. */
  add: { items: MenuItems; words: string } | null;
  /** The paths a model is changing now. */
  modelPaths: Set<string>;
  /** What to say with no page of layers picked. */
  empty: ReactNode;
}) {
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const tree = useRef<HTMLUListElement>(null);
  const found = page && picked ? layerById(page, picked) : null;
  // The layers round the one picked are open, so it shows.
  useEffect(() => {
    if (!found) return;
    const want = found.chain.slice(1, -1).map((l) => l.id).filter((id) => chosen.get(id) === false);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (want.length) setChosen((m) => new Map([...m, ...want.map((id) => [id, true] as const)]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, page]);
  const rows = useMemo(() => (page ? rowsOf(page, chosen) : []), [page, chosen]);
  const paths = useMemo(() => {
    const m = new Map<string, string>();
    if (page) { const walk = (l: Layer, p: string) => { m.set(l.id, p); if (hasChildren(l)) for (const c of l.children) walk(c, p ? `${p}/${c.name}` : c.name); }; walk(page, ""); }
    return m;
  }, [page]);
  // The keys move the focus with the pick.
  useEffect(() => {
    const t = tree.current;
    if (!t || !t.contains(document.activeElement) || renaming) return;
    (t.querySelector(`[data-id="${picked}"]`) as HTMLElement | null)?.focus();
  }, [picked, rows, renaming]);
  const toggle = (id: string, to?: boolean) => {
    const now = rows.find((r) => r.l.id === id)?.open ?? false;
    setChosen((m) => new Map(m).set(id, to ?? !now));
  };
  const rename = async (l: Layer, name: string) => {
    setRenaming(null);
    const v = name.trim();
    if (v && v !== l.name) await edit([{ op: "rename", path: `#${l.id}`, name: v }]);
  };
  const keys = (e: ReactKeyboardEvent) => {
    if (!page || renaming || (e.target as HTMLElement).tagName === "INPUT") return;
    const i = rows.findIndex((r) => r.l.id === picked), r = rows[i];
    const go = (id: string | null | undefined) => { if (id !== undefined) { e.preventDefault(); e.stopPropagation(); onPick(id); } };
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "ArrowDown") go(rows[Math.min(rows.length - 1, i + 1)]?.l.id);
    else if (e.key === "ArrowUp") go(rows[Math.max(0, i - 1)]?.l.id);
    else if (e.key === "Home") go(rows[0]?.l.id);
    else if (e.key === "End") go(rows[rows.length - 1]?.l.id);
    else if (!r) return;
    else if (e.key === "ArrowRight" || e.key === "Enter") {
      e.preventDefault(); e.stopPropagation();
      if (!hasChildren(r.l) || !r.l.children.length) return;
      // Right opens it, then goes in; Enter goes straight in.
      if (e.key === "ArrowRight" && !r.open) toggle(r.l.id, true);
      else { toggle(r.l.id, true); onPick(r.l.children[0].id); }
    } else if (e.key === "ArrowLeft") {
      e.preventDefault(); e.stopPropagation();
      if (r.open) toggle(r.l.id, false); else if (r.parent !== page.id) onPick(r.parent);
    } else if (e.key === "Escape") go(r.parent === page.id ? null : r.parent);
    else if (e.key === "F2") { e.preventDefault(); e.stopPropagation(); setRenaming(r.l.id); }
    else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault(); e.stopPropagation();
      const next = rows[i + 1]?.parent === r.parent ? rows[i + 1].l.id : rows[i - 1]?.l.id ?? null;
      void edit([{ op: "remove", path: `#${r.l.id}` }], `Deleted ${r.l.name}`).then((ok) => { if (ok) onPick(next === r.l.id ? null : next); });
    } else if (mod && (e.key === "d" || e.key === "D")) { e.preventDefault(); e.stopPropagation(); void edit([{ op: "duplicate", path: `#${r.l.id}` }], `Duplicated ${r.l.name}`); }
  };
  const zone = (e: React.DragEvent, r: Row): Drop["where"] => {
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect(), f = (e.clientY - b.top) / b.height;
    if (hasChildren(r.l)) return f < 0.25 ? "before" : f > 0.75 ? "after" : "inside";
    return f < 0.5 ? "before" : "after";
  };
  const crumbs = found ? found.chain : [];
  return (
    <aside className="layers-panel" data-side={side} aria-label="Layers">
      <div className="layers-head">
        <h2 className="label">Layers</h2>
        <span className="layers-head-space" />
        {add && <Menu label={add.words} trigger={<Button size="sm" disabled={!page}><Plus size={14} aria-hidden /> Add</Button>} items={add.items} />}
        <IconButton label={side === "left" ? "Pin on the right" : "Pin on the left"} hint="The Layers panel stays on the side you pin it to." onClick={() => onSide(side === "left" ? "right" : "left")}>
          {side === "left" ? <PanelRight size={16} /> : <PanelLeft size={16} />}
        </IconButton>
        <IconButton label="Close the Layers panel" shortcut="Alt+L" onClick={onClose}><X size={16} /></IconButton>
      </div>
      {page && (
        <nav className="layers-crumbs body-sm" aria-label="Where the picked layer is">
          <button type="button" className="link-quiet" onClick={() => onPick(null)} aria-current={!found || undefined}>{pageName}</button>
          {crumbs.slice(1).map((l, i, all) => (
            <span key={l.id}><ChevronRight size={11} aria-hidden />{i === all.length - 1 ? <b aria-current="true">{l.name}</b> : <button type="button" className="link-quiet" onClick={() => onPick(l.id)}>{l.name}</button>}</span>
          ))}
        </nav>
      )}
      {!page ? <div className="layers-empty body-sm">{empty}</div> : !rows.length ? <p className="layers-empty body-sm">The page is empty. Add a layer to start it.</p> : (
        <ul ref={tree} className="layers-tree" role="tree" aria-label={`The layers of ${pageName}`} onKeyDown={keys}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); }}>
          {rows.map((r, i) => {
            const l = r.l, isPicked = l.id === picked;
            const focusable = isPicked || (!found && i === 0);
            return (
              <li key={l.id} role="treeitem" data-id={l.id} aria-level={r.depth + 1} aria-selected={isPicked} aria-expanded={hasChildren(l) && l.children.length ? r.open : undefined}
                tabIndex={focusable ? 0 : -1} className="layers-row" data-picked={isPicked || undefined} data-hidden={l.hidden || undefined}
                data-drop={drop?.id === l.id ? drop.where : undefined} data-dragging={dragging === l.id || undefined}
                style={{ "--depth": r.depth } as CSSProperties}
                draggable={renaming !== l.id}
                onClick={() => onPick(l.id)} onDoubleClick={(e) => { e.stopPropagation(); setRenaming(l.id); }}
                onDragStart={(e) => { e.dataTransfer.setData("text/plain", l.id); e.dataTransfer.effectAllowed = "move"; setDragging(l.id); }}
                onDragEnd={() => { setDragging(null); setDrop(null); }}
                onDragOver={(e) => {
                  if (!dragging || !page) return;
                  const where = zone(e, r);
                  if (!moveOp(page, dragging, l.id, where)) { if (drop) setDrop(null); return; }
                  e.preventDefault(); e.dataTransfer.dropEffect = "move";
                  if (drop?.id !== l.id || drop.where !== where) setDrop({ id: l.id, where });
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = dragging, at = drop;
                  setDragging(null); setDrop(null);
                  const op = id && at && page ? moveOp(page, id, at.id, at.where) : null;
                  const moved = id && page ? layerById(page, id)?.layer.name : "";
                  if (op) void edit([op], `Moved ${moved}`).then((ok) => { if (ok && id) onPick(id); });
                }}>
                <span className="layers-twist" aria-hidden onClick={(e) => { if (hasChildren(l) && l.children.length) { e.stopPropagation(); toggle(l.id); } }}>
                  {hasChildren(l) && l.children.length ? (r.open ? <ChevronDown size={12} /> : <ChevronRight size={12} />) : null}
                </span>
                <LayerIcon l={l} />
                {renaming === l.id
                  ? <input className="layers-rename" aria-label={`New name for ${l.name}`} defaultValue={l.name} autoFocus onFocus={(e) => e.currentTarget.select()}
                      onClick={(e) => e.stopPropagation()} onBlur={(e) => void rename(l, e.currentTarget.value)}
                      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setRenaming(null); }} />
                  : <span className="layers-name">{l.name}</span>}
                {kindOf(l) && renaming !== l.id && <em className="layers-kind">{kindOf(l)}</em>}
                {modelPaths.has(paths.get(l.id) ?? "\u0000") && <i className="layers-model" title="Your model is changing it" />}
                {l.hidden && <span className="layers-hidden">Hidden</span>}
                <span className="layers-row-menu" onClick={(e) => e.stopPropagation()}>
                  <Menu trigger={<IconButton label={`Actions for ${l.name}`} tabIndex={-1}><MoreHorizontal size={14} /></IconButton>}
                    items={layerMenu(l, { rename: () => setRenaming(l.id), edit, onPick, parentId: r.parent === page.id ? null : r.parent, path: paths.get(l.id) ?? l.name })} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {page && rows.length > 0 && (
        <p className="layers-keys body-sm" aria-hidden><span><kbd>↑</kbd><kbd>↓</kbd> Move</span><span><kbd>Enter</kbd> In</span><span><kbd>Esc</kbd> Out</span><span><kbd>Del</kbd> Delete</span><span><kbd>F2</kbd> Rename</span></p>
      )}
    </aside>
  );
}

// ── the pane: the picked layer, in the brand's own terms ──────────────────────
const LABEL: Record<string, string> = {
  dir: "Direction", gap: "Gap", pad: "Padding", align: "Align", justify: "Spread", wrap: "Wrap onto new lines", width: "Width", minHeight: "Least height", fill: "Fill",
  image: "Picture behind it", radius: "Corners", border: "Border", shadow: "Shadow", tag: "On the page, it is", link: "Goes to, when pressed", collapse: "Becomes a column",
  cols: "Columns", min: "Narrowest column", text: "Words", style: "Style", color: "Colour", measure: "Line length", src: "Picture", alt: "What it shows",
  fit: "Fit", ratio: "Shape", href: "Goes to", variant: "Kind", size: "Size", icon: "Icon", kind: "Kind", label: "Label", placeholder: "Grey words in it",
  options: "Choices", ref: "Which", hidden: "Show it",
};
const CHOICE: Record<string, string> = {
  row: "Row", column: "Column", start: "Start", center: "Center", end: "End", stretch: "Stretch", between: "Spread out", fill: "Fill", hug: "Hug", page: "Page",
  none: "None", sm: "Small", md: "Medium", lg: "Large", full: "Round", narrow: "Narrow", normal: "Normal", wide: "Wide", mobile: "On a phone", tablet: "On a tablet", never: "Never",
  cover: "Cover", contain: "Contain", primary: "Primary", secondary: "Secondary", ghost: "Ghost", link: "Link", div: "A box", header: "Header", nav: "Navigation",
  main: "Main", section: "Section", footer: "Footer", aside: "Aside", form: "Form", text: "Text", email: "Email", search: "Search", textarea: "Long text", select: "Select",
  checkbox: "Checkbox", pattern: "Pattern", part: "Part", yarn: "Yarn",
};
const STYLE_NAME: Record<TextStyle, string> = { display: "Display", h1: "H1", h2: "H2", h3: "H3", h4: "H4", lead: "Lead", body: "Body", small: "Small", label: "Label", eyebrow: "Eyebrow", quote: "Quote" };
const words = (v: unknown) => CHOICE[String(v)] ?? String(v).replace(/^./, (c) => c.toUpperCase());
/** What a phone or tablet can change, first, for each kind; the rest are behind "Other". */
const DEVICE_FIRST: Record<LayerType, string[]> = {
  stack: ["dir", "gap", "pad", "align", "hidden"], grid: ["cols", "gap", "hidden"], text: ["style", "align", "hidden"], image: ["ratio", "hidden"],
  button: ["size", "hidden"], field: ["hidden"], icon: ["size", "hidden"], divider: ["hidden"], spacer: ["size", "hidden"], piece: ["hidden"], use: ["width", "hidden"],
};
const STRENGTHS = ["", "50", "24", "12", "8", "4"];

/** One setting, drawn as what it may be: a choice, a step of the scale, words, a colour role, a switch. */
function PropControl({ type, k, value, set, swatch, id, compact }: {
  type: LayerType; k: string; value: unknown; set: (v: unknown) => void; swatch: Swatch; id: string; compact?: boolean;
}) {
  const p = LAYER_PROPS[type][k];
  const label = LABEL[k] ?? k;
  if (!p) return null;
  switch (p.kind) {
    case "enum": {
      if (k === "style") {
        return (
          <div className="layer-chips" role="radiogroup" aria-label={label}>
            {TEXT_STYLE_NAMES.map((s) => <button key={s} type="button" role="radio" aria-checked={value === s} className="layer-chip" onClick={() => set(s)}>{STYLE_NAME[s]}</button>)}
          </div>
        );
      }
      const choices = p.choices.map(String);
      if (choices.length <= 4 && choices.every((c) => words(c).length <= 10)) {
        return <SegmentedControl label={label} value={String(value ?? "")} onChange={(v) => set(v)} options={choices.map((c) => ({ value: c, label: words(c) }))} />;
      }
      return <Select aria-label={label} value={value == null ? "" : String(value)} onValueChange={(v) => set(v)} options={choices.map((c) => ({ value: c, label: words(c) }))} />;
    }
    case "space":
      return <Slider bare label={label} value={typeof value === "number" ? value : 0} min={0} max={10} step={1} format={(v) => `${SPACE_PX[v] ?? 0}`} onCommit={(v) => set(v)} />;
    case "pad": {
      const four = Array.isArray(value) && value.length === 4 ? (value as number[]) : null;
      const two: [number, number] = Array.isArray(value) && value.length === 2 ? (value as [number, number]) : [typeof value === "number" ? value : 0, typeof value === "number" ? value : 0];
      if (four) {
        const sides = ["Top", "Right", "Bottom", "Left"];
        return <div className="layer-pad">{sides.map((s, i) => <div key={s} className="layer-pad-row"><span className="body-sm">{s}</span><Slider bare label={`${label}, ${s.toLowerCase()}`} value={four[i]} min={0} max={10} step={1} format={(v) => `${SPACE_PX[v] ?? 0}`} onCommit={(v) => set(four.map((x, j) => (j === i ? v : x)))} /></div>)}</div>;
      }
      return (
        <div className="layer-pad">
          <div className="layer-pad-row"><span className="body-sm">Above and below</span><Slider bare label={`${label}, above and below`} value={two[0]} min={0} max={10} step={1} format={(v) => `${SPACE_PX[v] ?? 0}`} onCommit={(v) => set(v === two[1] ? v : [v, two[1]])} /></div>
          <div className="layer-pad-row"><span className="body-sm">Sides</span><Slider bare label={`${label}, sides`} value={two[1]} min={0} max={10} step={1} format={(v) => `${SPACE_PX[v] ?? 0}`} onCommit={(v) => set(v === two[0] ? v : [two[0], v])} /></div>
        </div>
      );
    }
    case "width": {
      const kinds = ["fill", "hug", ...(p.page ? ["page"] : []), "px"];
      const now = typeof value === "number" ? "px" : String(value ?? "fill");
      return (
        <div className="layer-width">
          <SegmentedControl label={label} value={now} onChange={(v) => set(v === "px" ? 320 : v)} options={kinds.map((c) => ({ value: c, label: c === "px" ? "Pixels" : words(c) }))} />
          {now === "px" && <NumberIn label={`${label} in pixels`} value={value as number} min={16} max={4000} set={set} />}
        </div>
      );
    }
    case "int": return <NumberIn label={label} value={typeof value === "number" ? value : undefined} min={p.min} max={p.max} set={set} />;
    case "text": return <WordsIn label={label} value={String(value ?? "")} long={k === "text" && type === "text"} set={(v) => set(v === "" && p.empty && k !== "text" ? null : v)} id={`${id}-${k}`} compact={compact} />;
    case "list": return <WordsIn label={`${label}, one a line`} value={Array.isArray(value) ? value.join("\n") : ""} long set={(v) => set(v.split("\n").map((x) => x.trim()).filter(Boolean))} id={`${id}-${k}`} />;
    case "bool":
      if (k === "hidden") return <Switch label={label} checked={value !== true} onCheckedChange={(c) => set(c ? false : true)} />;
      return <Switch label={label} checked={value === true} onCheckedChange={(c) => set(c)} />;
    case "role": case "fill": {
      const fill = p.kind === "fill";
      const [role, pct] = typeof value === "string" ? value.split("/") : [undefined, undefined];
      return (
        <div className="layer-roles-wrap">
          <div className="layer-roles" role="radiogroup" aria-label={label}>
            <button type="button" role="radio" aria-checked={value == null || value === "none"} className="layer-role" onClick={() => set(fill ? "none" : null)}>{fill ? "None" : "As it is"}</button>
            {COLOR_ROLES.map((r) => (
              <button key={r} type="button" role="radio" aria-checked={role === r} className="layer-role" onClick={() => set(fill && pct ? `${r}/${pct}` : r)}>
                <i style={{ background: colorFor(swatch, r as ColorRole) }} />{words(r)}
              </button>
            ))}
          </div>
          {fill && role && role !== "none" && (
            <Select aria-label="How strong" value={pct ?? ""} onValueChange={(v) => set(v ? `${role}/${v}` : role)}
              options={STRENGTHS.map((s) => ({ value: s, label: s ? `${s}% of it, over the background` : "All of it" }))} />
          )}
        </div>
      );
    }
    case "src":
      return <span className="body-sm layer-src">{String(value ?? "") === "yarn:logo" ? "The brand's logo" : value ? "A picture from Yarn" : "None"}</span>;
  }
}
/** A number kept when the field is left or Enter is pressed, as one change. */
function NumberIn({ label, value, min, max, set }: { label: string; value: number | undefined; min: number; max: number; set: (v: unknown) => void }) {
  const [v, setV] = useState(value == null ? "" : String(value));
  // Changed from somewhere else (Undo, a model): shown as it is now.
  const [was, setWas] = useState(value);
  if (was !== value) { setWas(value); setV(value == null ? "" : String(value)); }
  const keep = () => { const n = Math.round(Number(v)); if (v === "") { if (value != null) set(null); } else if (Number.isFinite(n) && n !== value) set(Math.min(max, Math.max(min, n))); };
  return <Input aria-label={label} type="number" min={min} max={max} value={v} onChange={(e) => setV(e.target.value)} onBlur={keep} onKeyDown={(e) => { if (e.key === "Enter") keep(); }} style={{ width: 110 }} />;
}
/** Words kept when the field is left (or Enter pressed, in a short one), as one change. */
function WordsIn({ label, value, long, set, id, compact }: { label: string; value: string; long?: boolean; set: (v: string) => void; id: string; compact?: boolean }) {
  const [v, setV] = useState(value);
  const [was, setWas] = useState(value);
  if (was !== value) { setWas(value); setV(value); }
  const keep = () => { if (v !== value) set(v); };
  return long
    ? <Textarea id={id} aria-label={label} rows={compact ? 2 : 3} value={v} onChange={(e) => setV(e.target.value)} onBlur={keep} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) keep(); }} />
    : <Input id={id} aria-label={label} value={v} onChange={(e) => setV(e.target.value)} onBlur={keep} onKeyDown={(e) => { if (e.key === "Enter") keep(); }} />;
}

/**
 * The picked layer's settings: its place in the page, its name, a field for each thing it has,
 * the checks that name it, and at the bottom, together, what may be different on a phone or a
 * tablet, which changes that size only.
 */
export function LayerPane({ page, pageName, picked, onPick, edit, swatch, device, onDevice, versionName, canType, onPickPicture, onOpenPanel, panelOpen }: {
  page: Layer; pageName: string; picked: string; onPick: (id: string | null) => void; edit: Edit; swatch: Swatch;
  device: LayerDevice; onDevice: (d: LayerDevice) => void;
  /** The frame showing the page at the size picked in the group, by name, when there is one. */
  versionName: string | null;
  /** Its words can be typed in place, on the page. */
  canType: boolean;
  /** Picks a picture from Yarn for one of its settings. */
  onPickPicture: (key: string) => void;
  onOpenPanel: () => void; panelOpen: boolean;
}) {
  const found = layerById(page, picked);
  const [more, setMore] = useState(false);
  const checks = useMemo(() => (found ? checkLayers(page, swatch).filter((c) => c.path === found.path) : []), [page, swatch, found]);
  if (!found) return null;
  const l = found.layer, path = `#${l.id}`;
  const set = (k: string, v: unknown) => void edit([{ op: "set", path, [k]: v }]);
  const setOn = (k: string, v: unknown) => void edit([{ op: "set", path, device, [k]: v }]);
  // Every setting it has, but Show it (in the menu, and the phone group), a piece's own id, and a select's choices on what is not a select.
  const props = Object.keys(LAYER_PROPS[l.type]).filter((k) => {
    if (k === "hidden" || (l.type === "piece" && (k === "kind" || k === "ref"))) return false;
    return !(k === "options" && (l as { kind?: string }).kind !== "select");
  });
  const shown = propsOn(l, device);
  const own = (l.at?.[device] ?? {}) as Record<string, unknown>;
  const first = DEVICE_FIRST[l.type].filter((k) => k === "hidden" || LAYER_PROPS[l.type][k]);
  const rest = Object.keys(LAYER_PROPS[l.type]).filter((k) => LAYER_DEVICE_PROPS.has(k) && !first.includes(k));
  const deviceRows = more ? [...first, ...rest] : first;
  const sizeWord = device === "mobile" ? "phone" : "tablet";
  const val = (k: string) => (l as unknown as Record<string, unknown>)[k];
  return (
    <div className="layer-pane">
      <nav className="layer-crumbs body-sm" aria-label="Where it is">
        <button type="button" className="link-quiet" onClick={() => onPick(null)}>{pageName}</button>
        {found.chain.slice(1).map((x, i, all) => (
          <span key={x.id}><ChevronRight size={11} aria-hidden />{i === all.length - 1 ? <b aria-current="true">{x.name}</b> : <button type="button" className="link-quiet" onClick={() => onPick(x.id)}>{x.name}</button>}</span>
        ))}
        <span className="layer-crumbs-end">
          <Menu trigger={<IconButton label={`Actions for ${l.name}`}><MoreHorizontal size={16} /></IconButton>} items={layerMenu(l, { edit, onPick, parentId: found.parent && found.parent.id !== page.id ? found.parent.id : null, path: found.path })} />
        </span>
      </nav>
      <p className="body-sm layer-what"><LayerIcon l={l} /> {LAYER_WORDS[l.type]}{kindOf(l) ? `, ${kindOf(l)}` : ""}{l.hidden ? ", hidden" : ""}. {canType ? <>Double-click it on the page to type in place. </> : null}{!panelOpen ? <button type="button" className="link" onClick={onOpenPanel}>Show the Layers panel</button> : null}</p>
      <div className="layer-field">
        <label className="field-label" htmlFor={`layer-${l.id}-name`}>Name</label>
        <WordsIn label="Name" id={`layer-${l.id}-name`} value={l.name} set={(v) => { if (v.trim()) void edit([{ op: "rename", path, name: v.trim() }]); }} />
      </div>
      {props.map((k) => (
        <div key={k} className="layer-field" data-kind={LAYER_PROPS[l.type][k].kind}>
          <span className="field-label">
            {LABEL[k] ?? k}
            {k === "style" && l.type === "text" && <em>{TEXT_STYLES[l.style].px}, and {TEXT_STYLES[l.style].phone} on a phone</em>}
            {k === "text" && l.type === "text" && <em>**bold**, _italic_, [a link](/shop)</em>}
          </span>
          <PropControl type={l.type} k={k} value={val(k)} set={(v) => set(k, v)} swatch={swatch} id={`layer-${l.id}`} />
          {LAYER_PROPS[l.type][k].kind === "src" && <div><Button size="sm" onClick={() => onPickPicture(k)}><Image size={14} aria-hidden /> Choose from Yarn</Button></div>}
        </div>
      ))}
      {checks.length > 0 && (
        <ul className="layer-checks" aria-label="To look at">
          {checks.map((c) => <li key={c.message} className={c.level === "error" ? "field-error" : "body-sm"}><AlertTriangle size={13} aria-hidden /> {c.message.replace(/^"[^"]*": /, "")}</li>)}
        </ul>
      )}
      <section className="layer-device" aria-label={`Only on a ${sizeWord}`}>
        <div className="layer-device-head">
          <h3 className="label">Only on a phone or a tablet</h3>
          <SegmentedControl<LayerDevice> label="Which size" value={device} onChange={onDevice} options={[{ value: "mobile", label: "Phone" }, { value: "tablet", label: "Tablet" }]} />
        </div>
        {deviceRows.map((k) => {
          const set = k in own;
          return (
            <div key={k} className="layer-device-row" data-set={set || undefined}>
              <span className="body-sm">{LABEL[k] ?? k}{set && <span className="sr-only">, changed on a {sizeWord}</span>}</span>
              <PropControl type={l.type} k={k} value={(shown as Record<string, unknown>)[k]} set={(v) => setOn(k, v)} swatch={swatch} id={`layer-${l.id}-${device}`} compact />
              {set ? <IconButton label={`${LABEL[k] ?? k} as on the page`} hint={`Puts it back to the page's, on a ${sizeWord}`} onClick={() => setOn(k, null)}><RotateCcw size={14} /></IconButton> : <span />}
            </div>
          );
        })}
        <p className="body-sm layer-device-note">
          {device === "mobile" ? (versionName ? <>Changes {versionName} only.</> : <>Changes the page on a phone only.</>) : <>Changes the page on a tablet, and on a phone unless the phone says otherwise{versionName ? <>, as on {versionName}</> : null}.</>}
          {rest.length > 0 && <> <button type="button" className="link" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Fewer" : `More: ${rest.map((k) => (LABEL[k] ?? k).toLowerCase()).join(", ")}`}</button></>}
        </p>
      </section>
    </div>
  );
}

// ── where the Layers panel is ─────────────────────────────────────────────────
// Open or not, and the side it is pinned to: the person's own, kept on this computer for every
// sheet and followed by the studio's other windows. Closed on the server, so it hydrates the same.
export interface PanelPrefs { open: boolean; side: "left" | "right" }
const PANEL_KEY = "knitted.design.layers";
const CLOSED: PanelPrefs = { open: false, side: "left" };
let panelHere: PanelPrefs | null = null;
const panelWatchers = new Set<() => void>();
const panelStored = (): PanelPrefs => {
  try {
    const v = JSON.parse(localStorage.getItem(PANEL_KEY) ?? "null") as Partial<PanelPrefs> | null;
    if (v && typeof v === "object") return { open: v.open === true, side: v.side === "right" ? "right" : "left" };
  } catch { /* as it starts */ }
  return CLOSED;
};
const watchPanel = (f: () => void) => {
  const fromAnother = (e: StorageEvent) => { if (e.key === PANEL_KEY) { panelHere = null; f(); } };
  panelWatchers.add(f); window.addEventListener("storage", fromAnother);
  return () => { panelWatchers.delete(f); window.removeEventListener("storage", fromAnother); };
};
/** Whether the Layers panel is open and on which side, and a way to change either. */
export function useLayersPanel() {
  const prefs = useSyncExternalStore(watchPanel, () => (panelHere ??= panelStored()), () => CLOSED);
  const set = useCallback((p: Partial<PanelPrefs>) => {
    panelHere = { ...(panelHere ?? panelStored()), ...p };
    try { localStorage.setItem(PANEL_KEY, JSON.stringify(panelHere)); } catch { /* kept for this window only */ }
    for (const f of panelWatchers) f();
  }, []);
  return [prefs, set] as const;
}
