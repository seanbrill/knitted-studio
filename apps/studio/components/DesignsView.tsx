"use client";

// A project's design sheets: each a whole site on one board, in labelled sections. Start one
// from the brand or blank, or ask the model to design one. With Drafts on (?drafts=1), the drafts
// a model made for a proposal too, first and marked, and those discarded and still in the Trash.

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { api } from "@knitted/core/client";
import type { DesignMeta, Swatch } from "@knitted/core";
import { Button, Dialog, EmptyState, Field, IconButton, Input, Menu, SkeletonSection, Switch, useToast, icons } from "@knitted/ui";
import { timeAgo, useLive } from "@/lib/hooks";
import { leadOf, useMarks } from "@/lib/agent";
import { ModelMark } from "./ModelMark";
import { brandKey, frameDoc, framePicUrl } from "@/lib/design";
import { AskModelButton, aboutDesign } from "./AskModel";
import { CommitDraft, DiscardedDrafts } from "./Drafts";
import { useDesignExport } from "./useDesignExport";

const { Plus, MessageSquare, MoreHorizontal, Copy, Trash2, Download, GitMerge } = icons;
const START = [
  { value: "brand", label: "From your brand", what: "Foundations, a Header and Footer every page shares, and a home page made of blocks, on a computer and a phone, drawn with your Swatch: its words and pictures are yours to fill in." },
  { value: "blank", label: "Blank", what: "One empty section, for you or your model to fill." },
] as const;

/** A draft still open: made for a proposal, not committed or discarded. */
const isDraft = (d: DesignMeta) => !!d.draft && !d.draft.committedAt && !d.draft.discardedAt;

/** "4 sections, 10 frames", and the patterns, Yarn and parts placed beside them: ", 2 pieces". More than one tab leads: "2 tabs, ". */
export const counts = (d: Pick<DesignMeta, "sections"> & { tabs?: unknown[] }) => {
  const all = d.sections.flatMap((s) => s.frames);
  const pieces = all.filter((f) => f.piece).length, frames = all.length - pieces;
  const tabs = d.tabs && d.tabs.length > 1 ? `${d.tabs.length} tabs, ` : "";
  return `${tabs}${d.sections.length} section${d.sections.length === 1 ? "" : "s"}, ${frames} frame${frames === 1 ? "" : "s"}${pieces ? `, ${pieces} piece${pieces === 1 ? "" : "s"}` : ""}`;
};

export function DesignsView({ projectId }: { projectId: string }) {
  const toast = useToast();
  const { run: download, status: downloading } = useDesignExport();
  const router = useRouter();
  const path = usePathname();
  const withDrafts = useSearchParams().get("drafts") === "1";
  const { data: sheets, refresh: refreshSheets } = useLive(() => api.designs.list(projectId), [projectId]);
  const { data: drafts, refresh: refreshDrafts } = useLive(() => api.designs.drafts(projectId), [projectId]);
  const refresh = async () => { await Promise.all([refreshSheets(), refreshDrafts()]); };
  // Drafts first, marked, with the switch on; the switch shows while there are any.
  const designs = sheets && (withDrafts ? [...(drafts?.open ?? []), ...sheets] : sheets);
  const draftCount = (drafts?.open.length ?? 0) + (drafts?.discarded.length ?? 0);
  const [committing, setCommitting] = useState<DesignMeta | null>(null);
  const { data: swatches } = useLive(() => api.swatches.list(projectId), [projectId]);
  const { data: project } = useLive(() => api.projects.get(projectId), [projectId]);
  const swatch = swatches?.find((s) => s.id === project?.swatchId) ?? swatches?.[0];
  // What a model is changing or looking at, outlined on its card.
  const marks = useMarks((w) => [w.designId, ...(w.thingIds ?? [])]);
  const lead = leadOf(marks);
  const [creating, setCreating] = useState(false);
  // Open comments on each sheet.
  const { data: notes } = useLive(() => api.comments.counts(projectId), [projectId]);
  const noted = (id: string) => notes?.[id] ?? 0;
  const commentsWords = (n: number) => `${n} open comment${n === 1 ? "" : "s"}`;

  const act = async (fn: () => Promise<unknown>, msg?: string, undo?: () => Promise<unknown>) => {
    try { await fn(); await refresh(); if (msg) toast(msg, undo ? { label: "Undo", onClick: () => void undo().then(refresh) } : undefined); } catch (e) { toast.problem((e as Error).message); }
  };

  return (
    <section aria-labelledby="designs-h">
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", flexWrap: "wrap", marginBottom: "var(--space-4)" }}>
        <h2 id="designs-h" className="h2" style={{ margin: 0, flex: 1 }}>Designs</h2>
        {(draftCount > 0 || withDrafts) && (
          <label className="body-sm" style={{ display: "inline-flex", alignItems: "center", gap: "var(--space-2)", cursor: "pointer" }}>
            <Switch checked={withDrafts} label={`Drafts${drafts?.open.length ? `, ${drafts.open.length} open` : ""}`} onCheckedChange={(on) => router.replace(on ? `${path}?drafts=1` : path)} />
            Drafts{drafts?.open.length ? <span className="muted">{drafts.open.length}</span> : null}
          </label>
        )}
        {downloading}
        <AskModelButton about={aboutDesign(projectId)} />
        <Button variant="primary" onClick={() => setCreating(true)}><Plus size={14} aria-hidden /> New design</Button>
      </div>
      {!designs || !swatch ? <SkeletonSection tiles={0} cards={3} min={280} ratio="16 / 10" />
        : !designs.length ? <EmptyState title="No designs yet" body="A design sheet is a whole site on one board, like a Figma file: its colours and type, the pieces every page shares, and each page on a computer and a phone, in labelled sections. Start one from your brand, or ask your model to design one." action={<Button variant="primary" onClick={() => setCreating(true)}><Plus size={14} aria-hidden /> New design</Button>} />
        : (
          <ul className="arrive-list" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: "var(--space-4)" }}>
            {designs.map((d) => (
              <li key={d.id} className="card card-link" style={{ padding: "var(--space-3)", position: "relative" }}>
                <Link href={`/projects/${projectId}/designs/${d.id}`} aria-label={`Open ${d.draft ? "the draft " : ""}${d.name}${noted(d.id) ? `, ${commentsWords(noted(d.id))}` : ""}`} style={{ position: "absolute", inset: 0, zIndex: 1, borderRadius: "var(--radius-md)" }} />
                <ModelMark mark={marks.get(d.id)} lead={lead === d.id} />
                <Preview design={d} swatch={swatch} projectId={projectId} />
                <p className="label" style={{ margin: "var(--space-3) 0 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{isDraft(d) && <span className="draft-badge" style={{ marginRight: 8 }}>Draft</span>}{d.name}</p>
                {isDraft(d) && <p className="body-sm" style={{ margin: "2px 0 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={`For ${d.draft!.label}, by ${d.draft!.owner}`}>For {d.draft!.label}, by {d.draft!.owner}</p>}
                <p className="body-sm" style={{ margin: "2px 0 0", color: "var(--ink-muted)" }}>{counts(d)}, changed {timeAgo(d.updatedAt)}{noted(d.id) > 0 && <span className="comment-count" title={commentsWords(noted(d.id))} style={{ marginLeft: 8 }}><MessageSquare size={12} aria-hidden />{noted(d.id)}</span>}</p>
                <span style={{ position: "absolute", top: 8, right: 8, zIndex: 2 }}>
                  <Menu trigger={<IconButton label={`Actions for ${d.name}`}><MoreHorizontal size={16} /></IconButton>} items={isDraft(d) ? [
                    { label: "Commit...", icon: <GitMerge size={14} />, onSelect: () => setCommitting(d) },
                    { label: "Discard", icon: <Trash2 size={14} />, danger: true, onSelect: () => void act(() => api.designs.discard(d.id), `Discarded ${d.name}. It is in the Trash, below.`, () => api.designs.restore(d.id)) },
                  ] : [
                    { label: "Make a copy", icon: <Copy size={14} />, onSelect: () => void act(() => api.designs.duplicate(d.id), `Copied ${d.name}`) },
                    { label: "Download the code", icon: <Download size={14} />, onSelect: () => void download(d.id, { kind: "code" }, `Putting together the code of ${d.name}`) },
                    { label: "Download everything, with a style guide", icon: <Download size={14} />, onSelect: () => void download(d.id, { kind: "bundle" }, `Putting together everything in ${d.name}`) },
                    { label: "Delete", icon: <Trash2 size={14} />, danger: true, onSelect: () => void act(() => api.designs.remove(d.id), `Deleted ${d.name}`, () => api.designs.restore(d.id)) },
                  ]} />
                </span>
              </li>
            ))}
          </ul>
        )}
      {withDrafts && drafts && <DiscardedDrafts list={drafts.discarded} onChanged={refresh} />}
      {committing && <CommitDraft draft={committing} projectId={projectId} open onOpenChange={(o) => !o && setCommitting(null)} />}
      <NewDesign projectId={projectId} open={creating} onOpenChange={setCreating} />
    </section>
  );
}

/**
 * The first page of the sheet, small: a picture of what it is, drawn by the studio. Where the
 * studio cannot draw pictures, the page itself, drawn here.
 */
function Preview({ design, swatch, projectId }: { design: DesignMeta; swatch: Swatch; projectId: string }) {
  // A page of the site's own, not a pattern or a picture placed beside it.
  const all = design.sections.flatMap((s) => s.frames).filter((x) => !x.piece);
  const f = all.find((x) => /home|landing|page/i.test(x.name) && x.width >= 1000) ?? all.find((x) => x.width >= 1000) ?? all[0];
  const [w, setW] = useState(0);
  const [live, setLive] = useState<{ html: string; css: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const brand = useMemo(() => brandKey(swatch), [swatch]);
  const h = f ? f.height ?? Math.round(f.width * 0.625) : 0;
  return (
    <div className="design-card-preview" ref={(el) => { if (el && el.clientWidth !== w) setW(el.clientWidth); }}>
      {f && !failed && <img src={framePicUrl(design.id, f, brand)} alt="" decoding="async" loading="lazy" draggable={false}
        onError={() => { setFailed(true); void api.designs.code(design.id, [f.id]).then((c) => c[f.id] && setLive(c[f.id])).catch(() => {}); }} />}
      {f && live && w > 0 && <iframe title={`${f.name}, a preview`} aria-hidden tabIndex={-1} inert sandbox="allow-same-origin" srcDoc={frameDoc({ ...f, ...live, height: h }, swatch, projectId)}
        style={{ width: f.width, height: h, transform: `scale(${w / f.width})` }} />}
    </div>
  );
}

function NewDesign({ projectId, open, onOpenChange }: { projectId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [name, setName] = useState("Website");
  const [start, setStart] = useState<"brand" | "blank">("brand");
  const [err, setErr] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      const d = await api.designs.create(projectId, { name: name.trim() || "Website", start });
      router.push(`/projects/${projectId}/designs/${d.id}`);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) { setErr(undefined); setBusy(false); } }} title="New design" description="A whole site on one board, in your brand."
      actions={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" busy={busy} onClick={make}>{busy ? "Starting..." : "Start it"}</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void make(); }} style={{ display: "grid", gap: "var(--space-4)" }}>
        <Field label="Name" htmlFor="design-name" error={err}><Input id="design-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <fieldset style={{ border: 0, margin: 0, padding: 0, display: "grid", gap: "var(--space-2)" }}>
          <legend className="field-label" style={{ marginBottom: "var(--space-2)" }}>Start</legend>
          {START.map((s) => (
            <label key={s.value} className="card" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "var(--space-3)", padding: "var(--space-3)", cursor: "pointer", borderColor: start === s.value ? "var(--ember)" : undefined }}>
              <input type="radio" name="design-start" value={s.value} checked={start === s.value} onChange={() => setStart(s.value)} />
              <span><span className="label" style={{ display: "block" }}>{s.label}</span><span className="body-sm" style={{ color: "var(--ink-muted)" }}>{s.what}</span></span>
            </label>
          ))}
        </fieldset>
      </form>
    </Dialog>
  );
}
