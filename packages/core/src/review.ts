// Review: knits made for the person to look at first wait here, one card at a time, until they
// approve or trash them. Approved, a knit is kept where it is, or posted at the next free time of
// its project's post plan (review-pure.ts). Every move can be undone: the studio keeps the stack,
// and sends back what a move answered with to undo it.
//
// Only the person reviews. A model can list what is waiting, never approve or trash it.

import { ValidationError, type Store } from "./store.ts";
import { getKnit, listKnits, restoreKnits, trashKnitFiles, type KnitRecord } from "./knits.ts";
import { cancelPost, createPost, getAccount, getPost, validatePost, type SocialPost } from "./social.ts";
import { DEFAULT_POST_PLAN, cleanPostPlan, nextFreeTimes, planSlots, type PlanSlot, type PostPlan, type TakenTime } from "./review-pure.ts";
import { PLATFORMS, fullCaption } from "./social-pure.ts";

type Row = Record<string, unknown>;

// ── the post plan ───────────────────────────────────────────────────────────────────────

export function getPostPlan(store: Store, projectId: string): PostPlan {
  store.getProject(projectId);
  const r = store.db.prepare("select plan from post_plans where project_id = ?").get(projectId) as Row | undefined;
  if (!r) return { ...DEFAULT_POST_PLAN };
  try { return cleanPostPlan(JSON.parse(r.plan as string)); } catch { return { ...DEFAULT_POST_PLAN }; }
}
/** Change a project's post plan: what is not given stays. Each account must be connected, and TikTok needs who can see it. */
export function setPostPlan(store: Store, projectId: string, change: Partial<PostPlan>): PostPlan {
  let plan: PostPlan;
  try { plan = cleanPostPlan(change, getPostPlan(store, projectId)); } catch (e) { throw new ValidationError((e as Error).message); }
  for (const id of plan.accounts) {
    const a = getAccount(store, id);
    if (a.platform === "tiktok" && !plan.options.tiktok?.privacy) throw new ValidationError("Pick who can see posts on TikTok.");
  }
  if (plan.approve === "post" && !plan.accounts.length) throw new ValidationError("Pick where approved posts go first: the plan has no accounts.");
  const t = new Date().toISOString();
  store.write(() => store.db.prepare("insert into post_plans (project_id, plan, updated_at) values (?, ?, ?) on conflict(project_id) do update set plan = excluded.plan, updated_at = excluded.updated_at")
    .run(projectId, JSON.stringify(plan), t));
  return plan;
}

/** Posts on the plan's accounts from the start of today: each takes its time, and counts toward its day. Of any project, since an account is shared. */
function takenTimes(store: Store, accounts: string[], now: Date): TakenTime[] {
  if (!accounts.length) return [];
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const rows = store.db.prepare(`select account_id, scheduled_at, knit_ids, caption from social_posts where status in ('scheduled', 'posting', 'posted') and scheduled_at >= ? and account_id in (${accounts.map(() => "?").join(",")})`)
    .all(today.toISOString(), ...accounts) as Row[];
  return rows.map((r) => {
    let label = String(r.caption ?? "").split("\n")[0]!.slice(0, 40);
    try { label = getKnit(store, (JSON.parse(r.knit_ids as string) as string[])[0]!).label; } catch { /* a post of a knit that is gone says its words */ }
    return { accountId: r.account_id as string, at: r.scheduled_at as string, label };
  });
}
/** The plan's next times, free or taken, as the post plan's dialog shows them. */
export function postPlanSlots(store: Store, projectId: string, o: { now?: Date; free?: number; plan?: PostPlan } = {}): PlanSlot[] {
  const plan = o.plan ?? getPostPlan(store, projectId);
  const now = o.now ?? new Date();
  return planSlots(plan, takenTimes(store, plan.accounts, now), now, o.free ?? 3);
}

// ── review ──────────────────────────────────────────────────────────────────────────────

/** Every file of the knit `id` is one of, not in the Trash: a review is of the whole knit. */
function filesOfKnit(store: Store, k: KnitRecord): string[] {
  if (!k.unit) return [k.id];
  return (store.db.prepare("select id from knits where project_id = ? and unit = ? and trashed_at is null").all(k.projectId, k.unit) as Row[]).map((r) => r.id as string);
}
function setReview(store: Store, ids: string[], review: KnitRecord["review"], approvedTo: KnitRecord["approvedTo"], at: string | null, note: string | null = null) {
  const set = store.db.prepare("update knits set review = ?, approved_to = ?, reviewed_at = ?, review_note = ? where id = ?");
  for (const id of ids) set.run(review, approvedTo, at, note, id);
}

/**
 * Send knits to Review, to wait for the person: an automation's run does, and Review these does for
 * knits already made. `note`: why an automation kept it back instead of posting it.
 */
export function markForReview(store: Store, ids: string[], o: { automationId?: string; runId?: string; note?: string } = {}): number {
  const all = [...new Set(ids.flatMap((id) => filesOfKnit(store, getKnit(store, id))))];
  store.write(() => {
    setReview(store, all, "waiting", null, null, o.note?.trim() || null);
    if (o.automationId || o.runId) { const set = store.db.prepare("update knits set automation_id = coalesce(?, automation_id), run_id = coalesce(?, run_id) where id = ?"); for (const id of all) set.run(o.automationId ?? null, o.runId ?? null, id); }
  });
  return ids.length;
}

/** What waits in Review: one project's, or every project's, the first made first. */
export function listReview(store: Store, projectId?: string, o: { limit?: number } = {}): KnitRecord[] {
  if (projectId) return listKnits(store, projectId, { review: "waiting", limit: o.limit ?? 500 }).reverse();
  const rows = store.db.prepare("select k.* from knits k join projects p on p.id = k.project_id where k.review = 'waiting' and k.head = 1 and k.trashed_at is null and p.deleted_at is null order by k.created_at, k.rowid limit ?").all(o.limit ?? 500) as Row[];
  return rows.map((r) => getKnit(store, r.id as string));
}
/** How many knits wait in Review, per project. */
export function reviewCounts(store: Store): Record<string, number> {
  const rows = store.db.prepare("select project_id, count(*) as n from knits where review = 'waiting' and head = 1 and trashed_at is null group by project_id").all() as Row[];
  return Object.fromEntries(rows.map((r) => [r.project_id as string, Number(r.n)]));
}

/** A move in Review: to the Trash, approved to keep, approved to post, or back to waiting. */
export type ReviewTo = "trash" | "keep" | "post" | "waiting";
/** What a move changed, to undo it with: the knit's review as it was, the files it trashed and the posts it made. */
export interface ReviewWas {
  id: string; files: string[];
  review: KnitRecord["review"]; approvedTo: KnitRecord["approvedTo"]; reviewedAt: string | null;
  /** Why an automation kept it in Review, put back with it. */
  note?: string | null;
  trashed: string[]; posts: string[];
}
export interface ReviewResult {
  /** One per knit moved, to undo with. */
  was: ReviewWas[];
  posts: SocialPost[];
  /** Knits not moved, and why: a knit with no words is not posted. */
  refused: { id: string; why: string }[];
  /** What the person should know: an account a knit can't go to was left out. */
  notes: string[];
}

/**
 * Move knits in Review. "post" schedules each to the post plan's accounts at its next free time,
 * the knits in the order given; an account that can't take a knit (YouTube takes videos) is left
 * out for it, with a note. A knit with no post text is never posted: it stays waiting.
 */
export function reviewKnits(store: Store, ids: string[], to: ReviewTo, o: { now?: Date } = {}): ReviewResult {
  if (!["trash", "keep", "post", "waiting"].includes(to)) throw new ValidationError('A move is "trash", "keep", "post" or "waiting".');
  const out: ReviewResult = { was: [], posts: [], refused: [], notes: [] };
  const now = o.now ?? new Date();
  for (const id of ids) {
    const k = getKnit(store, id);
    if (k.trashedAt) { out.refused.push({ id, why: `${k.label} is in the Trash.` }); continue; }
    const files = filesOfKnit(store, k);
    const was: ReviewWas = { id, files, review: k.review, approvedTo: k.approvedTo, reviewedAt: k.reviewedAt, note: k.reviewNote, trashed: [], posts: [] };
    const t = now.toISOString();
    if (to === "trash") {
      was.trashed = trashKnitFiles(store, id, "all").ids;
    } else if (to === "keep") {
      store.write(() => setReview(store, files, "approved", "keep", t));
    } else if (to === "waiting") {
      store.write(() => setReview(store, files, "waiting", null, null));
    } else {
      const plan = getPostPlan(store, k.projectId);
      if (!plan.accounts.length) { out.refused.push({ id, why: "Pick where approved posts go first: the post plan has no accounts." }); continue; }
      if (!k.post.caption?.trim()) { out.refused.push({ id, why: `${k.label} has no post text yet, so it waits in Review until it has words.` }); continue; }
      const caption = fullCaption(k.post.caption, k.post.hashtags ?? []);
      const title = (k.post.caption.split(/(?<=[.!?])\s/)[0] ?? "").slice(0, 100) || k.label.slice(0, 100);
      const going: string[] = [];
      for (const accountId of plan.accounts) {
        try {
          const a = getAccount(store, accountId);
          validatePost(store, { projectId: k.projectId, accountId, knitIds: [k.id], caption, title, options: plan.options[a.platform] }, true);
          going.push(accountId);
        } catch (e) {
          let name = accountId;
          try { name = PLATFORMS[getAccount(store, accountId).platform].name; } catch { /* an account since disconnected */ }
          out.notes.push(`${k.label}: not to ${name}. ${(e as Error).message}`);
        }
      }
      if (!going.length) { out.refused.push({ id, why: `None of the plan's accounts can take ${k.label}.` }); continue; }
      const [at] = nextFreeTimes(plan, takenTimes(store, plan.accounts, now), now, 1);
      if (!at) { out.refused.push({ id, why: "The post plan has no free time in the next 60 days." }); continue; }
      for (const accountId of going) {
        const a = getAccount(store, accountId);
        const p = createPost(store, { projectId: k.projectId, accountId, knitIds: [k.id], caption, title: a.platform === "youtube" ? title : undefined, options: plan.options[a.platform], at, by: "human" });
        was.posts.push(p.id); out.posts.push(p);
      }
      store.write(() => setReview(store, files, "approved", "post", t));
    }
    out.was.push(was);
  }
  return out;
}

/** Undo moves, the last first: the knit's review as it was, its files back from the Trash, and the posts it made cancelled. A post already out stays, with a note. */
export function undoReview(store: Store, was: ReviewWas[]): { undone: number; notes: string[] } {
  const notes: string[] = [];
  let undone = 0;
  for (const w of [...was].reverse()) {
    for (const pid of w.posts) {
      try {
        const p = getPost(store, pid);
        if (p.status === "posted" || p.status === "posting") notes.push(`A post of it has gone out already: delete it on ${PLATFORMS[p.platform].name}.`);
        else if (p.status !== "cancelled") cancelPost(store, pid);
      } catch { /* deleted in Posts since */ }
    }
    if (w.trashed.length) restoreKnits(store, w.trashed);
    const live = w.files.filter((id) => store.db.prepare("select 1 from knits where id = ?").get(id));
    store.write(() => setReview(store, live, w.review, w.approvedTo, w.reviewedAt, w.note ?? null));
    undone++;
  }
  return { undone, notes };
}
