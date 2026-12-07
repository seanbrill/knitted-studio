"use client";

// Labels on a design sheet's board: words for the person, placed anywhere on a tab or attached to
// a frame or a section, drawn in the sheet's label styles. A Title names an area, a Note is a
// sticky note, a Callout is a card with an arrow to what it is on, and a Status on a frame or a
// section is a chip by its name. The pane beside the board changes a label, and designs the
// styles: every label in a style changes with it.

import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  LABEL_COLORS, LABEL_COLOR_NAMES, LABEL_ICONS, LABEL_KINDS, LABEL_SHAPES, LABEL_SIZES, calloutLine, labelLook, labelText, sectionsOn, styleOf,
  type DesignLabel, type DesignMeta, type DesignOp, type LabelColor, type LabelIcon, type LabelKind, type LabelShape, type LabelSize, type LabelStatus, type LabelStyle, type LaidLabel,
} from "@knitted/core";
import { Button, Field, IconButton, Input, SegmentedControl, Select, Textarea, icons } from "@knitted/ui";

const { AlertTriangle, ArrowUp, ArrowDown, Check, Clock, Eye, Flag, MessageSquare, Pencil, Plus, Star, Trash2, X } = icons;

const ICON_VIEW: Record<LabelIcon, typeof Pencil> = { pen: Pencil, flag: Flag, check: Check, alert: AlertTriangle, star: Star, message: MessageSquare, clock: Clock, eye: Eye };
const ICON_NAMES: Record<LabelIcon, string> = { pen: "Pen", flag: "Flag", check: "Tick", alert: "Warning", star: "Star", message: "Speech bubble", clock: "Clock", eye: "Eye" };
export const KIND_NAMES: Record<LabelKind, string> = { title: "Title", note: "Note", callout: "Callout", status: "Status" };
const KIND_SAY: Record<LabelKind, string> = { title: "Large, for an area", note: "A sticky note", callout: "A card with an arrow", status: "A chip" };
const SHAPE_NAMES: Record<LabelShape, string> = { plain: "Plain", pill: "Pill", card: "Card", sticky: "Sticky" };
const SIZE_NAMES: Record<LabelSize, string> = { s: "S", m: "M", l: "L", xl: "XL" };
const SIZE_KEYS = Object.keys(LABEL_SIZES) as LabelSize[];

/** A label's icon, at the size of its words. */
export function LabelIconView({ icon }: { icon: LabelIcon | null }) {
  if (!icon) return null;
  const I = ICON_VIEW[icon];
  return I ? <I aria-hidden strokeWidth={2.2} /> : null;
}

/** What a label's handlers do, kept in a ref so a label that has not changed is not drawn again. */
export interface LabelAct {
  down: (e: React.PointerEvent, id: string) => void;
  edit: (id: string) => void;
  keys: (e: React.KeyboardEvent, id: string) => void;
  /** Its words, changed (null: left as they were). */
  text: (id: string, text: string | null) => void;
  /** How big it is drawn, in the board's pixels. */
  size: (id: string, w: number, h: number) => void;
  /** A status chip pressed: on to the next status. */
  chip: (id: string) => void;
}

/** How a label in a style is drawn, in the board's pixels: the same as the sheet's pictures draw it. */
export function labelCss(style: LabelStyle, status: string | undefined, width: number | undefined): CSSProperties {
  const k = labelLook(style, status);
  const w = width ?? k.width;
  return {
    width: w ? w + 2 * k.padX : undefined, whiteSpace: w ? "pre-wrap" : "pre",
    font: `${k.weight} ${k.font}px/${k.lineHeight} var(--font-ui)`, letterSpacing: k.kind === "title" ? "-0.02em" : undefined,
    padding: `${k.padY}px ${k.padX}px`, borderRadius: k.radius, background: k.fill, color: k.ink ?? "var(--ink)",
  };
}

/** One label where it goes on the board, in its style. Drag it to move it; a double-click changes its words. */
export const LabelView = memo(function LabelView({ l, style, x, y, selected, editing, lifted, act }: {
  l: DesignLabel; style: LabelStyle; x: number; y: number; selected: boolean; editing: boolean; lifted: boolean; act: { current: LabelAct };
}) {
  const ref = useRef<HTMLDivElement>(null);
  const k = labelLook(style, l.status);
  const text = labelText(l, style);
  // Measured as drawn, so its arrow and the board's size are right; the layout's guess is only a start.
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const tell = () => act.current.size(l.id, el.offsetWidth, el.offsetHeight);
    tell();
    const ro = new ResizeObserver(tell);
    ro.observe(el);
    return () => ro.disconnect();
  }, [l.id, act]);
  return (
    <div ref={ref} className="design-label" role="button" tabIndex={0} data-kind={k.kind} data-shape={k.shape} data-label={l.id} data-lifted={lifted || undefined}
      aria-pressed={selected} aria-label={`${style.name}: ${text}${l.on ? ", attached" : ""}`} aria-describedby="design-label-how"
      title={l.by === "model" ? `${style.name}, by your model` : undefined}
      style={{ left: x, top: y, ...labelCss(style, l.status, l.width) }}
      onPointerDown={(e) => act.current.down(e, l.id)} onDoubleClick={(e) => { e.stopPropagation(); act.current.edit(l.id); }} onKeyDown={(e) => { if (!editing) act.current.keys(e, l.id); }}>
      <LabelIconView icon={k.icon} />
      {editing ? <LabelWords text={l.text} onDone={(t) => act.current.text(l.id, t)} /> : <span>{text}</span>}
    </div>
  );
});

/** A label's words, being written: Enter keeps them (Shift+Enter for a new line), Escape leaves them as they were. */
function LabelWords({ text, onDone }: { text: string; onDone: (t: string | null) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const finish = (t: string | null) => { if (done.current) return; done.current = true; onDone(t); };
  useLayoutEffect(() => { const el = ref.current; if (el) { el.focus(); el.select(); } }, []);
  return (
    <textarea ref={ref} className="design-label-edit" aria-label="The label's words" defaultValue={text} rows={1} spellCheck
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); finish(e.currentTarget.value); }
        else if (e.key === "Escape") { e.preventDefault(); finish(null); }
      }} />
  );
}

/**
 * Each Callout's line, from its edge across its margin to the side of what it is on, or to the
 * spot it points at: thin, with a small head or dot, the same size on screen however far out, so
 * it never covers what it is about. The one picked is drawn bolder, with what it is on outlined.
 */
export function LabelArrows({ laid, labels, styles, ox, oy, z, picked }: { laid: LaidLabel[]; labels: Map<string, DesignLabel>; styles: LabelStyle[]; ox: number; oy: number; z: number; picked?: string | null }) {
  const out = laid.flatMap((L) => {
    const l = labels.get(L.id);
    const line = l ? calloutLine(L) : null;
    if (!l || !line) return [];
    const { from, to, dot } = line;
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    if (len < 4 && !dot) return [];
    const k = labelLook(styleOf(styles, l.style), l.status);
    const color = k.fill === "transparent" ? "var(--ink)" : k.fill;
    const on = L.id === picked;
    const px = 1 / z, s = (on ? 11 : 9) * px, ux = len ? (to.x - from.x) / len : 0, uy = len ? (to.y - from.y) / len : 0;
    const p = (x: number, y: number) => `${x - ox} ${y - oy}`;
    const end = dot ? to : { x: to.x - ux * s, y: to.y - uy * s };
    return [
      on && L.to ? <rect key={`${L.id}-t`} className="design-arrow-target" x={L.to.x - ox} y={L.to.y - oy} width={L.to.w} height={L.to.h} stroke={color} strokeWidth={2 * px} fill="none" /> : null,
      <path key={`${L.id}-l`} d={`M${p(from.x, from.y)}L${p(end.x, end.y)}`} stroke={color} strokeWidth={(on ? 2.5 : 1.5) * px} strokeLinecap="round" fill="none" />,
      dot
        ? <circle key={`${L.id}-d`} cx={to.x - ox} cy={to.y - oy} r={(on ? 6 : 5) * px} fill={color} stroke="var(--surface, #fff)" strokeWidth={1.5 * px} />
        : <path key={`${L.id}-h`} d={`M${p(to.x, to.y)}L${p(to.x - ux * s - uy * s * 0.55, to.y - uy * s + ux * s * 0.55)}L${p(to.x - ux * s + uy * s * 0.55, to.y - uy * s - ux * s * 0.55)}z`} fill={color} />,
    ].filter(Boolean);
  });
  if (!out.length) return null;
  return <svg className="design-arrows" aria-hidden width={1} height={1}>{out}</svg>;
}

/** A status by a frame's or a section's name. */
export interface Chip { id: string; text: string; style: string; fill: string; ink: string | null; icon: LabelIcon | null; next: string | null }
/** The statuses on a tab's frames and sections, by what they are on. */
export function chipsOf(labels: DesignLabel[], styles: LabelStyle[]): Map<string, Chip[]> {
  const out = new Map<string, Chip[]>();
  for (const l of labels) {
    const st = styleOf(styles, l.style);
    if (st.kind !== "status" || !l.on) continue;
    const k = labelLook(st, l.status), list = st.statuses ?? [];
    const at = list.findIndex((x) => x.name === l.status);
    const key = l.on.frame ?? l.on.section!;
    out.set(key, [...(out.get(key) ?? []), { id: l.id, text: labelText(l, st), style: st.name, fill: k.fill, ink: k.ink, icon: k.icon, next: list.length > 1 ? list[(at + 1) % list.length].name : null }]);
  }
  return out;
}
/** Status chips: a press moves each on to its next status. */
export function Chips({ chips, act }: { chips?: Chip[]; act: { current: LabelAct } }) {
  if (!chips?.length) return null;
  return <>{chips.map((c) => (
    <button key={c.id} type="button" className="design-chip" data-chip={c.id} style={{ background: c.fill, color: c.ink ?? "var(--ink)" }}
      aria-label={`${c.style}: ${c.text}${c.next ? `. Press for ${c.next}` : ""}`} title={c.next ? `Click for ${c.next}` : undefined}
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); act.current.chip(c.id); }}>
      <LabelIconView icon={c.icon} />{c.text}
    </button>
  ))}</>;
}

// ── the pane: a label, and the sheet's label styles ──

type Change = (ops: DesignOp[], said?: string) => Promise<unknown>;

/** What a label is on, as the pane's Points at says it: "none", "s:s3" or "f:f7". */
const onValue = (l: DesignLabel) => (l.on?.frame ? `f:${l.on.frame}` : l.on?.section ? `s:${l.on.section}` : "none");

export function LabelPane({ design, label, change, onSelect }: { design: DesignMeta; label: DesignLabel | null; change: Change; onSelect: (id: string | null) => void }) {
  const styles = design.labelStyles;
  const [open, setOpen] = useState<string | null>(label ? label.style : null);
  return (
    <div className="design-label-pane">
      {label && <LabelEditor key={label.id} design={design} label={label} change={change} onSelect={onSelect} onStyle={setOpen} />}
      <LabelStyles design={design} styles={styles} open={open} setOpen={setOpen} change={change} />
    </div>
  );
}

function LabelEditor({ design, label, change, onSelect, onStyle }: { design: DesignMeta; label: DesignLabel; change: Change; onSelect: (id: string | null) => void; onStyle: (id: string) => void }) {
  const style = styleOf(design.labelStyles, label.style);
  const [text, setText] = useState(label.text);
  const [was, setWas] = useState(label.text);
  // The words as saved, followed while they are not being changed here.
  if (label.text !== was) { setWas(label.text); setText(label.text); }
  const set = (o: Omit<Extract<DesignOp, { op: "setLabel" }>, "op" | "label">) => void change([{ op: "setLabel", label: label.id, ...o }]);
  const tabSections = sectionsOn(design.sections, label.tab);
  const points = [
    { value: "none", label: "Nothing: it stays where it is" },
    ...tabSections.flatMap((s) => [{ value: `s:${s.id}`, label: `The section ${s.name}`, group: s.name }, ...s.frames.map((f) => ({ value: `f:${f.id}`, label: f.name, group: s.name }))]),
  ];
  return (
    <section className="design-label-edit-pane" aria-labelledby="label-pane-head">
      <h2 id="label-pane-head" className="label" style={{ margin: 0 }}>{style.name} label</h2>
      <p className="body-sm" style={{ margin: 0, color: "var(--ink-muted)" }}>
        {label.by === "model" ? "Placed or last changed by your model. " : ""}Drag it on the board to move it; a double-click changes its words.
      </p>
      {style.kind !== "status" && (
        <Field label="Text" htmlFor="label-text">
          <Textarea id="label-text" rows={3} value={text} onChange={(e) => setText(e.target.value)}
            onBlur={() => { if (text.trim() !== label.text) set({ text }); }} />
        </Field>
      )}
      <div className="design-two">
        <Field label="Style" htmlFor="label-style">
          <Select id="label-style" value={style.id} onValueChange={(v) => { set({ style: v }); onStyle(v); }}
            options={design.labelStyles.map((s) => ({ value: s.id, label: s.name, group: KIND_NAMES[s.kind] }))} />
        </Field>
        {style.kind === "status" && (
          <Field label="Status" htmlFor="label-status">
            <Select id="label-status" value={label.status ?? style.statuses?.[0]?.name ?? ""} onValueChange={(v) => set({ status: v })}
              options={(style.statuses ?? []).map((s) => ({ value: s.name, label: s.name }))} />
          </Field>
        )}
      </div>
      <Field label="Points at" htmlFor="label-on" hint={style.kind === "status" ? "On a frame or a section, a status is a chip by its name."
        : style.kind === "callout" ? "Attached, it sits beside its section, clear of the frames, and draws a line to what it is on." : "Attached, it moves with what it is on."}>
        <Select id="label-on" value={onValue(label)} options={points}
          onValueChange={(v) => set(v === "none" ? { on: null } : v.startsWith("f:") ? { frame: v.slice(2) } : { section: v.slice(2) })} />
      </Field>
      {style.kind === "callout" && label.on?.frame && (
        <p className="body-sm" style={{ margin: 0, color: "var(--ink-muted)" }}>
          {label.point
            ? <>Points at a spot in it, {label.point.x}, {label.point.y} from its top left. <button type="button" className="link" onClick={() => set({ point: null })}>Point at its side</button></>
            : "Points at the frame's side. To point at a spot in it, drag the dot at the line's end there."}
        </p>
      )}
      <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
        <Button size="sm" variant="ghost" onClick={async () => { onSelect(null); await change([{ op: "removeLabel", label: label.id }], `Deleted the ${style.name} label`); }}><Trash2 size={14} aria-hidden /> Delete</Button>
      </div>
    </section>
  );
}

/** A small picture of a style: its fill and shape. */
function StyleSwatch({ style }: { style: LabelStyle }) {
  const k = labelLook(style, style.statuses?.[0]?.name);
  return (
    <span className="design-style-swatch" aria-hidden data-shape={k.shape}
      style={{ background: k.fill, color: k.ink ?? "var(--ink)", borderRadius: k.shape === "pill" ? 999 : k.shape === "plain" ? 0 : 4 }}>
      {k.icon ? <LabelIconView icon={k.icon} /> : k.kind === "title" ? "Aa" : null}
    </span>
  );
}

function LabelStyles({ design, styles, open, setOpen, change }: { design: DesignMeta; styles: LabelStyle[]; open: string | null; setOpen: (id: string | null) => void; change: Change }) {
  const [making, setMaking] = useState(false);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of design.labels) m.set(l.style, (m.get(l.style) ?? 0) + 1);
    return m;
  }, [design.labels]);
  return (
    <section className="design-label-styles" aria-labelledby="label-styles-head">
      <div className="design-label-styles-head">
        <h2 id="label-styles-head" className="label" style={{ margin: 0 }}>Label styles</h2>
        <Button size="sm" variant="ghost" onClick={() => setMaking(true)} disabled={making}><Plus size={14} aria-hidden /> New style</Button>
      </div>
      {making && <NewStyle styles={styles} onCancel={() => setMaking(false)} onMade={async (name, kind) => {
        const r = await change([{ op: "addLabelStyle", name, kind }]) as { made?: { labelStyles?: string[] } } | null;
        setMaking(false);
        const id = r?.made?.labelStyles?.[0];
        if (id) setOpen(id);
      }} />}
      <ul className="design-style-list">
        {styles.map((s) => {
          const n = counts.get(s.id) ?? 0;
          const on = open === s.id;
          return (
            <li key={s.id} data-open={on || undefined}>
              <button type="button" className="design-style-row" aria-expanded={on} aria-controls={on ? `style-${s.id}` : undefined} onClick={() => setOpen(on ? null : s.id)}>
                <StyleSwatch style={s} />
                <b>{s.name}</b>
                <em>{s.builtin ? KIND_SAY[s.kind] : `Yours, ${SHAPE_NAMES[s.shape].toLowerCase()}`} · {n}</em>
              </button>
              {on && <StyleEditor key={`${s.id}:${JSON.stringify(s)}`} style={s} count={n} change={change} onGone={() => setOpen(null)} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function NewStyle({ styles, onCancel, onMade }: { styles: LabelStyle[]; onCancel: () => void; onMade: (name: string, kind: LabelKind) => Promise<void> }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<LabelKind>("note");
  const taken = styles.some((s) => s.name.trim().toLowerCase() === name.trim().toLowerCase());
  return (
    <form className="design-style-new" onSubmit={(e) => { e.preventDefault(); if (name.trim() && !taken) void onMade(name.trim(), kind); }}>
      <Field label="Name" htmlFor="style-new-name" error={taken ? `There is a style called ${name.trim()} already.` : undefined}>
        <Input id="style-new-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Needs copy" maxLength={80} />
      </Field>
      <div className="field">
        <span className="field-label" aria-hidden>Kind</span>
        <SegmentedControl<LabelKind> label="Kind" value={kind} onChange={setKind} options={LABEL_KINDS.map((k) => ({ value: k, label: KIND_NAMES[k] }))} />
      </div>
      <div style={{ display: "flex", gap: "var(--space-2)" }}>
        <Button size="sm" variant="primary" type="submit" disabled={!name.trim() || taken}>Make it</Button>
        <Button size="sm" variant="ghost" type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

/** A status being changed: its name now, and the name it had (none for a new one). */
type StatusDraft = LabelStatus & { was?: string };

function StyleEditor({ style, count, change, onGone }: { style: LabelStyle; count: number; change: Change; onGone: () => void }) {
  const set = (o: Omit<Extract<DesignOp, { op: "setLabelStyle" }>, "op" | "labelStyle">) => void change([{ op: "setLabelStyle", labelStyle: style.id, ...o }]);
  const [name, setName] = useState(style.name);
  const [statuses, setStatuses] = useState<StatusDraft[]>(() => (style.statuses ?? []).map((s) => ({ ...s, was: s.name })));
  const saveStatuses = (next: StatusDraft[]) => {
    setStatuses(next);
    const clean = next.map((s) => ({ ...s, name: s.name.trim() })).filter((s) => s.name);
    if (clean.length) set({ statuses: clean });
  };
  const colors = LABEL_COLOR_NAMES.filter((c) => c !== "none");
  return (
    <div className="design-style-editor" id={`style-${style.id}`}>
      <Field label="Name" htmlFor={`style-name-${style.id}`}>
        <Input id={`style-name-${style.id}`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)}
          onBlur={() => { if (name.trim() && name.trim() !== style.name) set({ name: name.trim() }); else setName(style.name); }} />
      </Field>
      {style.kind !== "status" && (
        <div className="field">
          <span className="field-label" id={`style-fill-${style.id}`}>Fill</span>
          <div className="design-swatches" role="radiogroup" aria-labelledby={`style-fill-${style.id}`}>
            {LABEL_COLOR_NAMES.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={style.fill === c} aria-label={LABEL_COLORS[c].name} title={LABEL_COLORS[c].name}
                className="design-swatch" data-none={c === "none" || undefined} style={{ background: LABEL_COLORS[c].fill }} onClick={() => set({ fill: c })} />
            ))}
          </div>
        </div>
      )}
      <div className="field">
        <span className="field-label" aria-hidden>Size</span>
        <SegmentedControl<LabelSize> label="Size" value={style.size} onChange={(v) => set({ size: v })} options={SIZE_KEYS.map((k) => ({ value: k, label: SIZE_NAMES[k] }))} />
      </div>
      <div className="field">
        <span className="field-label" aria-hidden>Shape</span>
        <SegmentedControl<LabelShape> label="Shape" value={style.shape} onChange={(v) => set({ shape: v })} options={LABEL_SHAPES.map((k) => ({ value: k, label: SHAPE_NAMES[k] }))} />
      </div>
      <Field label="Icon" htmlFor={`style-icon-${style.id}`}>
        <Select id={`style-icon-${style.id}`} value={style.icon ?? "none"} onValueChange={(v) => set({ icon: v === "none" ? null : (v as LabelIcon) })}
          options={[{ value: "none", label: "None" }, ...LABEL_ICONS.map((i) => ({ value: i, label: ICON_NAMES[i] }))]} />
      </Field>
      {style.kind === "status" && (
        <fieldset className="design-statuses">
          <legend className="field-label">Statuses, in order</legend>
          <p className="body-sm" style={{ margin: 0, color: "var(--ink-muted)" }}>A click on a chip moves it to the next.</p>
          <ol>
            {statuses.map((s, i) => (
              <li key={s.was ?? `new-${i}`}>
                <Input aria-label={`Status ${i + 1}`} value={s.name} maxLength={40} onChange={(e) => setStatuses(statuses.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                  onBlur={() => { if (s.name.trim() && s.name.trim() !== s.was) saveStatuses(statuses); }} />
                <Select aria-label={`${s.name || `Status ${i + 1}`}'s colour`} value={s.color} onValueChange={(v) => saveStatuses(statuses.map((x, j) => (j === i ? { ...x, color: v as LabelColor } : x)))}
                  shown={<span className="design-status-color"><i style={{ background: LABEL_COLORS[s.color].fill }} />{LABEL_COLORS[s.color].name}</span>}
                  options={colors.map((c) => ({ value: c, label: LABEL_COLORS[c].name }))} />
                <IconButton label={`Move ${s.name} up`} disabled={i === 0} onClick={() => { const n = [...statuses]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; saveStatuses(n); }}><ArrowUp size={14} /></IconButton>
                <IconButton label={`Move ${s.name} down`} disabled={i === statuses.length - 1} onClick={() => { const n = [...statuses]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; saveStatuses(n); }}><ArrowDown size={14} /></IconButton>
                <IconButton label={`Take away ${s.name}`} hint="Its labels move to the first status" disabled={statuses.length === 1} onClick={() => saveStatuses(statuses.filter((_, j) => j !== i))}><X size={14} /></IconButton>
              </li>
            ))}
          </ol>
          <Button size="sm" variant="ghost" disabled={statuses.length >= 12} onClick={() => {
            let n = statuses.length + 1, nm = `Status ${n}`;
            while (statuses.some((x) => x.name.toLowerCase() === nm.toLowerCase())) nm = `Status ${++n}`;
            saveStatuses([...statuses, { name: nm, color: "blue" }]);
          }}><Plus size={14} aria-hidden /> Add a status</Button>
        </fieldset>
      )}
      <p className="body-sm" style={{ margin: 0, color: "var(--ink-muted)" }}>
        {count ? `Changes all ${count} ${style.name} label${count === 1 ? "" : "s"} on this sheet.` : `No label is in ${style.name} yet.`}
      </p>
      {!style.builtin && (
        <Button size="sm" variant="ghost" onClick={async () => { onGone(); await change([{ op: "removeLabelStyle", labelStyle: style.id }], `Deleted ${style.name}${count ? `; its labels are ${KIND_NAMES[style.kind]} now` : ""}`); }}>
          <Trash2 size={14} aria-hidden /> Delete the style
        </Button>
      )}
    </div>
  );
}
