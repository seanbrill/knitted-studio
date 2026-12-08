"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, pdfPageUrl, uploadYarn, yarnFileUrl, yarnThumbUrl } from "@knitted/core/client";
import { isInside, modelWords, nameOf, needsCredit, GEN_SOURCES, LIBRARY_ID, STOCK_SOURCES, type CropBox, type Shelf, type Yarn, type YarnKind } from "@knitted/core";
import {
  Button, Chip, ConfirmDialog, ContextMenu, Dialog, Drawer, DropZone, EmptyState, Field, IconButton, Input, Menu, SegmentedControl, Select, SkeletonSection, Textarea,
  Tip, icons, useToast, type MenuItems,
} from "@knitted/ui";
import { formatBytes, timeAgo, useLive } from "@/lib/hooks";
import { leadOf, useMarks } from "@/lib/agent";
import { ModelMark } from "./ModelMark";
import { useUploads, type UploadItem } from "@/lib/uploads";
import { FolderCrumbs, FolderDialogs, FolderList, InFolder, NewFolderButton, counted, useFolders } from "./Folders";
import { TagFilter, ViewBar, commonSorts, layout, useView, type SortBy } from "./Views";
import { AskModelButton, AskModelDialog, aboutDrawing, aboutYarn } from "./AskModel";
import { RenameDialog } from "./ProjectsView";
import { MakeDialog, type MakeStart } from "./MakeDialog";
import { PickBox, SelectionBar, TagDialog, picking, tagWords, useListKeys, useSelection } from "./Selection";
import { keyText } from "./Shortcuts";

const { Upload, Plus, Search, FileText, Music, Film, Type, Image: ImageIcon, X, AlertTriangle, Trash2, Download, Link2: LinkIcon, RotateCcw, FolderInput, FilePdf, Crop, BookOpen, Monitor, Smartphone, ChevronLeft, ChevronRight, Play, Library, Images, Copy, ExternalLink, Wand2, ChevronDown, Maximize2, MoreHorizontal, Pencil, Sparkles, Tag, Box } = icons;
const spoken = (path: string) => path.split("/").join(" / ");

const KINDS: { value: "all" | YarnKind; label: string }[] = [
  { value: "all", label: "All" }, { value: "image", label: "Images" }, { value: "video", label: "Video" },
  { value: "audio", label: "Audio" }, { value: "font", label: "Fonts" }, { value: "pdf", label: "PDFs" }, { value: "model", label: "3D" }, { value: "copy", label: "Saved text" },
];
const KIND_ICON = { image: ImageIcon, video: Film, audio: Music, font: Type, copy: FileText, pdf: FilePdf, model: Box } as const;
const KIND_WORD: Record<YarnKind, string> = { image: "picture", video: "video", audio: "sound", font: "font", copy: "saved text", pdf: "PDF", model: "3D model" };

/** What each shelf is called, and what it says about itself. */
const SHELF = {
  yarn: { title: "Yarn", what: "Yarn", copy: "Save text", copyName: "Saved text", search: "Search yarn", first: "Add your first Yarn", drop: "Drop photos, logos, video, audio, fonts, PDFs or text here. You can also paste a screenshot." },
  reference: { title: "Reference", what: "the reference", copy: "New note", copyName: "Note", search: "Search the reference", first: "Add reference", drop: "Drop menus, brochures, price lists, screenshots and photos of the business here: things for your model to look at and read. Cut a picture out of one into Yarn to use it in a pattern." },
} as const;

/** One line of what a file is: kind, size, length, pages. Shown and announced alike. */
const factsOf = (y: Yarn) => y.kind === "model" ? `3D model${y.meta.model ? ` · ${modelWords(y.meta.model)}` : ""}` : `${y.kind === "pdf" ? "PDF" : y.kind}${y.width ? ` · ${y.width}x${y.height}` : ""}${y.durationMs ? ` · ${(y.durationMs / 1000).toFixed(1)}s` : ""}${y.kind === "pdf" ? ` · ${y.meta.pages ?? 1} page${(y.meta.pages ?? 1) === 1 ? "" : "s"}` : ""}`;

const YARN_SORTS: SortBy<Yarn>[] = [
  ...commonSorts<Yarn>(),
  { value: "kind", label: "Kind", key: (y) => `${y.kind} ${y.name}`, ways: ["A to Z", "Z to A"] },
  { value: "size", label: "Size on disk", key: (y) => y.bytes, desc: true, ways: ["biggest first", "smallest first"] },
];

function useFontFace(y: Yarn): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (y.kind !== "font") return;
    let live = true;
    const face = new FontFace(`yarn-${y.id}`, `url(${yarnFileUrl(y)})`);
    face.load().then((f) => { document.fonts.add(f); if (live) setReady(true); }).catch(() => {});
    return () => { live = false; };
  }, [y]);
  return ready;
}

function Waveform({ peaks }: { peaks: number[] }) {
  return (
    <svg viewBox={`0 0 ${peaks.length} 40`} preserveAspectRatio="none" width="100%" height="100%" aria-hidden role="presentation">
      {peaks.map((p, i) => <rect key={i} x={i + 0.15} width={0.7} y={20 - Math.max(0.5, p * 20)} height={Math.max(1, p * 40)} fill="var(--ember)" rx={0.3} />)}
    </svg>
  );
}

/** `top`: a picture of a whole web page shows its top, where the page starts, not its middle. */
export function YarnThumb({ y, large, top }: { y: Yarn; large?: boolean; top?: boolean }) {
  const fontReady = useFontFace(y);
  const box: React.CSSProperties = { width: "100%", height: "100%", display: "grid", placeItems: "center", background: "var(--surface-sunken)" };
  // A video's still says it plays: a play mark over it, wherever its picture is shown small.
  if (y.kind === "video" && y.meta.thumb && !large) return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <img src={yarnThumbUrl(y)} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block", background: "var(--surface-sunken)" }} />
      <span className="play-badge" aria-hidden><Play size={14} fill="currentColor" /></span>
    </div>
  );
  // A picture in a tile is a square made for it, sharp; the thumbnail is too small for a tall one.
  if (y.meta.thumb) return <img src={y.kind === "image" && !large ? yarnThumbUrl(y, top ? "top" : "tile") : yarnThumbUrl(y)} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: large || y.kind === "model" ? "contain" : "cover", objectPosition: top && !large ? "top" : undefined, background: "var(--surface-sunken)" }} />;
  if (y.kind === "font") return <div style={box}><span style={{ fontFamily: fontReady ? `yarn-${y.id}` : "var(--font-ui)", fontSize: large ? 96 : 44, lineHeight: 1 }}>Aa</span></div>;
  if (y.kind === "audio" && y.meta.peaks) return <div style={{ ...box, padding: 16 }}><Waveform peaks={y.meta.peaks} /></div>;
  if (y.kind === "copy") return <div style={{ ...box, padding: 12, alignItems: "start", overflow: "hidden" }}><p className="body-sm" style={{ margin: 0, color: "var(--ink-muted)", display: "-webkit-box", WebkitLineClamp: large ? 12 : 5, WebkitBoxOrient: "vertical", overflow: "hidden", whiteSpace: "pre-wrap" }}>{y.meta.text}</p></div>;
  const I = KIND_ICON[y.kind];
  return <div style={box}><I size={28} aria-hidden /></div>;
}

function UploadTray({ items, onCancel, onClear }: { items: UploadItem[]; onCancel: (id: number) => void; onClear: () => void }) {
  if (!items.length) return null;
  const active = items.filter((i) => i.status === "uploading" || i.status === "queued").length;
  return (
    <div className="panel floating" role="region" aria-label="Uploads" style={{ position: "fixed", right: 16, bottom: "calc(16px + var(--floor, 0px))", width: 340, maxHeight: 360, overflow: "auto", padding: "var(--space-3)", zIndex: 40 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "var(--space-2)" }}>
        <span className="label">{active ? `Uploading ${active}` : "Uploads done"}</span>
        {!active && <button className="btn btn-ghost btn-sm" onClick={onClear}>Clear</button>}
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "var(--space-2)" }}>
        {items.map((i) => (
          <li key={i.id} className="body-sm">
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{i.name}</span>
              {(i.status === "uploading" || i.status === "queued") && <button className="icon-btn" style={{ width: 22, height: 22 }} aria-label={`Cancel ${i.name}`} onClick={() => onCancel(i.id)}><X size={13} /></button>}
            </div>
            {(i.status === "uploading" || i.status === "queued") && (
              <div role="progressbar" aria-label={`Uploading ${i.name}`} aria-valuenow={Math.round(i.progress * 100)} aria-valuemin={0} aria-valuemax={100} style={{ height: 4, background: "var(--line)", borderRadius: 2, marginTop: 4 }}>
                <div style={{ width: `${i.progress * 100}%`, height: "100%", background: "var(--ember)", borderRadius: 2, transition: "width 120ms linear" }} />
              </div>
            )}
            {i.status === "done" && <span style={{ color: "var(--success)" }}>Added</span>}
            {i.status === "existing" && <span style={{ color: "var(--ink-muted)" }}>{i.folder === undefined || i.folder === i.into ? "Already in Yarn, using the existing one" : `Already in Yarn, ${i.folder ? `in ${spoken(i.folder)}` : "at the top"}, using that one`}</span>}
            {i.status === "cancelled" && <span style={{ color: "var(--ink-muted)" }}>Cancelled</span>}
            {i.status === "error" && <span className="field-error"><AlertTriangle size={13} aria-hidden /> {i.error}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** `open`: a file to open on arriving, by its id. */
export function YarnView({ projectId, shelf = "yarn", heading = true, open }: { projectId: string; shelf?: Shelf; heading?: boolean; open?: string }) {
  const toast = useToast();
  const words = SHELF[shelf];
  const router = useRouter();
  const section = shelf === "reference" ? "reference" : "yarn";
  const view = useView<Yarn>(section, YARN_SORTS, { sort: "newest" });
  const [cropping, setCropping] = useState<Yarn | null>(null);
  const [making, setMaking] = useState<MakeStart | null>(null);
  // Yarn is what a list is when it says no shelf.
  const asked = shelf === "yarn" ? undefined : shelf;
  // The Library's files are in every project's Yarn, but a project's page is its own files:
  // the Library has a page of its own, and a file moves between the two.
  const isLibrary = projectId === LIBRARY_ID;
  const [taking, setTaking] = useState<Yarn | null>(null);
  const [kind, setKind] = useState<"all" | YarnKind>("all");
  const [q, setQ] = useState("");
  const [tag, setTag] = useState<string | undefined>();
  const [detail, setDetail] = useState<string | null>(open ?? null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [urlOpen, setUrlOpen] = useState(false);
  const [over, setOver] = useState(false);
  const [bulkDelete, setBulkDelete] = useState(false);
  // What a dialog is about: the picked files, or the one whose menu it came from.
  const [tagFor, setTagFor] = useState<Yarn[] | null>(null);
  const [asking, setAsking] = useState<Yarn | null>(null);
  const [renaming, setRenaming] = useState<Yarn | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const { data, refresh } = useLive(() => api.yarn.list(projectId, { kind: kind === "all" ? undefined : kind, q: q || undefined, tag, shelf: asked, library: false }), [projectId, kind, q, tag, shelf]);
  const { data: all, refresh: refreshAll } = useLive(() => api.yarn.list(projectId, { shelf: asked, library: false }), [projectId, shelf]);
  const { data: shared } = useLive(() => (isLibrary || shelf !== "yarn" ? Promise.resolve(null) : api.yarn.list(LIBRARY_ID)), [isLibrary, shelf]);
  const reload = useCallback(async () => { await Promise.all([refresh(), refreshAll()]); }, [refresh, refreshAll]);
  const kit = useFolders(projectId, section, all, { onChanged: reload, peek: (t) => { const y = t as Yarn; return y.meta.thumb ? (y.kind === "image" ? yarnThumbUrl(y, "tile") : yarnThumbUrl(y)) : null; } });
  const uploads = useUploads(projectId, reload, shelf);
  const allTags = useMemo(() => (all ?? []).map((y) => y.tags), [all]);
  // A search or a filter looks in the folder the person is in and every folder inside it;
  // otherwise the folder shows what is in it, with its folders above.
  const filtering = !!(q || tag || kind !== "all");
  const shown = useMemo(() => view.sorted((data ?? []).filter((y) => (filtering ? isInside(y.folder, kit.here) : y.folder === kit.here))), [data, filtering, kit.here, view]);
  // What is selected and still in sight: moving it away, or opening another folder, lets it go.
  const sel = useSelection(shown);
  const marks = useMarks((w) => [w.yarnId, ...(w.thingIds ?? [])]);
  const lead = leadOf(marks);
  const picked = sel.picked;

  // Paste an image (a screenshot) straight in.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      const files = [...(e.clipboardData?.files ?? [])].map((f) => f.name && f.name !== "image.png" ? f : new File([f], `Pasted image ${new Date().toLocaleTimeString().replace(/[:\s]/g, "-")}.png`, { type: f.type }));
      if (files.length) { e.preventDefault(); uploads.add(files, kit.here); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [uploads, kit.here]);

  const hasFiles = (e: React.DragEvent) => [...e.dataTransfer.types].includes("Files");

  const share = async (list: Yarn[], to: string, where: string) => {
    let moved = 0;
    for (const y of list) { try { await api.yarn.share(y.id, to); moved++; } catch (e) { toast.problem((e as Error).message); } }
    sel.clear(); setDetail(null); await reload();
    if (moved) toast(`Moved ${list.length === 1 ? list[0].name : counted(moved, section)} ${where}`);
  };
  const toLibrary = (list: Yarn[]) => share(list, LIBRARY_ID, "to the Library. Every project can use it now.");

  // What the keys and the menus do, on one file or on the ones picked.
  const act = {
    move: (them: Yarn[]) => kit.askMove(them, them.length > 1 ? counted(them.length, section) : them[0]!.name),
    delete: (them: Yarn[]) => (them.length > 1 || (sel.has(them[0]!.id) && sel.count > 1) ? setBulkDelete(true) : void removeOne(them[0]!)),
  };
  useListKeys(shown, sel, { move: act.move, tag: setTagFor, rename: (t) => setRenaming(t[0]!), delete: act.delete });
  /**
   * A file's menu, the same from its ... button and a right-click, in the order every menu has.
   * On one of several picked, it acts on all of them and says so.
   */
  const menuFor = (y: Yarn): MenuItems => {
    const many = sel.has(y.id) && sel.count > 1 ? picked : null;
    const n = many?.length ?? 1;
    const canMake = shelf === "yarn" && !isLibrary && y.kind === "image";
    return [
      { label: "Open", icon: <Maximize2 size={14} aria-hidden />, onSelect: () => setDetail(y.id) },
      ...(many ? [] : [
        ...(y.kind === "image" || y.kind === "pdf" ? [{ label: "Cut out a part", icon: <Crop size={14} aria-hidden />, onSelect: () => setCropping(y) }] : []),
        ...(canMake ? [{ label: "Make a photo or video from it", icon: <Wand2 size={14} aria-hidden />, onSelect: () => setMaking({ from: [y] }) }] : []),
        { label: "Ask your model", icon: <Sparkles size={14} aria-hidden />, onSelect: () => setAsking(y) },
      ]),
      "separator",
      ...(many ? [] : [{ label: "Rename", icon: <Pencil size={14} aria-hidden />, shortcut: "R", onSelect: () => setRenaming(y) }]),
      { label: many ? `Move ${n} to folder` : "Move to folder", icon: <FolderInput size={14} aria-hidden />, shortcut: "M", onSelect: () => act.move(many ?? [y]) },
      { label: many ? `Tag ${n}` : "Add a tag", icon: <Tag size={14} aria-hidden />, shortcut: "T", onSelect: () => setTagFor(many ?? [y]) },
      ...(many ? [] : [{ label: "Download", icon: <Download size={14} aria-hidden />, onSelect: () => { const a = document.createElement("a"); a.href = yarnFileUrl(y); a.download = y.originalName; document.body.append(a); a.click(); a.remove(); } }]),
      "separator",
      { label: many ? `Delete ${counted(n, section)}` : "Delete", icon: <Trash2 size={14} aria-hidden />, danger: true, shortcut: keyText(["Delete"]), onSelect: () => act.delete(many ?? [y]) },
    ];
  };
  const more = (y: Yarn, inRow?: boolean) => <Menu trigger={<IconButton label={`Actions for ${y.name}`} className={`card-more${inRow ? " in-row" : ""}`}><MoreHorizontal size={16} /></IconButton>} items={menuFor(y)} />;

  const removeOne = async (y: Yarn) => {
    await api.yarn.remove(y.id); await refresh(); setDetail(null);
    toast(`Deleted ${y.name}`, { label: "Undo", onClick: async () => { await api.yarn.undelete(y.id); await refresh(); } }, 10_000);
  };

  return (
    <div
      onDragEnter={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(true); } }}
      onDragOver={(e) => { if (hasFiles(e)) e.preventDefault(); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false); }}
      onDrop={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(false); uploads.add([...e.dataTransfer.files], kit.here); } }}
      style={{ position: "relative", minHeight: 420 }}
    >
      {over && <div aria-hidden style={{ position: "absolute", inset: -8, zIndex: 20, border: "2px dashed var(--ember)", background: "var(--tint)", borderRadius: "var(--radius-lg)", display: "grid", placeItems: "center" }}><span className="h2">Drop to add to {kit.here ? nameOf(kit.here) : words.title}</span></div>}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--space-3)", flexWrap: "wrap", marginBottom: "var(--space-4)" }}>
        {heading ? <h2 className="h2">{words.title}</h2> : <h3 className="h3" style={{ margin: 0 }}>{words.title}</h3>}
        <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
          <NewFolderButton kit={kit} />
          {shelf === "yarn" && projectId !== LIBRARY_ID && <AskModelButton about={aboutDrawing(projectId, kit.here || undefined)} />}
          {/* Every other way in, behind one button: Upload stays the one to press. */}
          <Menu trigger={<Button tip="Make one, find free stock, fetch a file from a link, or save text"><Plus size={14} aria-hidden /> Add <ChevronDown size={13} aria-hidden /></Button>} items={[
            ...(shelf === "yarn" && projectId !== LIBRARY_ID ? [{ label: "Make a photo or a video", icon: <Wand2 size={14} aria-hidden />, onSelect: () => setMaking({}) }] : []),
            ...(shelf === "yarn" ? [{ label: "Free stock photos", icon: <Images size={14} aria-hidden />, onSelect: () => router.push(`/stock?to=${projectId}`) }] : []),
            { label: "From a link", icon: <LinkIcon size={14} aria-hidden />, onSelect: () => setUrlOpen(true) },
            { label: words.copy, icon: <FileText size={14} aria-hidden />, onSelect: () => setCopyOpen(true) },
          ]} />
          <Button variant="primary" tip="Pictures, video, sound, fonts, PDFs or text, from this computer. You can also drop or paste them here." onClick={() => fileInput.current?.click()}><Upload size={14} aria-hidden /> Upload</Button>
          <input ref={fileInput} type="file" multiple hidden aria-label="Choose files to upload" onChange={(e) => { uploads.add([...(e.target.files ?? [])], kit.here); e.target.value = ""; }} />
        </div>
      </div>

      {shared && shared.length > 0 && !kit.here && (
        <p className="body-sm" style={{ margin: "0 0 var(--space-3)", color: "var(--ink-muted)", display: "flex", gap: 6, alignItems: "center" }}>
          <Library size={14} aria-hidden /> {shared.length === 1 ? "1 file" : `${shared.length} files`} in the Library {shared.length === 1 ? "is" : "are"} in this project&apos;s Yarn too, in the editor. <Link className="link" href="/library">Open the Library</Link>
        </p>
      )}
      <FolderCrumbs kit={kit} />
      <div style={{ display: "flex", gap: "var(--space-3)", alignItems: "center", flexWrap: "wrap", marginBottom: "var(--space-4)" }}>
        <SegmentedControl<"all" | YarnKind> label="Kind" value={kind} onChange={setKind} options={KINDS} />
        <div style={{ position: "relative", width: 220 }}>
          <Search size={15} aria-hidden style={{ position: "absolute", left: 10, top: 10, color: "var(--ink-muted)" }} />
          <Input aria-label={kit.here ? `Search ${nameOf(kit.here)} and the folders in it` : words.search} placeholder={kit.here ? `Search ${nameOf(kit.here)}` : words.search} value={q} onChange={(e) => setQ(e.target.value)} style={{ paddingLeft: 32 }} />
        </div>
        <TagFilter tags={allTags} value={tag} onChange={setTag} show={0} />
        <ViewBar view={view} what={shelf === "reference" ? "the reference" : "Yarn"} />
      </div>

      <SelectionBar sel={sel} total={shown.length}>
        <Button size="sm" onClick={() => kit.askMove(picked, counted(picked.length, section))}><FolderInput size={13} aria-hidden /> Move to folder</Button>
        {shelf === "yarn" && !isLibrary && <Button size="sm" tip="Every project can use them. Patterns that use them keep them." onClick={() => toLibrary(picked)}><Library size={13} aria-hidden /> Move to the Library</Button>}
        {!isLibrary && <Button size="sm" tip={shelf === "yarn" ? "To the Brief: for your model to look at, not to put in a pattern" : "To Yarn, to put in a pattern"} onClick={async () => { const ids = picked.map((y) => y.id); await kit.attempt(() => api.folders.move(projectId, shelf === "yarn" ? "reference" : "yarn", ids, "")); sel.clear(); await reload(); toast(`Moved ${counted(ids.length, section)} to ${shelf === "yarn" ? "the reference, in the Brief" : "Yarn"}`); }}>
          <BookOpen size={13} aria-hidden /> {shelf === "yarn" ? "Move to the Brief" : "Move to Yarn"}
        </Button>}
        <Button size="sm" onClick={() => setTagFor(picked)}>Add tag</Button>
        <Button size="sm" variant="danger" onClick={() => setBulkDelete(true)}><Trash2 size={13} aria-hidden /> Delete</Button>
      </SelectionBar>

      {filtering ? (kit.here && <p className="body-sm" style={{ margin: "0 0 var(--space-3)", color: "var(--ink-muted)" }}>Looking in {nameOf(kit.here)} and the folders in it.</p>) : <FolderList kit={kit} />}

      {!data || !all || !kit.folders ? (
        <SkeletonSection tiles={kit.folders ? 0 : 3} min={180} ratio="1" list={view.mode === "list"} />
      ) : shown.length === 0 ? (
        filtering ? <EmptyState title="Nothing matches" body={kit.here ? `Nothing in ${nameOf(kit.here)} or the folders in it matches. Try a different filter or search.` : "Try a different filter or search."} />
        : all.length === 0 && kit.folders.length === 0 ? (
          <DropZone onFiles={(f) => uploads.add(f, kit.here)}>
            <ImageIcon size={32} aria-hidden />
            <p className="h3" style={{ margin: "var(--space-3) 0 4px", color: "var(--ink)" }}>{words.first}</p>
            <p className="body-sm" style={{ margin: "0 0 var(--space-4)" }}>{words.drop}</p>
            <Button variant="primary" onClick={() => fileInput.current?.click()}>Choose files</Button>
          </DropZone>
        ) : kit.here && !kit.gone && kit.countIn(kit.here) === 0 && !kit.folders.some((f) => f !== kit.here && isInside(f, kit.here)) ? (
          <DropZone onFiles={(f) => uploads.add(f, kit.here)}>
            <ImageIcon size={32} aria-hidden />
            <p className="h3" style={{ margin: "var(--space-3) 0 4px", color: "var(--ink)" }}>Nothing in {nameOf(kit.here)} yet</p>
            <p className="body-sm" style={{ margin: "0 0 var(--space-4)" }}>Drop files here to add them to this folder, or drag files onto it from another one.</p>
            <Button variant="primary" onClick={() => fileInput.current?.click()}>Choose files</Button>
          </DropZone>
        ) : null
      ) : (
        <ul aria-label={kit.here ? `${words.title} in ${nameOf(kit.here)}` : words.title} data-view={view.mode} style={layout(view.mode)}>
          {shown.map((y) => {
            // One string for what is SHOWN and what is announced, so they cannot disagree.
            const facts = factsOf(y);
            // Gathered from the folders inside this one: say which.
            const from = y.folder !== kit.here ? y.folder : "";
            const site = y.meta.site;
            const Device = site?.device === "mobile" ? Smartphone : Monitor;
            const cover = <button aria-label={`${y.name} ${facts}${from ? `, in ${spoken(from)}` : ""}`} onClick={(e) => (picking(e) ? sel.toggle(y.id, e.shiftKey) : setDetail(y.id))} style={{ position: "absolute", inset: 0, zIndex: 1, background: "transparent", border: 0, borderRadius: "var(--radius-md)", cursor: "pointer" }} />;
            const warn = y.meta.warnings?.length ? <span title={y.meta.warnings[0]} style={{ color: "var(--danger)" }}><AlertTriangle size={12} aria-hidden /></span> : null;
            return view.mode === "grid" ? (
            <li key={y.id} data-thing={y.id} className="yarn-card" data-selected={sel.has(y.id)} draggable onDragStart={kit.dragThings(sel.has(y.id) ? picked.map((x) => x.id) : [y.id])}>
              <PickBox sel={sel} id={y.id} name={y.name} className="yarn-check" />
              <ContextMenu items={menuFor(y)}>
              <div className="card card-link" style={{ position: "relative", padding: "var(--space-2)", outline: sel.has(y.id) ? "2px solid var(--ember)" : undefined }}>
                {/* The whole card is one empty button that carries the name, so the
                    announced name and the visible text cannot disagree. */}
                {cover}
                <ModelMark mark={marks.get(y.id)} lead={lead === y.id} />
                <div aria-hidden style={{ aspectRatio: "1 / 1", borderRadius: "var(--radius-sm)", overflow: "hidden", position: "relative" }}>
                  <YarnThumb y={y} top={!!site} />
                  {site && <span className="chip" style={{ position: "absolute", left: 6, bottom: 6, display: "inline-flex", gap: 4, alignItems: "center" }}><Device size={12} aria-hidden />{site.device === "mobile" ? "Phone" : "Desktop"}</span>}
                </div>
                <p className="label" aria-hidden style={{ margin: "var(--space-2) 0 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{y.name}</p>
                <p className="eyebrow" aria-hidden style={{ margin: "2px 0 0", display: "flex", gap: 6, alignItems: "center" }}>{facts}{warn}</p>
                {from && <span aria-hidden style={{ display: "block", marginTop: 2 }}><InFolder path={from} /></span>}
                {more(y)}
              </div>
              </ContextMenu>
            </li>
            ) : (
            <li key={y.id} data-thing={y.id} className="yarn-row" data-selected={sel.has(y.id)} draggable onDragStart={kit.dragThings(sel.has(y.id) ? picked.map((x) => x.id) : [y.id])}>
              <PickBox sel={sel} id={y.id} name={y.name} style={{ position: "relative", zIndex: 2 }} />
              <ContextMenu items={menuFor(y)}>
              <div className="card card-link" style={{ position: "relative", display: "grid", gridTemplateColumns: "48px minmax(0, 1fr) auto auto", gap: "var(--space-3)", alignItems: "center", padding: "6px var(--space-3) 6px 6px", outline: sel.has(y.id) ? "2px solid var(--ember)" : undefined }}>
                {cover}
                <ModelMark mark={marks.get(y.id)} lead={lead === y.id} />
                <div aria-hidden style={{ width: 48, height: 48, borderRadius: "var(--radius-sm)", overflow: "hidden" }}><YarnThumb y={y} top={!!site} /></div>
                <div aria-hidden style={{ minWidth: 0 }}>
                  <p className="label" style={{ margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{y.name}</p>
                  <p className="eyebrow" style={{ margin: "2px 0 0", display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    {facts}{warn}
                    {site && <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><Device size={12} aria-hidden />{site.url.replace(/^https?:\/\//, "")}</span>}
                    {from && <InFolder path={from} />}
                    {y.tags.length > 0 && <span>{y.tags.join(", ")}</span>}
                  </p>
                </div>
                <span aria-hidden className="body-sm" style={{ color: "var(--ink-muted)", whiteSpace: "nowrap" }}>{formatBytes(y.bytes)} · {timeAgo(y.createdAt)}</span>
                <span style={{ position: "relative", zIndex: 2 }}>{more(y, true)}</span>
              </div>
              </ContextMenu>
            </li>
            );
          })}
        </ul>
      )}

      <UploadTray items={uploads.items} onCancel={uploads.cancel} onClear={uploads.clearFinished} />
      <YarnDrawer id={detail} projectId={projectId} onClose={() => setDetail(null)} onChanged={reload} onDelete={removeOne} onMove={(y) => kit.askMove([y], y.name)} onCrop={setCropping}
        onMake={shelf === "yarn" && projectId !== LIBRARY_ID ? (y) => { setDetail(null); setMaking({ from: [y] }); } : undefined}
        onShare={(y) => (isLibrary ? setTaking(y) : toLibrary([y]))}
        onShelf={async (y) => {
          const to: Shelf = y.shelf === "yarn" ? "reference" : "yarn";
          if (await kit.attempt(() => api.folders.move(projectId, to, [y.id], ""))) { setDetail(null); await reload(); toast(`Moved ${y.name} to ${to === "reference" ? "the reference, in the Brief" : "Yarn"}`); }
        }} />
      <TakeDialog y={taking} onOpenChange={(o) => !o && setTaking(null)} onTake={async (to, name) => { const y = taking!; setTaking(null); await share([y], to, `into ${name}`); }} />
      <MakeDialog projectId={projectId} folder={kit.here || undefined} start={making} onClose={() => setMaking(null)} onMade={reload} />
      <CropDialog y={cropping} onOpenChange={(o) => !o && setCropping(null)} onDone={async (made) => { setCropping(null); await reload(); toast(`Cut out ${made.name}, in ${made.shelf === "reference" ? "the reference" : "Yarn"}`); }} />
      <NewCopyDialog open={copyOpen} onOpenChange={setCopyOpen} projectId={projectId} folder={kit.here} shelf={shelf} onDone={reload} />
      <FromUrlDialog open={urlOpen} onOpenChange={setUrlOpen} projectId={projectId} folder={kit.here} shelf={shelf} onDone={reload} />
      <ConfirmDialog open={bulkDelete} onOpenChange={setBulkDelete} title={`Delete ${counted(picked.length, section)}?`} description="You can undo it for a while. Patterns that use them will show a missing-yarn marker." confirmLabel="Delete"
        onConfirm={async () => { for (const y of picked) await api.yarn.remove(y.id); sel.clear(); await reload(); toast("Deleted"); }} />
      <TagDialog open={!!tagFor} onOpenChange={(o) => !o && setTagFor(null)} what={tagFor?.length === 1 ? tagFor[0]!.name : counted(tagFor?.length ?? 0, section)} where={section === "reference" ? "Reference" : "Yarn"}
        items={tagFor ?? []} known={allTags} pics={(tagFor ?? []).map((y) => kit.peekOf(y)).filter((x): x is string => !!x)}
        onSave={async (id, tags) => { await api.yarn.update(id, { tags }); }} onDone={async (a, r) => { await reload(); toast(tagWords(a, r)); }} />
      <AskModelDialog about={asking ? aboutYarn(asking) : null} onOpenChange={(o) => !o && setAsking(null)} />
      <RenameDialog open={!!renaming} onOpenChange={(o) => !o && setRenaming(null)} title={`Rename ${renaming?.name ?? "the file"}`} initial={renaming?.name ?? ""}
        onSave={async (name) => { await api.yarn.update(renaming!.id, { name }); await reload(); }} />
      <FolderDialogs kit={kit} />
    </div>
  );
}

function YarnDrawer({ id, projectId, onClose, onChanged, onDelete, onMove, onCrop, onShelf, onShare, onMake }: { id: string | null; projectId: string; onClose: () => void; onChanged: () => void; onDelete: (y: Yarn) => Promise<void>; onMove: (y: Yarn) => void; onCrop: (y: Yarn) => void; onShelf: (y: Yarn) => void; onShare: (y: Yarn) => void; onMake?: (y: Yarn) => void }) {
  const isLibrary = projectId === LIBRARY_ID;
  const toast = useToast();
  const { data, refresh } = useLive(() => (id ? api.yarn.get(id) : Promise.resolve(null)), [id]);
  const [name, setName] = useState("");
  const [tagText, setTagText] = useState("");
  const [confirm, setConfirm] = useState(false);
  const replace = useRef<HTMLInputElement>(null);
  const y = data?.yarn;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (y) setName(y.name);
  }, [y?.id, y?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useCallback(async (p: { name?: string; tags?: string[] }) => { await api.yarn.update(y!.id, p); await refresh(); onChanged(); }, [y, refresh, onChanged]);

  return (
    <Drawer open={!!id} onOpenChange={(o) => !o && onClose()} title={y?.name ?? "Yarn"}>
      {y && data && (
        <div style={{ display: "grid", gap: "var(--space-5)" }}>
          <p className="eyebrow" style={{ marginTop: 4 }}>{KIND_WORD[y.kind]}{y.shelf === "reference" ? ", in the reference" : isLibrary ? ", in the Library" : ""}</p>
          {y.kind === "pdf" ? <PdfPages y={y} /> : y.meta.site ? <SitePicture y={y} /> : (
          <div style={{ borderRadius: "var(--radius-md)", overflow: "hidden", background: "var(--surface-sunken)", maxHeight: 320, display: "grid", placeItems: "center" }}>
            {y.kind === "video" ? <video src={yarnFileUrl(y)} controls preload="metadata" poster={y.meta.thumb ? yarnThumbUrl(y) : undefined} style={{ width: "100%", maxHeight: 320 }} />
              : y.kind === "audio" ? <div style={{ width: "100%", padding: 16 }}><div style={{ height: 70 }}>{y.meta.peaks && <Waveform peaks={y.meta.peaks} />}</div><audio src={yarnFileUrl(y)} controls style={{ width: "100%", marginTop: 8 }} /></div>
              : <div style={{ width: "100%", height: y.kind === "image" ? 320 : 180 }}><YarnThumb y={y} large /></div>}
          </div>
          )}
          <Field label="Name" htmlFor="yd-name">
            <Input id="yd-name" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name !== y.name && name.trim() && save({ name })} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
          </Field>
          <Field label="Tags" hint="Press Enter to add. Tags make a batch easy to pick from.">
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {y.tags.map((t) => <Chip key={t}>{t}<button className="icon-btn" style={{ width: 18, height: 18 }} aria-label={`Remove tag ${t}`} onClick={() => save({ tags: y.tags.filter((x) => x !== t) })}><X size={11} /></button></Chip>)}
            </div>
            <Input aria-label="Add a tag" value={tagText} placeholder="Add a tag" onChange={(e) => setTagText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && tagText.trim()) { void save({ tags: [...y.tags, tagText] }); setTagText(""); } }} />
          </Field>
          {y.meta.warnings?.map((w) => <p key={w} className="field-error" style={{ margin: 0 }}><AlertTriangle size={14} aria-hidden /> {w}</p>)}
          {y.meta.stock && <StockCredit credit={y.meta.stock} />}
          {y.meta.made && <MadeNote made={y.meta.made} />}
          <dl className="body-sm" style={{ display: "grid", gridTemplateColumns: "100px 1fr", gap: "6px 12px", margin: 0 }}>
            {y.meta.site && <><dt style={{ color: "var(--ink-muted)" }}>Page</dt><dd style={{ margin: 0, wordBreak: "break-all" }}><a className="link" href={y.meta.site.url} target="_blank" rel="noreferrer">{y.meta.site.url}</a>, on a {y.meta.site.device === "mobile" ? "phone" : "desktop"}, {timeAgo(y.meta.site.at)}</dd></>}
            {y.meta.from && <><dt style={{ color: "var(--ink-muted)" }}>Cut from</dt><dd style={{ margin: 0 }}>{y.meta.from.name}{y.meta.from.page ? `, page ${y.meta.from.page}` : ""}</dd></>}
            <dt style={{ color: "var(--ink-muted)" }}>Folder</dt>
            <dd style={{ margin: 0, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              {y.folder ? spoken(y.folder) : y.shelf === "reference" ? "The top of the reference" : "The top of Yarn"}
              <button type="button" className="link" onClick={() => onMove(y)}>Move</button>
            </dd>
            <dt style={{ color: "var(--ink-muted)" }}>Size</dt><dd style={{ margin: 0 }}>{formatBytes(y.bytes)}</dd>
            {y.width && <><dt style={{ color: "var(--ink-muted)" }}>Dimensions</dt><dd style={{ margin: 0 }}>{y.width} x {y.height}</dd></>}
            {y.durationMs && <><dt style={{ color: "var(--ink-muted)" }}>Length</dt><dd style={{ margin: 0 }}>{(y.durationMs / 1000).toFixed(1)}s</dd></>}
            {y.meta.model && <><dt style={{ color: "var(--ink-muted)" }}>Model</dt><dd style={{ margin: 0 }}>{modelWords(y.meta.model)}{y.meta.model.skeleton === "mixamo" ? ", with Mixamo's bones, so it can be posed" : y.meta.model.rigged ? ", with a rig whose bones are not Mixamo's" : ", not rigged"}</dd></>}
            {y.meta.model?.clips.length ? <><dt style={{ color: "var(--ink-muted)" }}>Clips</dt><dd style={{ margin: 0 }}>{y.meta.model.clips.join(", ")}</dd></> : null}
            {y.meta.family && <><dt style={{ color: "var(--ink-muted)" }}>Family</dt><dd style={{ margin: 0 }}>{y.meta.family}</dd></>}
            {y.meta.colors && <><dt style={{ color: "var(--ink-muted)" }}>Colours</dt><dd style={{ margin: 0, display: "flex", gap: 4 }}>{y.meta.colors.map((c) => <span key={c} title={c} style={{ width: 18, height: 18, borderRadius: "50%", background: c, boxShadow: "0 0 0 1px var(--line-strong)" }} />)}</dd></>}
            <dt style={{ color: "var(--ink-muted)" }}>Added</dt><dd style={{ margin: 0 }}>{timeAgo(y.createdAt)}</dd>
            <dt style={{ color: "var(--ink-muted)" }}>Original</dt><dd style={{ margin: 0, wordBreak: "break-all" }}>{y.originalName}</dd>
          </dl>
          <div>
            <p className="eyebrow" style={{ marginBottom: 6 }}>Used in</p>
            {data.usage.length === 0 ? <p className="body-sm" style={{ color: "var(--ink-muted)", margin: 0 }}>Not used in any pattern yet.</p> : (
              <ul style={{ margin: 0, paddingLeft: 18 }}>{data.usage.map((u) => <li key={u.patternId} className="body-sm"><Link href={`/projects/${u.projectId}/patterns/${u.patternId}`} className="link">{u.patternName}</Link></li>)}</ul>
            )}
          </div>
          <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
            {(y.kind === "image" || y.kind === "pdf") && <Button tip="Cut a part of it out as a new picture, to use in a pattern" onClick={() => onCrop(y)}><Crop size={14} aria-hidden /> Cut out a part</Button>}
            {y.kind === "image" && onMake && <Button tip="Make a new photo or a video from it, with your own provider key" onClick={() => onMake(y)}><Wand2 size={14} aria-hidden /> Make a photo from this</Button>}
            {y.shelf === "yarn" && <Button tip={isLibrary ? "Out of the Library, into the one project that uses it" : "Every project can use it. Patterns that use it keep it."} onClick={() => onShare(y)}><Library size={14} aria-hidden /> {isLibrary ? "Move into a project" : "Move to the Library"}</Button>}
            {!isLibrary && <Button tip={y.shelf === "yarn" ? "For your model to look at and read about the business, not to put in a pattern" : "To put it in a pattern"} onClick={() => onShelf(y)}><BookOpen size={14} aria-hidden /> {y.shelf === "yarn" ? "Move to the Brief" : "Move to Yarn"}</Button>}
            <Button onClick={() => replace.current?.click()}><RotateCcw size={14} aria-hidden /> Replace file</Button>
            <input ref={replace} type="file" hidden aria-label="Choose a replacement file" onChange={async (e) => {
              const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
              try { await uploadYarn(projectId, f, () => {}, { replaceId: y.id }).promise; await refresh(); onChanged(); toast("Replaced. Every pattern using it now shows the new file."); } catch (err) { toast.problem((err as Error).message); }
            }} />
            <a className="btn btn-secondary" href={yarnFileUrl(y)} download={y.originalName}><Download size={14} aria-hidden /> Download</a>
            <AskModelButton about={aboutYarn(y)} />
            {!isLibrary && (y.kind === "image" || y.kind === "video") && y.meta.thumb && (
              <Button onClick={async () => { try { await api.projects.update(projectId, { coverYarnId: y.id }); toast("It is now the project's picture, on its card in Projects."); } catch (err) { toast.problem((err as Error).message); } }}>
                <ImageIcon size={14} aria-hidden /> Use as project picture
              </Button>
            )}
            <Button variant="danger" onClick={() => (data.usage.length ? setConfirm(true) : onDelete(y))}><Trash2 size={14} aria-hidden /> Delete</Button>
          </div>
          <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={`Delete ${y.name}?`}
            description={`It is used in ${data.usage.length} ${data.usage.length === 1 ? "pattern" : "patterns"}: ${data.usage.map((u) => u.patternName).join(", ")}. Those stitches will show a missing-yarn marker until you choose another. You can undo this for a while.`}
            confirmLabel="Delete yarn" onConfirm={() => onDelete(y)} />
        </div>
      )}
    </Drawer>
  );
}

/** Out of the Library, into one project: which. */
function TakeDialog({ y, onOpenChange, onTake }: { y: Yarn | null; onOpenChange: (o: boolean) => void; onTake: (to: string, name: string) => void }) {
  const { data: projects } = useLive(() => api.projects.list(), []);
  const [to, setTo] = useState("");
  const pick = to || projects?.[0]?.id || "";
  return (
    <Dialog open={!!y} onOpenChange={onOpenChange} title={`Move ${y?.name ?? "it"} into a project`} description="It leaves the Library, so only that project has it. A file other projects use stays in the Library."
      actions={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" disabled={!pick} onClick={() => onTake(pick, projects!.find((p) => p.id === pick)!.name)}>Move</Button></>}>
      <Field label="Project"><Select aria-label="Project" value={pick} onValueChange={setTo} options={(projects ?? []).map((p) => ({ value: p.id, label: p.name }))} /></Field>
    </Dialog>
  );
}

function NewCopyDialog({ open, onOpenChange, projectId, folder, shelf, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; projectId: string; folder: string; shelf: Shelf; onDone: () => void }) {
  const [name, setName] = useState(""); const [text, setText] = useState(""); const [err, setErr] = useState<string | undefined>();
  const note = shelf === "reference";
  const save = async () => { try { await api.yarn.copy(projectId, { name: name || SHELF[shelf].copyName, text, folder, shelf }); onOpenChange(false); setName(""); setText(""); setErr(undefined); onDone(); } catch (e) { setErr((e as Error).message); } };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={SHELF[shelf].copy} description={note ? "Something to know about the business: opening hours, a story, what is new. Your model reads it when it builds the profile." : "Words you want to use again: a headline, a caption, a tagline, hashtags. Drop it on a text stitch in any pattern, and your model can use it too."}
      actions={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" onClick={save}>{note ? "Save note" : "Save text"}</Button></>}>
      <div style={{ display: "grid", gap: "var(--space-4)" }}>
        <Field label="Name" htmlFor="nc-name"><Input id="nc-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={note ? "Opening hours" : "Launch headlines"} /></Field>
        <Field label="Text" htmlFor="nc-text" error={err} hint={`${text.length} characters`}><Textarea id="nc-text" rows={6} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

function FromUrlDialog({ open, onOpenChange, projectId, folder, shelf, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; projectId: string; folder: string; shelf: Shelf; onDone: () => void }) {
  const [url, setUrl] = useState(""); const [err, setErr] = useState<string | undefined>(); const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { await api.yarn.fromUrl(projectId, url, folder, shelf); onOpenChange(false); setUrl(""); setErr(undefined); onDone(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Add from a link" description="knitted fetches this one file when you press Add. Nothing else is contacted."
      actions={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" busy={busy} disabled={!url} onClick={go}>{busy ? "Fetching..." : "Add"}</Button></>}>
      <Field label="Link" htmlFor="fu-url" error={err}><Input id="fu-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/logo.png" onKeyDown={(e) => e.key === "Enter" && url && go()} /></Field>
    </Dialog>
  );
}

/** A PDF a page at a time, with its words a press away. */
function PdfPages({ y }: { y: Yarn }) {
  const n = y.meta.pages ?? 1;
  const [page, setPage] = useState(1);
  const [reading, setReading] = useState(false);
  const { data: text } = useLive(() => (reading ? api.yarn.text(y.id) : Promise.resolve(null)), [y.id, y.hash, reading]);
  const at = Math.min(page, n);
  return (
    <div style={{ display: "grid", gap: "var(--space-2)" }}>
      <div style={{ borderRadius: "var(--radius-md)", overflow: "auto", background: "var(--surface-sunken)", height: 380, display: "grid", placeItems: "center" }}>
        {reading
          ? <p className="body-sm" style={{ margin: 0, padding: "var(--space-3)", whiteSpace: "pre-wrap", alignSelf: "start", justifySelf: "stretch" }}>{text ? text.pages[at - 1]?.trim() || "This page has no words in it: it is a picture, like a scan." : "Reading..."}</p>
          : <img src={pdfPageUrl(y, at, 800)} alt={`Page ${at} of ${y.name}`} style={{ maxWidth: "100%", maxHeight: 380, objectFit: "contain", background: "#fff" }} />}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <IconButton label="Page before" disabled={at <= 1} onClick={() => setPage(at - 1)}><ChevronLeft size={16} /></IconButton>
          <span className="body-sm" aria-live="polite">Page {at} of {n}</span>
          <IconButton label="Next page" disabled={at >= n} onClick={() => setPage(at + 1)}><ChevronRight size={16} /></IconButton>
        </div>
        <Button size="sm" variant="ghost" tip={reading ? "See the page as it looks" : "Read the words on this page, as your model does"} onClick={() => setReading(!reading)}>{reading ? "Show the page" : "Read its words"}</Button>
      </div>
    </div>
  );
}

/** A picture of a whole web page: tall, so it scrolls, from the top. */
function SitePicture({ y }: { y: Yarn }) {
  return (
    <div style={{ borderRadius: "var(--radius-md)", overflow: "auto", background: "var(--surface-sunken)", maxHeight: 460 }}>
      <img src={yarnFileUrl(y)} alt={`${y.name}, the whole page`} style={{ display: "block", width: y.meta.site?.device === "mobile" ? "60%" : "100%", margin: "0 auto" }} />
    </div>
  );
}

/**
 * Cut a part of a picture, or of a PDF's page, out as a new picture: drag over it to frame the
 * part, or type where it is. In Yarn unless the person puts it in the reference.
 */
function CropDialog({ y, onOpenChange, onDone }: { y: Yarn | null; onOpenChange: (o: boolean) => void; onDone: (made: Yarn) => void }) {
  const [page, setPage] = useState(1);
  const [box, setBox] = useState<CropBox>({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
  const [name, setName] = useState("");
  const [to, setTo] = useState<Shelf>("yarn");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | undefined>();
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    // A new file to cut from starts again: the whole page framed, and the first page.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPage(1); setBox({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 }); setName(""); setTo("yarn"); setErr(undefined);
  }, [y?.id]);
  if (!y) return null;
  const n = y.kind === "pdf" ? y.meta.pages ?? 1 : 1;
  const src = y.kind === "pdf" ? pdfPageUrl(y, page, 1600) : yarnFileUrl(y);
  const at = (e: React.PointerEvent) => { const r = area.current!.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }; };
  const pct = (v: number) => Math.round(v * 1000) / 10;
  const field = (k: keyof CropBox, label: string) => (
    <Field label={label} htmlFor={`crop-${k}`}>
      <Input id={`crop-${k}`} type="number" min={0} max={100} step={0.5} value={pct(box[k])} onChange={(e) => { const v = Math.min(100, Math.max(0, Number(e.target.value) || 0)) / 100; setBox((b) => ({ ...b, [k]: v })); }} />
    </Field>
  );
  const save = async () => {
    setBusy(true); setErr(undefined);
    try { const r = await api.yarn.crop(y.id, { box, ...(y.kind === "pdf" ? { page } : {}), ...(name.trim() ? { name: name.trim() } : {}), shelf: to }); onDone(r.yarn); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!y} onOpenChange={onOpenChange} wide title={`Cut out a part of ${y.name}`} description="Drag over the part to keep. The original stays as it is."
      actions={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" busy={busy} onClick={save}><Crop size={14} aria-hidden /> {busy ? "Cutting..." : "Cut it out"}</Button></>}>
      <div style={{ display: "grid", gap: "var(--space-4)" }}>
        {n > 1 && (
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <IconButton label="Page before" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={16} /></IconButton>
            <span className="body-sm" aria-live="polite">Page {page} of {n}</span>
            <IconButton label="Next page" disabled={page >= n} onClick={() => setPage(page + 1)}><ChevronRight size={16} /></IconButton>
          </div>
        )}
        <div style={{ display: "grid", placeItems: "center", background: "var(--surface-sunken)", borderRadius: "var(--radius-md)", padding: "var(--space-2)", maxHeight: "52vh", overflow: "auto" }}>
          <div ref={area} className="crop-area" style={{ position: "relative", touchAction: "none", cursor: "crosshair", userSelect: "none" }}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); const p = at(e); drag.current = p; setBox({ x: p.x, y: p.y, w: 0, h: 0 }); }}
            onPointerMove={(e) => { if (!drag.current) return; const p = at(e), o = drag.current; setBox({ x: Math.min(o.x, p.x), y: Math.min(o.y, p.y), w: Math.abs(p.x - o.x), h: Math.abs(p.y - o.y) }); }}
            onPointerUp={() => { drag.current = null; }}>
            <img src={src} alt="" draggable={false} style={{ display: "block", maxWidth: "100%", maxHeight: "48vh", background: "#fff" }} />
            <div aria-hidden className="crop-box" style={{ position: "absolute", left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} />
          </div>
        </div>
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: "var(--space-3)", gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
          <legend className="label" style={{ marginBottom: 6 }}>The part to keep, in percent from the top left</legend>
          {field("x", "From the left")}{field("y", "From the top")}{field("w", "Width")}{field("h", "Height")}
        </fieldset>
        <div style={{ display: "grid", gap: "var(--space-3)", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "end" }}>
          <Field label="Name" htmlFor="crop-name" error={err}><Input id="crop-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={y.kind === "pdf" ? `${y.name}, page ${page}` : `${y.name}, cropped`} /></Field>
          <SegmentedControl<Shelf> label="Put it in" value={to} onChange={setTo} options={[{ value: "yarn", label: "Yarn" }, { value: "reference", label: "Reference" }]} />
        </div>
      </div>
    </Dialog>
  );
}

void Tip;

// Where a stock file came from, its licence, and the line to give with it where it is used.
function StockCredit({ credit: c }: { credit: NonNullable<Yarn["meta"]["stock"]> }) {
  const toast = useToast();
  const src = STOCK_SOURCES[c.provider as keyof typeof STOCK_SOURCES]?.name ?? c.provider;
  const must = needsCredit(c.license);
  return (
    <section aria-label="Credit" style={{ display: "grid", gap: 6, padding: "var(--space-3)", borderRadius: "var(--radius-md)", background: "var(--surface-sunken)" }}>
      <p className="eyebrow" style={{ margin: 0 }}>{must ? "Credit the maker where you use it" : "Free to use, no credit needed"}</p>
      <p className="body-sm" style={{ margin: 0 }}>{c.credit}</p>
      <div style={{ display: "flex", gap: "var(--space-3)", flexWrap: "wrap", alignItems: "center" }}>
        <Button size="sm" variant="ghost" onClick={async () => { try { await navigator.clipboard.writeText(c.credit); toast("Credit copied."); } catch { toast("This window would not copy. Select the text and copy it."); } }}><Copy size={13} aria-hidden /> Copy the credit</Button>
        <a className="link body-sm" href={c.page} target="_blank" rel="noreferrer" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>{c.provider === "openverse" ? "Its page" : `Its page on ${src}`} <ExternalLink size={12} aria-hidden /></a>
        {c.licenseUrl && <a className="link body-sm" href={c.licenseUrl} target="_blank" rel="noreferrer" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>{c.license} <ExternalLink size={12} aria-hidden /></a>}
      </div>
    </section>
  );
}

const modelName = (id: string) => Object.values(GEN_SOURCES).flatMap((s) => s.models).find((m) => m.id === id)?.name ?? id;

// A file made here: who drew or made it, from what, and what was asked for.
function MadeNote({ made: m }: { made: NonNullable<Yarn["meta"]["made"]> }) {
  return (
    <section aria-label="How it was made" style={{ display: "grid", gap: 6, padding: "var(--space-3)", borderRadius: "var(--radius-md)", background: "var(--surface-sunken)" }}>
      <p className="eyebrow" style={{ margin: 0 }}>{m.by === "model" ? "Drawn by your model" : m.by === "knitted" ? `${m.tool ? `${m.tool[0].toUpperCase()}${m.tool.slice(1)}` : "Made"} on this computer` : `Made by ${m.provider ?? "a provider"}${m.model ? `, ${modelName(m.model)}` : ""}`}, {timeAgo(m.at)}</p>
      {m.prompt && <p className="body-sm" style={{ margin: 0 }}>&ldquo;{m.prompt}&rdquo;</p>}
      {m.check && <p className="body-sm" style={{ margin: 0, color: "var(--ink-muted)" }}>{m.check.onModel === true ? "On-model" : m.check.onModel === false ? "Off-model" : "Not checked"}{m.check.character ? ` for ${m.check.character}` : ""}: {m.check.summary}</p>}
      {m.from?.length ? <p className="body-sm" style={{ margin: 0, color: "var(--ink-muted)" }}>From {m.from.map((f) => f.name).join(", ")}</p> : null}
      {m.costUsd ? <p className="body-sm" style={{ margin: 0, color: "var(--ink-muted)" }}>It cost ${m.costUsd.toFixed(2)}.</p> : null}
      {m.by === "provider" && <p className="body-sm" style={{ margin: 0, color: "var(--ink-muted)" }}>It carries an invisible mark saying it was made with AI. Some platforms ask for AI-made posts to be labelled.</p>}
    </section>
  );
}
