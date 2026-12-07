"use client";

// Review: knits made for the person to look at first, one card at a time. Left (a drag, a
// trackpad swipe, ← or Trash) moves it to the Trash; right approves it; up approves it the other
// way; down or Space skips it, still waiting. What approving does is the switch at the top: keep it
// in Knits, marked approved, or post it at the post plan's next free time. Z undoes, any number of
// moves back, and undoing a post cancels it. Review these opens the same cards over knits already
// made: left trashes, right keeps, up opens the Post dialog.

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { PLATFORMS, captionLength, fullCaption } from "@knitted/core";
import { api, knitFileUrl, knitPosterUrl, type KnitRecord, type ReviewKnit, type ReviewTo, type ReviewWas } from "@knitted/core/client";
import { Button, EmptyState, Input, Kbd, SegmentedControl, Skeleton, Textarea, icons, useToast } from "@knitted/ui";
import { formatBytes, timeAgo, useLive } from "@/lib/hooks";
import { FolderDialogs, useFolders } from "./Folders";
import { KnitView, formatName } from "./KnitView";
import { PlatformMark, PostDialog } from "./PostDialog";
import { PostPlanDialog, accountsText, whenText } from "./PostPlanDialog";

const { ArrowLeft, ArrowRight, ArrowUp, ArrowDown, Undo2, CalendarClock, X, Volume2, VolumeX } = icons;

/** A card: a knit waiting in Review, or one of the knits Review these was opened over. */
type Card = KnitRecord & Partial<Pick<ReviewKnit, "projectName" | "madeBy">>;
type Dir = "left" | "right" | "up" | "down";
/** A move made, to undo: the card as it was, and what the server said undoes it. */
interface Done { card: Card; said: string; was: ReviewWas[] }

const REDUCE = "(prefers-reduced-motion: reduce)";
const onReduce = (f: () => void) => { const m = window.matchMedia(REDUCE); m.addEventListener("change", f); return () => m.removeEventListener("change", f); };
const typing = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role=textbox]");

/**
 * `projectId`: that project's Review; neither: every project's, grouped by project. `these`: the
 * cards of Review these, over knits already made, with `onClose` to go back to Knits.
 */
export function ReviewView({ projectId, these, onClose }: { projectId?: string; these?: KnitRecord[]; onClose?: () => void }) {
  const toast = useToast();
  const cleaning = !!these;
  const { data } = useLive(() => (these ? Promise.resolve(null) : api.review.list(projectId)), [projectId, cleaning]);
  // Every project's: one project at a time, in the order of their names, unless one is picked.
  const [only, setOnly] = useState<string | null>(null);
  const source: Card[] = useMemo(() => {
    if (these) return these;
    const all = data?.knits ?? [];
    if (projectId) return all;
    return [...all].filter((k) => !only || k.projectId === only).sort((a, b) => a.projectName.localeCompare(b.projectName));
  }, [these, data, projectId, only]);

  // The deck: what is not moved yet, the ones put back by Undo first and the ones skipped last.
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const [front, setFront] = useState<Card[]>([]);
  const [skips, setSkips] = useState<string[]>([]);
  const deck = useMemo(() => {
    const byId = new Map(source.map((k) => [k.id, k] as const));
    for (const c of front) if (!byId.has(c.id)) byId.set(c.id, c);
    const order = [...byId.values()].filter((k) => !gone.has(k.id));
    const at = new Map(order.map((k, i) => [k.id, i] as const));
    const rank = (id: string) => { const f = front.findIndex((c) => c.id === id); if (f >= 0) return f - 1e6; const s = skips.indexOf(id); return s >= 0 ? s + 1e6 : at.get(id)!; };
    return order.sort((a, b) => rank(a.id) - rank(b.id));
  }, [source, front, skips, gone]);
  const card = deck[0];
  const pid = card?.projectId ?? projectId ?? only ?? null;

  // The post plan of the project of the card in front: where its approved posts go, and when.
  const { data: planView, refresh: refreshPlan } = useLive(() => (pid ? api.postPlan.get(pid) : Promise.resolve(null)), [pid]);
  const { data: accounts } = useLive(() => api.social.accounts(), []);
  const plan = planView?.plan;
  const approve = plan?.approve ?? "keep";
  const next = planView?.slots.find((s) => s.free)?.at ?? null;
  const going = plan ? accountsText(plan.accounts, accounts) : "";
  const [planOpen, setPlanOpen] = useState<null | { approve?: "post" | "keep" }>(null);
  const [posting, setPosting] = useState<Card | null>(null);
  const [opened, setOpened] = useState<Card | null>(null);
  const [editing, setEditing] = useState(false);
  // Post text changed here, shown on the card before the list catches up.
  const [words, setWords] = useState<Record<string, { caption: string; hashtags: string[] }>>({});
  // The moves made, to undo the last first: kept in a ref for the queue below, and shown from state.
  const stack = useRef<Done[]>([]);
  const [undo, setUndo] = useState<Done[]>([]);
  const setStack = (next: Done[]) => { stack.current = next; setUndo(next); };
  // Each move is saved in turn, after the one before: the card goes at once, so a key pressed quickly
  // is never lost, and Undo waits for what is still being saved.
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const queue = (fn: () => Promise<void>) => { const p = chain.current.then(fn, fn); chain.current = p.catch(() => {}); return p; };
  const [said, setSaid] = useState("");
  const [leaving, setLeaving] = useState<{ card: Card; dir: Dir; n: number } | null>(null);
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null);
  const [sound, setSound] = useState(false);
  const still = useSyncExternalStore(onReduce, () => window.matchMedia(REDUCE).matches, () => false);
  const stage = useRef<HTMLDivElement>(null);
  const over = useRef<HTMLDivElement>(null);
  // Review these opens over Knits: the keys and the focus are its own.
  useEffect(() => { if (cleaning) over.current?.focus(); }, [cleaning]);

  // Right does what the switch says; up does the other. Review these keeps on the right, and up opens the Post dialog.
  const rightTo: ReviewTo = cleaning ? "keep" : approve;
  const upTo: ReviewTo | "dialog" = cleaning ? "dialog" : approve === "keep" ? "post" : "keep";
  const postWords = next ? `posts ${whenText(next)}` : "posts at the next free time";
  const toWords = (to: ReviewTo | "dialog") => (to === "trash" ? "Moved to Trash" : to === "keep" ? "Approved, kept in Knits" : to === "post" ? "Approved to post" : to === "dialog" ? "Post" : "Back to waiting");

  const left = deck.length;
  const announce = (s: string) => setSaid(s);

  const fly = (c: Card, dir: Dir) => setLeaving((l) => ({ card: c, dir, n: (l?.n ?? 0) + 1 }));
  const go = useCallback(async (dir: Dir) => {
    const k = deck[0];
    if (!k) return;
    setEditing(false);
    if (dir === "down") {
      if (deck.length > 1) fly(k, "down");
      setSkips((s) => [...s.filter((x) => x !== k.id), k.id]);
      announce(`Skipped ${k.label}, still waiting. ${deck.length} in the stack.`);
      return;
    }
    const to = dir === "left" ? "trash" : dir === "right" ? rightTo : upTo;
    if (to === "dialog") { setPosting(k); return; }
    const text = words[k.id]?.caption ?? k.post.caption ?? "";
    if (to === "post" && !plan?.accounts.length) { setPlanOpen({}); toast("Pick where approved posts go first."); return; }
    if (to === "post" && !text.trim()) { toast.problem(`${k.label} has no post text yet. Press E to write it, or approve it to keep.`); return; }
    setGone((g) => new Set(g).add(k.id));
    setFront((f) => f.filter((c) => c.id !== k.id));
    fly(k, dir);
    const rest = deck.length - 1;
    const putBack = () => setGone((g) => { const n = new Set(g); n.delete(k.id); return n; });
    await queue(async () => {
      try {
        const r = await api.review.move([k.id], to);
        if (r.refused.length || !r.was.length) { putBack(); toast.problem(r.refused[0]?.why ?? "That did not move. Try again."); return; }
        for (const n of r.notes) toast(n);
        const at = r.posts[0]?.scheduledAt;
        const line = to === "post" && at ? `Approved to post ${whenText(at)}` : toWords(to);
        setStack([...stack.current, { card: k, said: `${line}, "${k.label}"`, was: r.was }]);
        if (to === "post" || to === "keep") void refreshPlan();
        announce(`${line}. ${rest === 0 ? "Nothing left." : `${rest} left.`} Undo with Z.`);
      } catch (e) { putBack(); toast.problem((e as Error).message); }
    });
  }, [deck, rightTo, upTo, words, plan, toast, refreshPlan]);

  const back = useCallback(() => queue(async () => {
    const d = stack.current.at(-1);
    if (!d) return;
    try {
      const r = await api.review.undo(d.was);
      for (const n of r.notes) toast(n);
      setStack(stack.current.slice(0, -1));
      setGone((g) => { const n = new Set(g); n.delete(d.card.id); return n; });
      setSkips((s) => s.filter((x) => x !== d.card.id));
      setFront((f) => [d.card, ...f.filter((c) => c.id !== d.card.id)]);
      void refreshPlan();
      announce(`Undone: ${d.said}. It is back in front.`);
    } catch (e) { toast.problem((e as Error).message); }
  }), [toast, refreshPlan]);

  // The keys: ← → ↑ ↓ and Space move, Z undoes, E edits the words, Enter opens the knit.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keys.current = (e) => {
      if (e.defaultPrevented || e.altKey) return;
      if (typing(e.target)) return;
      // Another window open over this one (a dialog, a menu) has the keys.
      const mine = over.current;
      if ([...document.querySelectorAll("[role=dialog], [role=alertdialog], [role=menu], [role=listbox]")].some((d) => d !== mine && !d.contains(mine))) return;
      const onButton = !!(e.target as HTMLElement | null)?.closest?.("button, a, [role=radio]");
      if (e.key === "Escape" && onClose) { e.preventDefault(); onClose(); return; }
      if (e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); void back(); return; }
      if (e.metaKey || e.ctrlKey) return;
      const dir: Dir | null = e.key === "ArrowLeft" ? "left" : e.key === "ArrowRight" ? "right" : e.key === "ArrowUp" ? "up" : e.key === "ArrowDown" || (e.key === " " && !onButton) ? "down" : null;
      if (dir) { e.preventDefault(); void go(dir); return; }
      if (!card) return;
      if (e.key === "e" || e.key === "E") { e.preventDefault(); setEditing(true); return; }
      if (e.key === "Enter" && !onButton) { e.preventDefault(); setOpened(card); }
    };
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  // A trackpad's two-finger swipe: the sideways scrolls of a moment, added up. The card follows, and
  // past a threshold it goes. The momentum after a swipe is let go of, not taken as another.
  const goRef = useRef(go);
  useEffect(() => { goRef.current = go; });
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    let sum = 0, last = 0, fired = 0;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || typing(e.target)) return;
      e.preventDefault();
      const now = performance.now();
      if (now - fired < 650) return;
      if (now - last > 220) sum = 0;
      last = now; sum += e.deltaX;
      clearTimeout(idle);
      if (Math.abs(sum) > 150) { fired = now; const d: Dir = sum > 0 ? "left" : "right"; sum = 0; setDrag(null); void goRef.current(d); return; }
      setDrag({ dx: -sum, dy: 0 });
      idle = setTimeout(() => { sum = 0; setDrag(null); }, 240);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => { el.removeEventListener("wheel", onWheel); clearTimeout(idle); };
  }, []);

  // A drag with a mouse or a finger: past 30% of the card's width or height, or a flick, it goes.
  const grab = useRef<{ x: number; y: number; t: number; w: number; h: number } | null>(null);
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || editing || (e.target as HTMLElement).closest("button, a, input, textarea, video[controls]")) return;
    const r = e.currentTarget.getBoundingClientRect();
    grab.current = { x: e.clientX, y: e.clientY, t: performance.now(), w: r.width, h: r.height };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => { const g = grab.current; if (g) setDrag({ dx: e.clientX - g.x, dy: e.clientY - g.y }); };
  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = grab.current;
    grab.current = null;
    if (!g) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y, dt = Math.max(1, performance.now() - g.t);
    setDrag(null);
    const flick = (d: number) => Math.abs(d) > 50 && Math.abs(d) / dt > 0.6;
    if (Math.abs(dx) >= Math.abs(dy)) { if (dx < -0.3 * g.w || (dx < 0 && flick(dx))) void go("left"); else if (dx > 0.3 * g.w || (dx > 0 && flick(dx))) void go("right"); }
    else if (dy < -0.3 * g.h || (dy < 0 && flick(dy))) void go("up");
    else if (dy > 0.3 * g.h || (dy > 0 && flick(dy))) void go("down");
  };
  const heading: Dir | null = !drag ? null : Math.abs(drag.dx) >= Math.abs(drag.dy) ? (drag.dx < -40 ? "left" : drag.dx > 40 ? "right" : null) : drag.dy < -40 ? "up" : null;

  const shownCaption = (k: Card) => words[k.id]?.caption ?? k.post.caption ?? "";
  const shownTags = (k: Card) => words[k.id]?.hashtags ?? k.post.hashtags ?? [];
  const saveWords = async (k: Card, caption: string, hashtags: string[]) => {
    setWords((w) => ({ ...w, [k.id]: { caption, hashtags } }));
    setEditing(false);
    try { const r = await api.knit.setPost(k.id, { caption, hashtags }); setWords((w) => ({ ...w, [k.id]: { caption: r.post.caption ?? "", hashtags: r.post.hashtags ?? [] } })); }
    catch (e) { toast.problem((e as Error).message); }
  };

  const loading = !these && !data;
  const counts = data?.counts ?? {};
  const projects = useMemo(() => [...new Map((data?.knits ?? []).map((k) => [k.projectId, k.projectName] as const)).entries()].sort((a, b) => a[1].localeCompare(b[1])), [data]);
  const upLabel = upTo === "dialog" ? "Post" : upTo === "post" ? "Approve and post" : "Approve and keep";
  const rightLabel = cleaning ? "Keep" : "Approve";
  const lastDone = undo.at(-1);

  return (
    <div className="review" ref={over} role={cleaning ? "dialog" : undefined} aria-modal={cleaning || undefined} aria-label={cleaning ? "Review these" : undefined} tabIndex={cleaning ? -1 : undefined}>
      <div className="review-head">
        {!projectId && !cleaning ? <h1 className="h1" style={{ margin: 0 }}>Review</h1> : <h2 className="h2" style={{ margin: 0 }}>{cleaning ? "Review these" : "Review"}</h2>}
        <span className="body-sm muted">{loading ? "" : cleaning ? `${left} of ${these!.length} to go` : `${left} waiting`}</span>
        <span className="grow" />
        {!cleaning && pid && plan && (
          <span className="review-switch">
            <span className="body-sm muted" id="review-approve">When I approve</span>
            <SegmentedControl<"keep" | "post"> label="When I approve" value={approve} onChange={async (v) => {
              if (v === "post" && !plan.accounts.length) { setPlanOpen({ approve: "post" }); return; }
              try { await api.postPlan.save(pid, { approve: v }); await refreshPlan(); toast(v === "post" ? "Approving posts it now. Up keeps one instead." : "Approving keeps it in Knits now. Up posts one instead."); } catch (e) { toast.problem((e as Error).message); }
            }} options={[{ value: "keep", label: "Keep it" }, { value: "post", label: "Post it" }]} />
          </span>
        )}
        {onClose && <Button variant="ghost" onClick={onClose}><X size={14} aria-hidden /> Done</Button>}
      </div>

      {!projectId && !cleaning && projects.length > 1 && (
        <div className="review-projects" role="group" aria-label="Which project">
          <button type="button" className="chip-btn" aria-pressed={!only} onClick={() => setOnly(null)}>Every project <span className="tab-new">{data?.total ?? 0}</span></button>
          {projects.map(([id, name]) => <button key={id} type="button" className="chip-btn" aria-pressed={only === id} onClick={() => setOnly(id)}>{name} <span className="tab-new">{counts[id] ?? 0}</span></button>)}
        </div>
      )}

      {!cleaning && pid && plan && card && (
        <div className="review-plan">
          <CalendarClock size={15} aria-hidden />
          <p className="body-sm" style={{ margin: 0 }}>
            {approve === "keep"
              ? (plan.accounts.length ? <>Approved knits stay in Knits, marked approved. <b>Up</b> posts one instead: to <b>{going}</b> at the next free time{next ? <>, <b>{whenText(next)}</b></> : ""}.</> : <>Approved knits stay in Knits, marked approved. To post one with <b>Up</b>, pick where posts go.</>)
              : <>Approved knits post to <b>{going}</b> at the next free times{next ? <>, the first <b>{whenText(next)}</b></> : ""}. <b>Up</b> keeps one in Knits instead.</>}
          </p>
          <button type="button" className="link" onClick={() => setPlanOpen({})}>When posts go out</button>
        </div>
      )}

      {loading ? <Skeleton height={460} /> : !card ? (
        cleaning
          ? <EmptyState title="All done" body={`You went through ${these!.length === 1 ? "the knit" : `all ${these!.length}`}. Undo still works until you close this.`} action={<span style={{ display: "flex", gap: 8 }}>{lastDone && <Button onClick={() => void back()}><Undo2 size={14} aria-hidden /> Undo</Button>}{onClose && <Button variant="primary" onClick={onClose}>Back to Knits</Button>}</span>} />
          : <EmptyState title={undo.length ? "Nothing left to review" : "Nothing waiting for review"} body={undo.length ? `You went through ${undo.length === 1 ? "one" : undo.length}. Z still undoes the last move.` : "Knits an automation makes for you to look at first wait here. In Knits, Review these goes through any folder the same way."}
            action={lastDone ? <Button onClick={() => void back()}><Undo2 size={14} aria-hidden /> Undo: {lastDone.said}</Button> : undefined} />
      ) : (
        <>
          <div className="review-stage" ref={stage}>
            <div className="review-edge" data-to="left" data-lit={heading === "left" || undefined} aria-hidden><b>Trash</b><ArrowLeft size={14} /></div>
            <div className="review-edge" data-to="right" data-lit={heading === "right" || undefined} aria-hidden><b>{rightLabel}</b><span>{rightTo === "post" ? <><ArrowRight size={12} /> {postWords}</> : <><ArrowRight size={12} /> kept in Knits</>}</span></div>
            <div className="review-edge" data-to="up" data-tone={upTo === "keep" ? "keep" : "post"} data-lit={heading === "up" || undefined} aria-hidden><b>{upTo === "dialog" ? "Post" : upTo === "post" ? "Post it" : "Keep it"}</b><span><ArrowUp size={12} /> {upTo === "post" ? postWords : upTo === "keep" ? "kept in Knits" : "opens the Post dialog"}</span></div>
            {deck[1] && <div className="review-under" aria-hidden />}
            <div key={card.id} className="review-card" data-knit={card.id} data-dragging={drag ? "" : undefined}
              style={drag ? { transform: still ? undefined : `translate(${drag.dx}px, ${drag.dy}px) rotate(${drag.dx / 28}deg)`, opacity: still ? Math.max(0.4, 1 - Math.hypot(drag.dx, drag.dy) / 600) : undefined } : undefined}
              onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { grab.current = null; setDrag(null); }}
              aria-label={`${card.label}${card.projectName && !projectId ? `, in ${card.projectName}` : ""}`} role="group">
              <CardPicture k={card} sound={sound} setSound={setSound} />
              <CardWords k={card} cleaning={cleaning} editing={editing} setEditing={setEditing} caption={shownCaption(card)} tags={shownTags(card)} onSave={(c, t) => void saveWords(card, c, t)}
                plan={plan ?? null} accounts={accounts ?? []} next={next} rightTo={rightTo} upTo={upTo} showProject={!projectId && !cleaning} />
            </div>
            {leaving && <div key={`${leaving.card.id}-${leaving.n}`} className="review-card review-leaving" data-dir={leaving.dir} aria-hidden onAnimationEnd={() => setLeaving((l) => (l?.n === leaving.n ? null : l))}>
              <CardPicture k={leaving.card} still />
              <div className="review-words"><p className="review-title">{leaving.card.label}</p></div>
            </div>}
            {/* The next three are loaded already, so a swipe never waits for a picture. */}
            <div hidden>{deck.slice(1, 4).map((k) => <img key={k.id} src={k.kind === "image" ? knitFileUrl(k) : knitPosterUrl(k)} alt="" />)}</div>
          </div>

          <div className="review-actions">
            <Button className="review-btn" data-to="left" onClick={() => void go("left")}><Kbd><ArrowLeft size={12} aria-label="Left" /></Kbd> Trash</Button>
            <Button className="review-btn" onClick={() => void go("down")}><Kbd><ArrowDown size={12} aria-label="Down" /></Kbd> Skip</Button>
            <Button className="review-btn" onClick={() => void go("up")}><Kbd><ArrowUp size={12} aria-label="Up" /></Kbd> {upLabel}</Button>
            <Button className="review-btn" variant="primary" onClick={() => void go("right")}><Kbd><ArrowRight size={12} aria-label="Right" /></Kbd> {rightLabel}</Button>
            <span className="grow" />
            {lastDone && <button type="button" className="review-undo" onClick={() => void back()}><Kbd>Z</Kbd> Undo: {lastDone.said}</button>}
          </div>
        </>
      )}
      <p className="sr-only" role="status" aria-live="polite">{said}</p>

      {planOpen && pid && <PostPlanDialog projectId={pid} projectName={card?.projectName || undefined} open onOpenChange={(o) => !o && setPlanOpen(null)} approve={planOpen.approve} onSaved={() => void refreshPlan()} />}
      {posting && <PostDialog key={posting.id} projectId={posting.projectId} knits={[posting]} open onOpenChange={(o) => !o && setPosting(null)}
        onPosted={() => { const k = posting; setGone((g) => new Set(g).add(k.id)); fly(k, "up"); announce(`Posted ${k.label}. See it in Posts. ${deck.length - 1} left.`); }} />}
      {opened && <OpenKnit knit={opened} here={deck} onOpen={setOpened} onClose={() => setOpened(null)} onPost={(k) => { setOpened(null); setPosting(k); }} />}
    </div>
  );
}

/** A card opened with Enter: the knit's own window, and Move to folder from it, in its project's Knits. */
function OpenKnit({ knit, here, onOpen, onClose, onPost }: { knit: Card; here: Card[]; onOpen: (k: Card) => void; onClose: () => void; onPost: (k: Card) => void }) {
  const kit = useFolders(knit.projectId, "knits", here, { inAddress: false });
  const [moving, setMoving] = useState(false);
  // The folder dialog closed: the move is done, or not wanted.
  const gone = moving && !kit.asked;
  useEffect(() => { if (gone) onClose(); }, [gone, onClose]);
  return <>
    {!moving && <KnitView knit={knit} here={here} onOpen={onOpen} onClose={onClose} onChanged={() => {}}
      onMove={(k) => { setMoving(true); kit.askMove([k], k.label); }} onPost={onPost} onFavorite={(k) => void api.knit.favorite(k.id, !k.favorite)} />}
    <FolderDialogs kit={kit} />
  </>;
}

/** The knit, big: a picture as itself, a video playing muted with a sound button. */
function CardPicture({ k, sound, setSound, still }: { k: Card; sound?: boolean; setSound?: (on: boolean) => void; still?: boolean }) {
  const formats = (k.formats ?? []).map((f) => `${formatName({ ...f, scale: f.scale })}`).join(" · ") || formatName(k);
  return (
    <div className="review-pic">
      <div className="review-pic-frame" style={{ aspectRatio: `${k.width} / ${k.height}` }}>
        {k.kind === "image" ? <img src={knitFileUrl(k)} alt={k.label} draggable={false} />
          : still ? <img src={knitPosterUrl(k)} alt="" draggable={false} />
          : <video src={knitFileUrl(k)} poster={knitPosterUrl(k)} autoPlay loop playsInline muted={!sound} aria-label={k.label} />}
      </div>
      <span className="review-pic-tag mono">{formats} · {k.width}×{k.height}</span>
      {k.kind === "video" && setSound && <button type="button" className="icon-btn review-sound" aria-pressed={!!sound} aria-label={sound ? "Sound off" : "Sound on"} onClick={() => setSound(!sound)}>{sound ? <Volume2 size={15} /> : <VolumeX size={15} />}</button>}
    </div>
  );
}

function CardWords({ k, cleaning, editing, setEditing, caption, tags, onSave, plan, accounts, next, rightTo, upTo, showProject }: {
  k: Card; cleaning: boolean; editing: boolean; setEditing: (on: boolean) => void; caption: string; tags: string[]; onSave: (caption: string, tags: string[]) => void;
  plan: { accounts: string[] } | null; accounts: { id: string; platform: keyof typeof PLATFORMS; handle?: string | null; name?: string | null }[]; next: string | null;
  rightTo: ReviewTo; upTo: ReviewTo | "dialog"; showProject: boolean;
}) {
  const [draft, setDraft] = useState(caption);
  const [tagText, setTagText] = useState(tags.join(" "));
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (editing) { box.current?.focus(); box.current?.setSelectionRange(box.current.value.length, box.current.value.length); } }, [editing]);
  const full = fullCaption(caption, tags);
  const theirs = (plan?.accounts ?? []).map((id) => accounts.find((a) => a.id === id)).filter((a): a is (typeof accounts)[number] => !!a);
  const platforms = [...new Set(theirs.map((a) => a.platform))];
  const start = () => { setDraft(caption); setTagText(tags.join(" ")); setEditing(true); };
  const done = () => onSave(draft, tagText.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean));
  const posting = (
    <span className="review-going">
      {theirs.map((a) => <span key={a.id} className="review-acc"><PlatformMark p={a.platform} small />{a.handle ? `@${a.handle}` : a.name ?? PLATFORMS[a.platform].name}</span>)}
      {next ? <span>{whenText(next)}</span> : null}
    </span>
  );
  const made = k.madeBy?.automation
    ? <>{k.madeBy.automation.name}, an automation{k.madeBy.run ? ` · its run ${timeAgo(k.madeBy.run.startedAt)}` : ""}</>
    : <>Knitted from {k.patternName || "a pattern"} {timeAgo(k.createdAt)}</>;
  return (
    <div className="review-words">
      <p className="review-title">{k.label}</p>
      {showProject && k.projectName && <p className="body-sm muted" style={{ margin: 0 }}>In <Link className="link" href={`/projects/${k.projectId}/review`}>{k.projectName}</Link></p>}
      <div className="review-post">
        <div className="review-post-head"><span className="label">The post</span>{!editing && <button type="button" className="link body-sm" onClick={start}><Kbd>E</Kbd> to edit</button>}</div>
        {editing ? (
          <div style={{ display: "grid", gap: 8 }} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEditing(false); } if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); done(); } }}>
            <Textarea ref={box} aria-label="The post text" rows={5} value={draft} onChange={(e) => setDraft(e.target.value)} />
            <Input aria-label="Hashtags" placeholder="#hashtags" value={tagText} onChange={(e) => setTagText(e.target.value)} />
            <span style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button><Button size="sm" variant="primary" onClick={done}>Save the words</Button></span>
          </div>
        ) : caption.trim() ? <p className="review-text" onDoubleClick={start}>{full}</p>
          : <p className="review-text muted" onDoubleClick={start}>No post text yet. It can be kept, but it is not posted until it has words.</p>}
        {!editing && platforms.length > 0 && caption.trim() && <p className="review-fit mono">{platforms.map((p) => `${captionLength(p, full).toLocaleString()} / ${PLATFORMS[p].caption.toLocaleString()} ${PLATFORMS[p].name}`).join(" · ")}</p>}
      </div>
      <dl className="review-facts">
        {!cleaning && <><dt>Approved</dt><dd>
          {rightTo === "keep" ? <span className="review-chip" data-tone="keep">Kept in Knits</span> : theirs.length ? posting : null}
          {upTo === "post" && theirs.length > 0 && <> <span className="muted">or <ArrowUp size={11} aria-label="up" /></span> {posting}</>}
          {upTo === "keep" && <> <span className="muted">or <ArrowUp size={11} aria-label="up" /></span> <span className="review-chip" data-tone="keep">Kept in Knits</span></>}
        </dd></>}
        <dt>Made by</dt><dd>{made}</dd>
        {k.reviewNote && <><dt>Held back</dt><dd className="review-note">{k.reviewNote}</dd></>}
        <dt>Formats</dt><dd>{(k.formats?.length ? k.formats : [k]).map((f) => `${formatName(f)} ${f.width}×${f.height}`).join(" · ")} · {formatBytes(k.bytes)}</dd>
      </dl>
      <p className="body-sm muted" style={{ margin: 0 }}><Kbd>Enter</Kbd> opens the knit</p>
    </div>
  );
}
