// Automations: a project's recurring job, which keeps the Brief up to date, makes posts, or both,
// on a schedule (phase 8). This half is pure, for the studio and the store alike: what one is,
// checked; when it runs next, by the clock of the place it was set in, daylight saving and all;
// the words that say what it does; and the rules for what a run makes.

export type AutomationEvery = "day" | "weekdays" | "week" | "2weeks" | "month";
export interface AutomationSchedule {
  every: AutomationEvery;
  /** Days of the week, 0 Sunday to 6 Saturday: for "week" and "2weeks". */
  days: number[];
  /** The day of the month, for "month": 1 to 31, the last day in a shorter month. */
  date: number;
  /** "09:00", where `tz` is. */
  time: string;
  /** Where the time is: an IANA time zone, such as Europe/London. */
  tz: string;
  /** For "2weeks": a day in a week it runs, YYYY-MM-DD; the weeks between are skipped. */
  from: string;
}
export interface AutomationDoes { brief: boolean; posts: boolean }
/** Which model: Claude (Auto or one model), the model on this computer, or that first and Claude if it fails. */
export interface AutomationModel { use: "claude" | "local" | "local-then-claude"; model: string }
export interface AutomationPlan {
  /** Posts each run. */
  count: number;
  kinds: ("image" | "video")[];
  /** Size names, as the Knit dialog has them: Story, Post, Square, Landscape. Empty: what each pattern is. */
  sizes: string[];
  patterns: { from: "any" | "chosen" | "folder"; ids: string[]; folder: string };
  about: { from: "brief" | "topics" | "new"; topics: string[] };
  extras: { text: boolean; music: boolean };
  /** May it use free stock photos, or make pictures (with the person's key for that)? */
  stock: boolean;
  generate: boolean;
}
export interface AutomationOutput {
  /** Review: they wait there. Folder: filed, approved, nothing posted. Post: scheduled on the post plan, unless held back. */
  to: "review" | "folder" | "post";
  /** The folder, under Automations, for "folder": the run's date is added under it. */
  folder: string;
  /** A Brief brought up to date: saved, with Undo, or waiting in Review for the person to approve. */
  brief: "apply" | "ask";
}
export interface AutomationLimits {
  /** Most files a run makes. */
  knits: number;
  /** Most dollars a run, and a month, on Claude: 0 for no limit of its own (Settings' limits still hold). */
  spendRun: number;
  spendMonth: number;
  /** Most minutes a run, for a model on this computer especially. */
  minutes: number;
  /** Turned off after this many failed runs in a row. */
  pauseAfter: number;
}
export interface Automation {
  id: string; projectId: string; name: string; enabled: boolean;
  does: AutomationDoes; schedule: AutomationSchedule; model: AutomationModel; plan: AutomationPlan; output: AutomationOutput; limits: AutomationLimits;
  /** Who made it: one a model drafted is saved off, for the person to check and turn on. */
  by: "human" | "model";
  nextRunAt: string | null; lastRunAt: string | null; failures: number;
  createdAt: string; updatedAt: string;
}
export type AutomationRunState = "running" | "done" | "failed" | "cancelled" | "skipped" | "interrupted";
/** A Brief brought up to date by a run: the profile before and after, and what became of it. */
export interface RunBrief { before: string; after: string; state: "applied" | "waiting" | "discarded" | "unchanged"; at: string }
export interface AutomationRun {
  id: string; automationId: string; projectId: string;
  /** The run's conversation, to read step by step and reply to. */
  chatId: string | null; jobId: string | null;
  startedAt: string; endedAt: string | null; state: AutomationRunState;
  /** Missed while knitted was closed, and run when it opened. */
  late: boolean;
  /** "3 posts made, 2 waiting in Review, 1 scheduled". */
  summary: string | null;
  knitIds: string[]; cost: number; notes: string[];
  brief: RunBrief | null;
}

export const AUTOMATION_SIZES = ["Story", "Post", "Square", "Landscape"] as const;
export const DEFAULT_AUTOMATION = {
  does: { brief: false, posts: true },
  schedule: { every: "week", days: [1], date: 1, time: "09:00", tz: "UTC", from: "" },
  model: { use: "claude", model: "auto" },
  plan: { count: 3, kinds: ["image"], sizes: [], patterns: { from: "any", ids: [], folder: "" }, about: { from: "brief", topics: [] }, extras: { text: true, music: false }, stock: false, generate: false },
  output: { to: "review", folder: "", brief: "ask" },
  limits: { knits: 12, spendRun: 1, spendMonth: 10, minutes: 30, pauseAfter: 2 },
} satisfies Pick<Automation, "does" | "schedule" | "model" | "plan" | "output" | "limits">;

const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const pad = (n: number) => String(n).padStart(2, "0");
const int = (v: unknown, lo: number, hi: number, what: string) => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${what} is a whole number from ${lo} to ${hi}.`);
  return n;
};
const money = (v: unknown, what: string) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 10_000) throw new Error(`${what} is dollars, from 0 (no limit of its own) to 10,000.`);
  return Math.round(n * 100) / 100;
};
/** Whether this computer's clock knows the time zone. */
export function knownZone(tz: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

type Change = Partial<{ name: string; does: Partial<AutomationDoes>; schedule: Partial<AutomationSchedule>; model: Partial<AutomationModel>; plan: Partial<Omit<AutomationPlan, "patterns" | "about" | "extras">> & { patterns?: Partial<AutomationPlan["patterns"]>; about?: Partial<AutomationPlan["about"]>; extras?: Partial<AutomationPlan["extras"]> }; output: Partial<AutomationOutput>; limits: Partial<AutomationLimits> }>;
export type AutomationChange = Change;
type Parts = Pick<Automation, "name" | "does" | "schedule" | "model" | "plan" | "output" | "limits">;

/** An automation as asked for, checked: what is not given stays as it was. Throws in words on what is wrong. */
export function cleanAutomation(change: Change, was: Parts = { name: "", ...structuredClone(DEFAULT_AUTOMATION) } as Parts): Parts {
  const name = String(change.name ?? was.name).trim().slice(0, 80);
  if (!name) throw new Error("Give the automation a name, such as Weekly posts.");
  const does = { ...was.does, ...change.does };
  does.brief = does.brief === true; does.posts = does.posts === true;
  if (!does.brief && !does.posts) throw new Error("Choose what it does: keep the Brief up to date, make posts, or both.");

  const s = { ...was.schedule, ...change.schedule } as AutomationSchedule;
  if (!["day", "weekdays", "week", "2weeks", "month"].includes(s.every)) throw new Error('How often is "day", "weekdays", "week", "2weeks" or "month".');
  const m = HHMM.exec(String(s.time ?? "").trim());
  if (!m) throw new Error(`"${String(s.time)}" is not a time of day. Give it as 09:00 or 17:30.`);
  s.time = `${pad(Number(m[1]))}:${m[2]}`;
  s.days = [...new Set((Array.isArray(s.days) ? s.days : []).map((d) => int(d, 0, 6, "A day of the week")))].sort();
  if ((s.every === "week" || s.every === "2weeks") && !s.days.length) throw new Error("Choose at least one day of the week.");
  s.date = int(s.date ?? 1, 1, 31, "The day of the month");
  s.tz = String(s.tz || "UTC");
  if (!knownZone(s.tz)) throw new Error(`"${s.tz}" is not a time zone this computer knows. Give one such as Europe/London or America/New_York.`);
  s.from = String(s.from ?? "");
  if (s.every === "2weeks" && !/^\d{4}-\d{2}-\d{2}$/.test(s.from)) throw new Error("Every two weeks needs a day in a week it runs, as from: YYYY-MM-DD.");

  const model = { ...was.model, ...change.model } as AutomationModel;
  if (!["claude", "local", "local-then-claude"].includes(model.use)) throw new Error('The model is "claude", "local" or "local-then-claude".');
  model.model = String(model.model || "auto");

  const p = was.plan, c = change.plan ?? {};
  const plan: AutomationPlan = {
    ...p, ...c,
    patterns: { ...p.patterns, ...c.patterns }, about: { ...p.about, ...c.about }, extras: { ...p.extras, ...c.extras },
  } as AutomationPlan;
  plan.count = int(plan.count, 1, 20, "Posts each run");
  plan.kinds = [...new Set((plan.kinds ?? []).filter((k) => k === "image" || k === "video"))];
  if (!plan.kinds.length) throw new Error("Choose stills, videos or both.");
  plan.sizes = [...new Set((plan.sizes ?? []).map(String))];
  const odd = plan.sizes.filter((x) => !(AUTOMATION_SIZES as readonly string[]).includes(x));
  if (odd.length) throw new Error(`${odd.join(", ")}: the sizes are ${AUTOMATION_SIZES.join(", ")}.`);
  if (!["any", "chosen", "folder"].includes(plan.patterns.from)) throw new Error('Patterns come from "any", "chosen" or "folder".');
  plan.patterns.ids = [...new Set((plan.patterns.ids ?? []).map(String))];
  plan.patterns.folder = String(plan.patterns.folder ?? "").trim();
  if (plan.patterns.from === "chosen" && !plan.patterns.ids.length) throw new Error("Choose the patterns it may use.");
  if (plan.patterns.from === "folder" && !plan.patterns.folder) throw new Error("Choose the folder of patterns it may use.");
  if (!["brief", "topics", "new"].includes(plan.about.from)) throw new Error('What the posts are about is "brief", "topics" or "new".');
  plan.about.topics = (plan.about.topics ?? []).map((t) => String(t).trim().slice(0, 200)).filter(Boolean).slice(0, 100);
  if (plan.about.from === "topics" && !plan.about.topics.length) throw new Error("Give at least one topic.");
  plan.extras = { text: plan.extras.text !== false, music: plan.extras.music === true };
  plan.stock = plan.stock === true; plan.generate = plan.generate === true;

  const output = { ...was.output, ...change.output } as AutomationOutput;
  if (!["review", "folder", "post"].includes(output.to)) throw new Error('Where they go is "review", "folder" or "post".');
  output.folder = String(output.folder ?? "").trim().replace(/^\/+|\/+$/g, "").slice(0, 120);
  if (output.brief !== "apply" && output.brief !== "ask") throw new Error('The Brief is "apply" (saved, with Undo) or "ask" (waits in Review).');
  if (output.to === "post" && does.posts && !plan.extras.text) throw new Error("Posts that go out on their own need their text: turn on post text.");

  const l = { ...was.limits, ...change.limits } as AutomationLimits;
  const limits: AutomationLimits = {
    knits: int(l.knits, 1, 100, "Most files a run"), spendRun: money(l.spendRun, "Most a run"), spendMonth: money(l.spendMonth, "Most a month"),
    minutes: int(l.minutes, 1, 240, "Most minutes a run"), pauseAfter: int(l.pauseAfter, 1, 10, "Failed runs before it is turned off"),
  };
  return { name, does, schedule: s, model, plan, output, limits };
}

// ── when it runs ──────────────────────────────────────────────────────────────

/** The date and time at instant `t` on the clock of `tz`. */
function wall(t: number, tz: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(t)).filter((p) => p.type !== "literal").map((p) => [p.type, Number(p.value)]));
  return { y: parts.year!, m: parts.month!, d: parts.day!, h: parts.hour! % 24, mi: parts.minute!, s: parts.second! };
}
/** How far `tz`'s clock is ahead of UTC at instant `t`, in milliseconds. */
function offset(t: number, tz: string): number {
  const w = wall(t, tz);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) - Math.floor(t / 1000) * 1000;
}
/**
 * The instant `tz`'s clock reads y-m-d h:mi. A time the clocks skip (the hour they go forward)
 * is the same time an hour on; a time they show twice (going back) is the first.
 */
export function zoned(y: number, m: number, d: number, h: number, mi: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  // The clock's offsets half a day either side: the same, or the two a change goes between.
  const before = guess - offset(guess - 43_200_000, tz), after = guess - offset(guess + 43_200_000, tz);
  const shows = [before, after].filter((t) => { const w = wall(t, tz); return w.d === d && w.h === h && w.mi === mi; });
  // Shown twice (going back): the first. Never shown (going forward): by the offset before, an hour on.
  return shows.length ? Math.min(...shows) : before;
}
const dayNo = (y: number, m: number, d: number) => Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Whether the schedule runs on the date y-m-d (on its own clock). */
export function runsOn(s: AutomationSchedule, y: number, m: number, d: number): boolean {
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  switch (s.every) {
    case "day": return true;
    case "weekdays": return dow >= 1 && dow <= 5;
    case "week": return s.days.includes(dow);
    case "2weeks": {
      if (!s.days.includes(dow)) return false;
      const [fy, fm, fd] = s.from.split("-").map(Number) as [number, number, number];
      // Weeks counted Monday to Sunday, from the week of `from`.
      const monday = (n: number) => n - ((new Date(n * 86_400_000).getUTCDay() + 6) % 7);
      return ((monday(dayNo(y, m, d)) - monday(dayNo(fy, fm, fd))) / 7) % 2 === 0;
    }
    case "month": return d === Math.min(s.date, daysIn(y, m));
  }
}

/** The first time after `after` the schedule runs, as an ISO instant. Null if none in the next 400 days. */
export function nextRun(s: AutomationSchedule, after: Date): string | null {
  const [h, mi] = s.time.split(":").map(Number) as [number, number];
  const t0 = after.getTime();
  const w = wall(t0, s.tz);
  for (let i = 0; i < 400; i++) {
    const day = new Date(Date.UTC(w.y, w.m - 1, w.d + i));
    const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1, d = day.getUTCDate();
    if (!runsOn(s, y, m, d)) continue;
    const at = zoned(y, m, d, h, mi, s.tz);
    if (at > t0) return new Date(at).toISOString();
  }
  return null;
}

// ── in words ──────────────────────────────────────────────────────────────────

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
/** "Every Monday and Thursday at 09:00". */
export function describeSchedule(s: AutomationSchedule): string {
  const days = list(s.days.map((d) => DAY_NAMES[d]!));
  switch (s.every) {
    case "day": return `Every day at ${s.time}`;
    case "weekdays": return `Every weekday at ${s.time}`;
    case "week": return `Every ${days} at ${s.time}`;
    case "2weeks": return `Every other ${days} at ${s.time}`;
    case "month": return `On the ${s.date >= 29 ? `${ordinal(s.date)} (or the last day)` : ordinal(s.date)} of each month at ${s.time}`;
  }
}

/**
 * What it does, in a sentence: "Every Monday at 09:00, makes 3 posts from your Brief with Qwen3.5 4B
 * on this computer, and puts them in Review." `modelName`: the model on this computer's name, or Claude's.
 */
export function describeAutomation(a: Pick<Automation, "does" | "schedule" | "model" | "plan" | "output">, o: { modelName?: string; localName?: string } = {}): string {
  const when = describeSchedule(a.schedule);
  const local = o.localName ? `${o.localName} on this computer` : "the model on this computer";
  const claude = o.modelName ?? (a.model.model === "auto" ? "Claude" : a.model.model);
  const by = a.model.use === "claude" ? claude : a.model.use === "local" ? local : `${local}, and ${claude} if that fails`;
  const brief = a.output.brief === "apply" ? "reads your website again and brings the Brief up to date, telling you what changed" : "reads your website again and puts any change to the Brief in Review for you to approve";
  const n = a.plan.count, what = `${n} post${n === 1 ? "" : "s"}`;
  const about = a.plan.about.from === "topics" ? "about your topics, in turn" : a.plan.about.from === "new" ? "about what is new in the Brief" : "from your Brief";
  const where = a.output.to === "review" ? "puts them in Review" : a.output.to === "folder" ? `files them in Automations${a.output.folder ? `/${a.output.folder}` : ""}, by date` : "posts them on your post plan, keeping back in Review any that need you";
  if (a.does.brief && a.does.posts) return `${when}, ${brief}, then makes ${what} ${about} with ${by}, and ${where}.`;
  if (a.does.brief) return `${when}, ${brief}, with ${by}.`;
  return `${when}, makes ${what} ${about} with ${by}, and ${where}.`;
}

// ── what a run makes ─────────────────────────────────────────────────────────

/** Why a knit made to go out on its own waits in Review instead: no words, words the claims check can't back, an account to connect again. */
export function holdBackReasons(k: { caption: string; unbacked: string[]; accounts: { name: string; status: "ok" | "reconnect" }[]; claimsFailed?: string }): string[] {
  const why: string[] = [];
  if (!k.caption.trim()) why.push("It has no post text.");
  if (k.claimsFailed) why.push(`Its claims could not be checked: ${k.claimsFailed}`);
  else if (k.unbacked.length) why.push(`The claims check can't back ${k.unbacked.length === 1 ? `"${k.unbacked[0]}"` : `${k.unbacked.length} things in it`}.`);
  for (const a of k.accounts) if (a.status === "reconnect") why.push(`${a.name} needs connecting again.`);
  return why;
}

/** The topics a run is about: the next `count`, in turn, after those the runs before took. */
export function topicsFor(topics: string[], runsBefore: number, count: number): string[] {
  if (!topics.length) return [];
  return Array.from({ length: count }, (_, i) => topics[(runsBefore * count + i) % topics.length]!);
}

/** What changed from one profile to the next, line by line: what was added and what was taken out. */
export function briefDiff(before: string, after: string): { added: string[]; removed: string[] } {
  const a = before.split("\n").map((l) => l.trimEnd()), b = after.split("\n").map((l) => l.trimEnd());
  // The longest run of lines both keep, by dynamic programming: a profile is a few hundred lines at most.
  const n = a.length, m = b.length;
  const keep: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) keep[i]![j] = a[i] === b[j] ? keep[i + 1]![j + 1]! + 1 : Math.max(keep[i + 1]![j]!, keep[i]![j + 1]!);
  const added: string[] = [], removed: string[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { i++; j++; } else if (keep[i + 1]![j]! >= keep[i]![j + 1]!) removed.push(a[i++]!); else added.push(b[j++]!);
  }
  while (i < n) removed.push(a[i++]!);
  while (j < m) added.push(b[j++]!);
  const real = (x: string) => x.trim() !== "";
  return { added: added.filter(real), removed: removed.filter(real) };
}
