// The post plan: where a project's approved posts go, and when. Review's switch says what
// approving does (post it, or keep it), and approved knits take the plan's next free times in
// order, as scheduled posts the person can move or cancel in Posts.
//
// Times are of the day where knitted runs: the studio is on the person's own computer.

import type { Platform } from "./social-pure.ts";

export interface PostPlan {
  /** The accounts, by id, each approved knit goes to. */
  accounts: string[];
  /** "times": at the times of day below; "spaced": one every `everyDays` days, at `from`. */
  when: "times" | "spaced";
  /** Times of day, "09:00", earliest first. */
  times: string[];
  /** At most this many posts a day to each account. */
  perDay: number;
  /** Only Monday to Friday. */
  weekdays: boolean;
  everyDays: number;
  /** The time of day a spaced post goes. */
  from: string;
  /** What the Post dialog asks per platform, like who can see it on TikTok. */
  options: Partial<Record<Platform, Record<string, unknown>>>;
  /** What approving in Review does: post at the next free time, or keep it where it is. */
  approve: "post" | "keep";
}

export const DEFAULT_POST_PLAN: PostPlan = { accounts: [], when: "times", times: ["09:00", "17:00"], perDay: 1, weekdays: false, everyDays: 2, from: "09:00", options: {}, approve: "keep" };

const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const pad = (n: number) => String(n).padStart(2, "0");
function cleanTime(t: unknown, what: string): string {
  const m = HHMM.exec(String(t ?? "").trim());
  if (!m) throw new Error(`${what} "${String(t)}" is not a time of day. Give it as 09:00 or 17:30.`);
  return `${pad(Number(m[1]))}:${m[2]}`;
}

/** A post plan as asked for, checked, with what is not given as it was. */
export function cleanPostPlan(change: Partial<PostPlan>, was: PostPlan = DEFAULT_POST_PLAN): PostPlan {
  const p: PostPlan = { ...was, ...Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined)) } as PostPlan;
  if (!Array.isArray(p.accounts)) throw new Error("accounts is a list of account ids.");
  p.accounts = [...new Set(p.accounts.map(String))];
  if (p.when !== "times" && p.when !== "spaced") throw new Error('when is "times" or "spaced".');
  p.times = [...new Set((p.times ?? []).map((t) => cleanTime(t, "The time")))].sort();
  if (!p.times.length || p.times.length > 8) throw new Error("Give between one and eight times of day.");
  p.perDay = Math.round(Number(p.perDay));
  if (!(p.perDay >= 1 && p.perDay <= 10)) throw new Error("At most 1 to 10 posts a day to each account.");
  p.everyDays = Math.round(Number(p.everyDays));
  if (!(p.everyDays >= 1 && p.everyDays <= 30)) throw new Error("Space posts 1 to 30 days apart.");
  p.from = cleanTime(p.from, "The time");
  p.weekdays = p.weekdays === true;
  if (p.approve !== "post" && p.approve !== "keep") throw new Error('approve is "post" or "keep".');
  p.options = p.options && typeof p.options === "object" ? p.options : {};
  return p;
}

/** A post already on an account's calendar: it takes its time, and counts toward the day. */
export interface TakenTime { accountId: string; at: string; label?: string }
/** One of the plan's times ahead: free, or taken by what is there already. */
export interface PlanSlot { at: string; free: boolean; takenBy?: string }

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const at = (day: Date, hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); const d = new Date(day); d.setHours(h!, m!, 0, 0); return d; };

/**
 * The plan's times ahead, from `now`, each free or taken, until `free` of them are free (or 60
 * days are looked through). A time is free when none of the plan's accounts has a post then, and
 * each has fewer than perDay that day. Spaced, a day is free when none of them has a post
 * within everyDays of it. Each free time counts as taken for the ones after it, since the knits
 * approved one after another take them in turn. A time less than five minutes ahead is passed over.
 */
export function planSlots(plan: PostPlan, taken: TakenTime[], now: Date, free = 3): PlanSlot[] {
  if (!plan.accounts.length) return [];
  const mine: (TakenTime & { d: Date; ahead?: true })[] = taken.filter((t) => plan.accounts.includes(t.accountId)).map((t) => ({ ...t, d: new Date(t.at) }));
  const out: PlanSlot[] = [];
  const soonest = now.getTime() + 5 * 60_000;
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  for (let i = 0; i < 60 && out.filter((s) => s.free).length < free; i++) {
    const day = new Date(start); day.setDate(start.getDate() + i);
    if (plan.weekdays && (day.getDay() === 0 || day.getDay() === 6)) continue;
    const times = plan.when === "times" ? plan.times : [plan.from];
    for (const hhmm of times) {
      const when = at(day, hhmm);
      if (when.getTime() < soonest) continue;
      let by: (typeof mine)[number] | undefined;
      if (plan.when === "times") {
        by = mine.find((t) => Math.abs(t.d.getTime() - when.getTime()) < 60_000);
        if (!by) {
          for (const a of plan.accounts) {
            const that = mine.filter((t) => t.accountId === a && dayKey(t.d) === dayKey(when));
            if (that.length >= plan.perDay) { by = that[0]; break; }
          }
        }
      } else {
        const near = (plan.everyDays - 0.5) * 86_400_000;
        by = mine.find((t) => Math.abs(t.d.getTime() - when.getTime()) < near);
      }
      // A time only the free times before it rule out is not one to show: the knits before take those.
      if (by && "ahead" in by) continue;
      out.push(by ? { at: when.toISOString(), free: false, takenBy: by.label ?? "another post" } : { at: when.toISOString(), free: true });
      // Each free time is what the next approved knit takes, so the one after it counts it.
      if (!by) for (const a of plan.accounts) mine.push({ accountId: a, at: when.toISOString(), d: when, ahead: true });
      if (out.filter((s) => s.free).length >= free) break;
    }
  }
  return out;
}

/** The next `n` free times of the plan, in order: what the next approved knits take. */
export function nextFreeTimes(plan: PostPlan, taken: TakenTime[], now: Date, n = 1): string[] {
  return planSlots(plan, taken, now, n).filter((s) => s.free).map((s) => s.at);
}
