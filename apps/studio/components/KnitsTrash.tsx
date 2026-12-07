"use client";

// A project's Trash, in Knits: each thing as one move put it there (a whole knit, a version of
// one, or formats of a version), with Restore, or Delete forever from its menu. Empty Trash
// deletes all of it for good. Only a person does either: a model can't.

import { useState } from "react";
import { api, type TrashItem } from "@knitted/core/client";
import { Button, ConfirmDialog, EmptyState, IconButton, Menu, SkeletonSection, icons, useToast } from "@knitted/ui";
import { formatBytes, timeAgo } from "@/lib/hooks";
import { KnitPicture } from "./KnitPicture";

const { Trash2, ArchiveRestore, MoreHorizontal } = icons;

/** Days left before it is deleted for good, or null when the Trash keeps things until it is emptied. */
const daysLeft = (iso: string, days: number) => (days ? Math.max(0, days - Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)) : null);
/** What one thing in the Trash is: "The whole knit · 3 files", "Version 2 · PNG", "PNG 2x". */
const whatItIs = (i: TrashItem) => i.what === "version" ? `Version ${i.versionNo ?? ""} · ${i.formats.join(", ")}`.replace("Version  ·", "A version ·")
  : i.what === "format" ? i.formats.join(", ")
  : i.ids.length > 1 ? `The whole knit · ${i.ids.length} files` : i.formats.join(", ");
const things = (items: TrashItem[]) => (items.every((i) => i.what === "knit") ? (items.length === 1 ? "1 knit" : `${items.length} knits`) : items.length === 1 ? "1 thing" : `${items.length} things`);

export function KnitsTrash({ projectId, trash, onChanged }: {
  projectId: string; trash: { items: TrashItem[]; bytes: number; days: number } | null; onChanged: () => Promise<void>;
}) {
  const toast = useToast();
  const [emptying, setEmptying] = useState(false);
  const [forever, setForever] = useState<TrashItem | null>(null);
  if (!trash) return <SkeletonSection tiles={3} min={190} />;
  const { items, bytes, days } = trash;
  const restore = async (them: TrashItem[]) => {
    try {
      await api.trash.restore(projectId, them.flatMap((i) => i.ids));
      await onChanged();
      toast(them.length === 1 ? `Put ${them[0]!.label} back in Knits` : `Put ${them.length} back in Knits`);
    } catch (e) { toast.problem((e as Error).message); }
  };
  const gone = (r: { deleted: number; bytes: number; kept: number }) =>
    `Deleted ${r.deleted === 1 ? "1 file" : `${r.deleted} files`} for good, ${formatBytes(r.bytes)}.${r.kept ? ` ${r.kept === 1 ? "1 is" : `${r.kept} are`} kept until a scheduled post of ${r.kept === 1 ? "it" : "them"} has gone out.` : ""}`;

  if (!items.length) return <EmptyState title="The Trash is empty" body={`A knit, a version or a format moved to the Trash waits here ${days ? `${days} days` : "until you empty it"}, to put back if you want it.`} />;
  return (
    <div style={{ display: "grid", gap: "var(--space-4)" }}>
      <div className="trash-bar">
        <Trash2 size={16} aria-hidden />
        <p className="body-sm" style={{ margin: 0 }}><b>{things(items)} in the Trash, {formatBytes(bytes)}.</b> {days ? `Each is deleted for good ${days} days after it was trashed, or when you empty it.` : "Nothing is deleted for good until you empty it."}</p>
        <span className="grow" />
        <Button size="sm" onClick={() => void restore(items)}><ArchiveRestore size={13} aria-hidden /> Restore all</Button>
        <Button size="sm" variant="danger" onClick={() => setEmptying(true)}>Empty Trash</Button>
      </div>
      <ul className="trash-grid" aria-label="In the Trash">
        {items.map((i) => {
          const left = daysLeft(i.trashedAt, days);
          return (
            <li key={i.ids.join()} className="card trash-card">
              <div className="thumb" aria-hidden style={{ padding: "var(--space-2)" }}>
                <div style={{ width: i.knit.width / i.knit.height > 0.8 ? "100%" : `${(i.knit.width / i.knit.height / 0.8) * 100}%`, aspectRatio: `${i.knit.width} / ${i.knit.height}`, borderRadius: "var(--radius-sm)", overflow: "hidden" }}>
                  <KnitPicture knit={i.knit} />
                </div>
              </div>
              <p className="label" style={{ margin: "var(--space-2) 0 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{i.label}</p>
              <p className="eyebrow knit-meta" style={{ margin: 0 }}><span className="knit-meta-text">{whatItIs(i)} · {formatBytes(i.bytes)}</span></p>
              <p className="body-sm muted" style={{ margin: 0 }}>Trashed {timeAgo(i.trashedAt)}{left === null ? "" : left === 0 ? " · deleted when knitted next starts" : ` · ${left === 1 ? "1 day" : `${left} days`} left`}</p>
              <span className="trash-card-acts">
                <Button size="sm" onClick={() => void restore([i])} aria-label={`Restore ${i.label}`}>Restore</Button>
                <Menu trigger={<IconButton label={`More for ${i.label}`}><MoreHorizontal size={16} /></IconButton>}
                  items={[{ label: "Delete forever", icon: <Trash2 size={14} aria-hidden />, danger: true, onSelect: () => setForever(i) }]} />
              </span>
            </li>
          );
        })}
      </ul>
      <ConfirmDialog open={emptying} onOpenChange={setEmptying} title="Empty the Trash?"
        description={`${things(items)} and their files are deleted for good, ${formatBytes(bytes)}. This can't be undone.`} confirmLabel="Empty Trash"
        onConfirm={async () => { try { const r = await api.trash.empty(projectId); await onChanged(); toast(gone(r)); } catch (e) { toast.problem((e as Error).message); } }} />
      <ConfirmDialog open={!!forever} onOpenChange={(o) => !o && setForever(null)} title={`Delete ${forever?.label ?? "it"} for good?`}
        description={forever ? `${whatItIs(forever)}, ${formatBytes(forever.bytes)}. ${forever.ids.length === 1 ? "Its file is" : "Its files are"} deleted from disk. This can't be undone.` : undefined} confirmLabel="Delete forever"
        onConfirm={async () => { const f = forever!; try { const r = await api.trash.empty(projectId, f.ids); await onChanged(); toast(gone(r)); } catch (e) { toast.problem((e as Error).message); } }} />
    </div>
  );
}
