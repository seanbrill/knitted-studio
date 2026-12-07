"use client";

// Drafts (December plan, phase 12): sheets a model made for a proposal, out of the project's
// Designs until the person, or the model, commits one into a sheet. The bar on an open draft says
// so, with Commit and Discard; Designs, with Drafts on, shows the drafts discarded and still in the
// Trash, to bring back or delete for good.

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@knitted/core/client";
import type { DesignMeta } from "@knitted/core";
import { Button, ConfirmDialog, Dialog, Field, Select, icons, useToast } from "@knitted/ui";
import { timeAgo, useLive } from "@/lib/hooks";

const { ArchiveRestore, GitMerge, Trash2 } = icons;

/** Where a draft's Designs are shown: with Drafts on, so it can be found. */
export const draftsHref = (projectId: string) => `/projects/${projectId}/designs?drafts=1`;

/** The bar on an open draft: what it is for, that it is not the project's yet, and what to do with it. */
export function DraftBar({ design, projectId }: { design: DesignMeta; projectId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [committing, setCommitting] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const d = design.draft;
  if (!d || d.committedAt || d.discardedAt) return null;
  return (
    <div className="draft-bar" role="region" aria-label="This is a draft">
      <span className="draft-badge">Draft</span>
      <p className="body-sm" style={{ margin: 0 }}><b>A draft for {d.label}.</b> Not part of the project until it is committed. <span className="muted">Made by {d.owner}, {timeAgo(d.createdAt)}.</span></p>
      <span className="grow" />
      <Button size="sm" onClick={() => setDiscarding(true)}><Trash2 size={13} aria-hidden /> Discard</Button>
      <Button size="sm" variant="primary" onClick={() => setCommitting(true)}><GitMerge size={13} aria-hidden /> Commit...</Button>
      <CommitDraft draft={design} projectId={projectId} open={committing} onOpenChange={setCommitting} />
      <ConfirmDialog open={discarding} onOpenChange={setDiscarding} title={`Discard "${design.name}"?`}
        description="It goes to the Trash, and can be brought back from Designs, with Drafts on, until it is deleted for good."
        confirmLabel="Discard"
        onConfirm={async () => {
          try {
            const r = await api.designs.discard(design.id);
            router.push(draftsHref(projectId));
            toast(r.until ? `Discarded ${design.name}. It is in the Trash until ${new Date(r.until).toLocaleDateString()}.` : `Discarded ${design.name}.`,
              { label: "Undo", onClick: () => void api.designs.restore(design.id).then(() => router.push(`/projects/${projectId}/designs/${design.id}`)) });
          } catch (e) { toast.problem((e as Error).message); }
        }} />
    </div>
  );
}

/**
 * Commit a draft: into one of the project's sheets, where each of its tabs becomes a tab (the ones
 * ticked), in one change Undo there takes back; or as a sheet of its own.
 */
export function CommitDraft({ draft, projectId, open, onOpenChange }: { draft: DesignMeta; projectId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const toast = useToast();
  const { data: sheets } = useLive(() => (open ? api.designs.list(projectId) : Promise.resolve(null)), [projectId, open]);
  const into = (sheets ?? []).filter((s) => s.id !== draft.id);
  const [target, setTarget] = useState<string>("");
  const chosen = target || into[0]?.id || "new";
  const filled = draft.tabs.filter((t) => draft.sections.some((s) => s.tab === t.id && s.frames.length));
  const [off, setOff] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | undefined>();
  const name = into.find((s) => s.id === chosen)?.name;
  const tabs = filled.filter((t) => !off.has(t.id));
  const go = async () => {
    setBusy(true); setErr(undefined);
    try {
      const r = await api.designs.commit(draft.id, { into: chosen, ...(chosen !== "new" && off.size ? { tabs: tabs.map((t) => t.id) } : {}) });
      onOpenChange(false);
      router.push(`/projects/${projectId}/designs/${r.designId}`);
      toast(chosen === "new" ? `${draft.name} is a sheet of the project now.` : `Committed into ${name}: ${Object.keys(r.frames).length} frame${Object.keys(r.frames).length === 1 ? "" : "s"}. Undo there takes it back.`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) { setErr(undefined); setOff(new Set()); } }} title={`Commit "${draft.name}"`}
      description={draft.draft ? `A draft for ${draft.draft.label}, made by ${draft.draft.owner}.` : undefined}
      actions={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" busy={busy} disabled={chosen !== "new" && !tabs.length} onClick={() => void go()}>{busy ? "Committing..." : "Commit"}</Button></>}>
      <div style={{ display: "grid", gap: "var(--space-4)" }}>
        <Field label="Into" htmlFor="commit-into" error={err}>
          <Select id="commit-into" value={chosen} onValueChange={setTarget}
            options={[...into.map((s) => ({ value: s.id, label: s.name })), { value: "new", label: "A sheet of its own" }]} />
        </Field>
        {chosen === "new"
          ? <p className="body-sm muted" style={{ margin: 0 }}>The draft becomes a sheet of the project, in Designs, as it is.</p>
          : (
            <fieldset style={{ border: 0, margin: 0, padding: 0, display: "grid", gap: "var(--space-2)" }}>
              <legend className="field-label" style={{ marginBottom: "var(--space-2)" }}>Its tabs, each a tab on {name ?? "the sheet"}</legend>
              {filled.map((t) => (
                <label key={t.id} className="body-sm" style={{ display: "flex", gap: "var(--space-2)", alignItems: "center", cursor: "pointer" }}>
                  <input type="checkbox" checked={!off.has(t.id)} onChange={(e) => setOff((o) => { const n = new Set(o); if (e.target.checked) n.delete(t.id); else n.add(t.id); return n; })} />
                  {t.name} <span className="muted">({draft.sections.filter((s) => s.tab === t.id).reduce((n, s) => n + s.frames.length, 0)} frames)</span>
                </label>
              ))}
              <p className="body-sm muted" style={{ margin: 0 }}>One change on {name ?? "the sheet"}: Undo there takes all of it back. A tab name it has already gets the draft's name after it.</p>
            </fieldset>
          )}
      </div>
    </Dialog>
  );
}

/** Whole days until a discarded draft goes for good. */
const left = (until: string) => Math.max(0, Math.ceil((Date.parse(until) - Date.now()) / 86_400_000));

type Discarded = { id: string; name: string; label: string; owner: string; discardedAt: string; until: string | null };

/** Drafts discarded and still in the Trash: bring one back, or delete it for good. */
export function DiscardedDrafts({ list, onChanged }: { list: Discarded[]; onChanged: () => Promise<unknown> }) {
  const toast = useToast();
  const [forever, setForever] = useState<Discarded | null>(null);
  if (!list.length) return null;
  return (
    <section aria-labelledby="discarded-h" style={{ marginTop: "var(--space-6)" }}>
      <h3 id="discarded-h" className="h3" style={{ margin: "0 0 var(--space-1)" }}>Discarded drafts</h3>
      <p className="body-sm muted" style={{ margin: "0 0 var(--space-3)" }}>In the Trash. Bring one back to look at it again, or commit it after all.</p>
      <ul className="discarded-list">
        {list.map((d) => {
          const n = d.until ? left(d.until) : null;
          return (
            <li key={d.id} className="card">
              <div style={{ minWidth: 0, flex: 1 }}>
                <p className="label" style={{ margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.name}</p>
                <p className="body-sm muted" style={{ margin: 0 }}>For {d.label}, by {d.owner}. Discarded {timeAgo(d.discardedAt)}{n === null ? "" : n === 0 ? ", deleted when knitted next starts" : `, ${n === 1 ? "1 day" : `${n} days`} left`}.</p>
              </div>
              <Button size="sm" aria-label={`Bring back, ${d.name}`} onClick={async () => { try { await api.designs.restore(d.id); await onChanged(); toast(`Brought back ${d.name}, as a draft.`); } catch (e) { toast.problem((e as Error).message); } }}><ArchiveRestore size={13} aria-hidden /> Bring back</Button>
              <Button size="sm" variant="ghost" aria-label={`Delete forever, ${d.name}`} onClick={() => setForever(d)}><Trash2 size={13} aria-hidden /> Delete forever</Button>
            </li>
          );
        })}
      </ul>
      <ConfirmDialog open={!!forever} onOpenChange={(o) => !o && setForever(null)} title={`Delete "${forever?.name ?? "it"}" for good?`}
        description="The draft, its frames and any pictures exported from it are deleted. This can't be undone." confirmLabel="Delete forever"
        onConfirm={async () => { const f = forever!; try { await api.designs.forget(f.id); await onChanged(); toast(`Deleted ${f.name} for good.`); } catch (e) { toast.problem((e as Error).message); } }} />
    </section>
  );
}
