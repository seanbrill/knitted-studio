"use client";

// A design sheet's tabs, along the bottom of its board like a workbook's. Each tab is a board of
// its own. + adds one, a double-click or F2 renames one, a drag puts one somewhere else, and each
// has a menu (a right-click, or the ⋯ beside the tabs for the one open): Rename, Duplicate, Move
// left and right, a colour, and Delete. The arrow keys go from tab to tab. A model at work on
// another tab is a dot in its colour on that tab.

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { LABEL_COLORS, TAB_COLORS, type DesignTab, type TabColor } from "@knitted/core";
import { ConfirmDialog, ContextMenu, IconButton, Menu, icons, type MenuItems } from "@knitted/ui";
import { modelColor } from "@/lib/agent";

const { Plus, MoreHorizontal, Pencil, Copy, ArrowLeft, Trash2, Palette } = icons;

/** How much is on a tab: what its menu and Delete say. */
export interface TabFacts { sections: number; frames: number; labels: number }
/** A model at work on a tab. */
export interface TabModel { by: string; who: string; color: number }

export function SheetTabs({ tabs, current, facts, models, panelId, onPick, onAdd, onRename, onMove, onDuplicate, onColor, onDelete }: {
  tabs: DesignTab[]; current: string; facts: Map<string, TabFacts>; models: Map<string, TabModel[]>;
  /** The board the tabs show. */
  panelId: string;
  onPick: (id: string) => void;
  /** Adds a tab, and says which: it is named at once. */
  onAdd: () => Promise<string | null>; onRename: (id: string, name: string) => void; onMove: (id: string, to: number) => void;
  onDuplicate: (id: string) => void; onColor: (id: string, color: TabColor | null) => void; onDelete: (id: string) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<DesignTab | null>(null);
  // A tab being dragged, and where it would go: before the tab at `at`.
  const [dragging, setDragging] = useState<{ id: string; at: number } | null>(null);
  const els = useRef(new Map<string, HTMLButtonElement>());
  const quiet = useRef(false);
  const here = tabs.find((t) => t.id === current) ?? tabs[0];
  const fact = facts.get(here.id) ?? { sections: 0, frames: 0, labels: 0 };

  // Renamed after a menu closes: the menu gives the focus back first.
  const rename = (id: string) => setTimeout(() => setRenaming(id), 0);
  const go = (i: number) => { const t = tabs[(i + tabs.length) % tabs.length]; onPick(t.id); els.current.get(t.id)?.focus(); };
  const ask = (t: DesignTab) => { const f = facts.get(t.id); if (f && (f.sections || f.labels)) setDeleting(t); else onDelete(t.id); };

  const menuFor = (t: DesignTab, i: number): MenuItems => [
    { label: "Rename", icon: <Pencil size={14} />, shortcut: "F2", onSelect: () => rename(t.id) },
    { label: "Duplicate", icon: <Copy size={14} />, hint: "Its sections, frames and labels, as a new tab after it", onSelect: () => onDuplicate(t.id) },
    { label: "Move left", icon: <ArrowLeft size={14} />, disabled: i === 0, onSelect: () => onMove(t.id, i - 1) },
    { label: "Move right", icon: <ArrowLeft size={14} style={{ transform: "rotate(180deg)" }} />, disabled: i === tabs.length - 1, onSelect: () => onMove(t.id, i + 1) },
    { label: "Colour", icon: <Palette size={14} />, items: [
      { label: "No colour", checked: !t.color, onSelect: () => onColor(t.id, null) },
      ...TAB_COLORS.map((c) => ({ label: LABEL_COLORS[c].name, checked: t.color === c, icon: <i className="sheet-tab-swatch" style={{ background: LABEL_COLORS[c].fill }} />, onSelect: () => onColor(t.id, c) })),
    ] },
    "separator",
    { label: "Delete...", icon: <Trash2 size={14} />, danger: true, disabled: tabs.length === 1, hint: tabs.length === 1 ? "A sheet keeps one tab" : undefined, onSelect: () => ask(t) },
  ];

  /** A press on a tab, which becomes a drag once it moves: the tab goes where it is let go. */
  const down = (e: React.PointerEvent<HTMLButtonElement>, t: DesignTab) => {
    if (e.button !== 0 || renaming === t.id || tabs.length < 2) return;
    const x0 = e.clientX, id = e.pointerId;
    let at: number | null = null;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id || (at == null && Math.abs(ev.clientX - x0) < 6)) return;
      // Before the first tab whose middle is right of the pointer; after them all, past the last.
      const mids = tabs.map((x) => { const r = els.current.get(x.id)?.getBoundingClientRect(); return r ? r.left + r.width / 2 : 0; });
      const i = mids.findIndex((m) => ev.clientX < m);
      at = i < 0 ? tabs.length : i;
      setDragging({ id: t.id, at });
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
      setDragging(null);
      if (at == null) return;
      quiet.current = true; setTimeout(() => { quiet.current = false; }, 0);
      const from = tabs.findIndex((x) => x.id === t.id), to = at > from ? at - 1 : at;
      if (to !== from) onMove(t.id, to);
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
  };

  const keys = (e: React.KeyboardEvent, t: DesignTab, i: number) => {
    if (renaming) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); go(i + (e.key === "ArrowRight" ? 1 : -1)); }
    else if (e.key === "Home") { e.preventDefault(); go(0); }
    else if (e.key === "End") { e.preventDefault(); go(tabs.length - 1); }
    else if (e.key === "F2") { e.preventDefault(); setRenaming(t.id); }
  };

  const info = `${tabs.length} tab${tabs.length === 1 ? "" : "s"} · ${fact.frames} frame${fact.frames === 1 ? "" : "s"}${fact.labels ? `, ${fact.labels} label${fact.labels === 1 ? "" : "s"}` : ""} here`;
  return (
    <div className="sheet-tabs" data-dragging={dragging ? "" : undefined}>
      <div role="tablist" aria-label="Tabs" className="sheet-tabs-list">
        {tabs.map((t, i) => {
          const on = t.id === here.id;
          const who = (models.get(t.id) ?? []).filter(() => !on);
          return (
            <ContextMenu key={t.id} items={menuFor(t, i)}>
              <span role="none" className="sheet-tab-slot" data-drop={dragging && dragging.at === i && dragging.id !== t.id ? "" : undefined}>
                {renaming === t.id ? (
                  <TabName tab={t} onDone={(name) => { setRenaming(null); if (name && name !== t.name) onRename(t.id, name); setTimeout(() => els.current.get(t.id)?.focus(), 0); }} />
                ) : (
                  <button type="button" role="tab" id={`sheet-tab-${t.id}`} aria-selected={on} aria-controls={on ? panelId : undefined} tabIndex={on ? 0 : -1}
                    ref={(el) => { if (el) els.current.set(t.id, el); else els.current.delete(t.id); }}
                    className="sheet-tab" data-lifted={dragging?.id === t.id || undefined} style={t.color ? { "--tab": LABEL_COLORS[t.color].fill } as CSSProperties : undefined}
                    aria-label={who.length ? `${t.name}, ${who.map((m) => m.who).join(" and ")} at work here` : undefined}
                    onClick={() => { if (!quiet.current) onPick(t.id); }} onDoubleClick={() => setRenaming(t.id)} onPointerDown={(e) => down(e, t)} onKeyDown={(e) => keys(e, t, i)}>
                    <span className="sheet-tab-name">{t.name}</span>
                    {who.map((m) => <i key={m.by} className="sheet-tab-dot" aria-hidden style={{ background: modelColor(m.color) }} title={`${m.who} is at work here`} />)}
                  </button>
                )}
              </span>
            </ContextMenu>
          );
        })}
        {dragging && dragging.at === tabs.length && <span role="none" className="sheet-tab-slot" data-drop="" />}
      </div>
      <Menu label={here.name} trigger={<IconButton label={`Actions for the tab ${here.name}`} hint="Or right-click a tab"><MoreHorizontal size={16} /></IconButton>} items={menuFor(here, tabs.indexOf(here))} />
      <IconButton label="Add a tab" hint="A board of its own, for another part of the site" onClick={async () => { const id = await onAdd(); if (id) rename(id); }}><Plus size={16} /></IconButton>
      <span className="sheet-tabs-info body-sm" aria-live="polite">{info}</span>
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={`Delete the tab ${deleting?.name ?? ""}?`}
        description={deleting ? deleteSays(facts.get(deleting.id)) : undefined} confirmLabel="Delete the tab"
        onConfirm={() => { if (deleting) onDelete(deleting.id); setDeleting(null); }} />
    </div>
  );
}

/** What deleting a tab takes with it. */
function deleteSays(f?: TabFacts): string {
  const parts = f ? [f.sections && `${f.sections} section${f.sections === 1 ? "" : "s"}`, f.frames && `${f.frames} frame${f.frames === 1 ? "" : "s"}`, f.labels && `${f.labels} label${f.labels === 1 ? "" : "s"}`].filter((x): x is string => !!x) : [];
  if (!parts.length) return "Undo brings it back.";
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `It takes ${list} with it. Undo brings them back.`;
}

/** A tab's name, being changed: Enter keeps it, Escape leaves it as it was. */
function TabName({ tab, onDone }: { tab: DesignTab; onDone: (name: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (v: string | null) => { if (done.current) return; done.current = true; onDone(v); };
  // Focused once a menu that asked for it has closed and given the focus back.
  useEffect(() => { const t = setTimeout(() => { ref.current?.focus(); ref.current?.select(); }, 20); return () => clearTimeout(t); }, []);
  return (
    <input ref={ref} className="sheet-tab sheet-tab-input" aria-label={`Rename the tab ${tab.name}`} defaultValue={tab.name} maxLength={80}
      size={Math.max(6, tab.name.length + 1)}
      onBlur={(e) => finish(e.target.value.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); finish(e.currentTarget.value.trim() || null); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(null); }
      }} />
  );
}
