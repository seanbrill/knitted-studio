// An automation's run, and the scheduler that starts each one when it is due (phase 8).
//
// A run is a conversation: the Brief brought up to date from the website (the Brief page's own
// sync), then knitted's agent making the posts, told what to make in plain words, with the tools
// for posts and nothing else: it cannot delete, change the Swatch or the patterns, or touch
// another project. What it made goes to Review, to a folder, or out on the post plan, where a knit
// with no words, words the claims check can't back, or an account to connect again waits in
// Review instead. Limits hold throughout: files, minutes, and dollars a run and a month.
//
// One run at a time across the app: a model on this computer does one thing at a time.

import { attachKnits, createChat, dueAutomations, finishRun, getAccount, getAutomation, getBrief, getKnit, getPostPlan, markForReview, monthSpend, moveToFolder, postRuns, profileSeen, recoverRuns, reviewKnits, setProfile, setProfileSeen, spentInChat, startRun, updateRun } from "@knitted/core/node";
import { PLATFORMS, briefDiff, holdBackReasons, topicsFor } from "@knitted/core";
import { AUTO } from "./auto.mjs";
import { cancelAgent, instructions, startAgentJob } from "./index.mjs";
import { checkTexts } from "./claims.mjs";
import { cancelSync, startSync } from "./profile.mjs";

const g = globalThis;
const TERMINAL = ["done", "failed", "cancelled", "interrupted"];

/** A job's end, looked at twice a second; `stop` is asked to stop it when the signal fires. */
async function ended(store, jobId, { signal, stop }) {
  let asked = false;
  for (;;) {
    const j = store.getJob(jobId);
    if (TERMINAL.includes(j.status)) return j;
    if (signal?.aborted && !asked) { asked = true; stop(jobId); }
    await new Promise((r) => setTimeout(r, 500));
  }
}

const POSTS_TOOLS = ["list_patterns", "describe_pattern", "preview_pattern", "check_pattern", "knit_pattern", "get_job", "list_yarn", "get_brief", "get_brand_guidelines", "set_knit_post", "check_claims", "get_guide", "list_knits"];
/** The tools a run's agent has: for posts, and stock or new pictures only when the automation allows them. */
export function postsTools(plan) {
  return [...POSTS_TOOLS, ...(plan.stock ? ["search_stock", "add_stock"] : []), ...(plan.generate ? ["generate_image"] : [])].join(",");
}

/** What the agent is asked, in plain words, from the automation's plan. */
export function postsPrompt(store, a, { topics = [], whatsNew = null } = {}) {
  const p = a.plan, n = p.count;
  const kinds = p.kinds.length === 2 ? "stills or videos, as suits each pattern" : p.kinds[0] === "video" ? "videos" : "stills";
  const lines = [
    `This is "${a.name}", an automation the person set up for this project. It runs on its own: they are not here to answer, so do not ask them anything, and do not wait for them. Make ${n} new post${n === 1 ? "" : "s"}.`,
    "",
    "What to make:",
    `- ${n} post${n === 1 ? "" : "s"}: knit each with knit_pattern, as ${kinds}${p.sizes.length ? `, at ${p.sizes.join(", ")} size` : ""}. Fill a pattern's slots through knit_pattern's rows, one row a post; never change the patterns themselves.`,
  ];
  if (p.patterns.from === "chosen" || p.patterns.from === "folder") {
    const pats = store.listPatterns(a.projectId).filter((x) => (p.patterns.from === "chosen" ? p.patterns.ids.includes(x.id) : x.folder === p.patterns.folder || x.folder.startsWith(`${p.patterns.folder}/`)));
    lines.push(pats.length ? `- Use only these patterns: ${pats.map((x) => `${x.name} (${x.id})`).join(", ")}.` : "- The patterns it was given are gone: use any of the project's patterns that fit, and say so at the end.");
  } else lines.push("- Use any of the project's patterns that fit (list_patterns).");
  if (p.about.from === "topics") lines.push(`- What each is about, one each, in this order: ${topics.map((t) => JSON.stringify(t)).join(", ")}.`);
  else if (p.about.from === "new") lines.push(whatsNew?.length ? `- What they are about: what is new in the Brief since last time:\n${whatsNew.map((l) => `  ${l}`).join("\n")}` : "- What they are about: the Brief has nothing new since last time, so take what it says (get_brief), and not what the last posts said.");
  else lines.push("- What they are about: what the Brief says (get_brief), something different in each.");
  lines.push(
    "- Write only what the Brief and get_brand_guidelines say is true. Before you knit, run check_claims on the pattern's words, and change any claim it can't back.",
    p.extras.text ? `- After knitting, write each knit's post text with set_knit_post: its caption and hashtags${p.extras.music ? ", and a track from the project's music (list_yarn kind audio) with why it suits" : ""}.` : "- No post text is wanted.",
    p.stock ? "- You may add free stock photos to Yarn (search_stock, add_stock)." : "",
    p.generate ? "- You may make a picture with generate_image." : "",
    !p.stock && !p.generate ? "- Use only pictures already in Yarn." : "",
    `- At most ${a.limits.knits} files in all.`,
    "",
    "When you are done, say in one or two sentences what you made.",
  );
  return lines.filter((l) => l !== "").join("\n").replace(/\nWhat to make:/, "\n\nWhat to make:").replace(/\nWhen you are done/, "\n\nWhen you are done");
}

const day = (d) => d.toISOString().slice(0, 10);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Run an automation now. `localProvider(store)`: the model on this computer, when it is to run
 * there. `late`: missed while knitted was closed. `manual`: Run now, which leaves the schedule as
 * it is. Resolves when the run is over, with it and whether the automation was turned off.
 */
export async function runAutomation(store, id, o = {}) {
  const a = getAutomation(store, id);
  const now = o.now ?? new Date();
  const run = startRun(store, id, { now, late: o.late, manual: o.manual });
  const ctl = new AbortController();
  const runs = (g.__knittedAutomationRuns ??= new Map());
  runs.set(run.id, ctl);
  let limited = false;
  const timer = setTimeout(() => { limited = true; ctl.abort(); }, a.limits.minutes * 60_000);
  timer.unref?.();
  const notes = [];
  let brief = null, knitIds = [], summary = [];
  const chat = createChat(store, { projectId: a.projectId, title: `${a.name}, ${day(now)}`, system: instructions(store, a.projectId) });
  updateRun(store, run.id, { chatId: chat.id });
  const cost = () => spentInChat(store, chat.id);
  const spentBefore = monthSpend(store, id, now);
  const local = a.model.use !== "claude";
  const fail = (why) => finishRun(store, run.id, { state: "failed", summary: why, notes, knitIds, brief, cost: cost() });
  try {
    if (a.model.use === "claude" && a.limits.spendMonth && spentBefore >= a.limits.spendMonth) {
      return finishRun(store, run.id, { state: "skipped", summary: `It did not run: this month's limit of $${a.limits.spendMonth} for it is reached.`, notes });
    }
    // The model on this computer, made ready once for the whole run.
    let here = null;
    if (local) {
      try { here = await o.localProvider?.(store); } catch (e) { here = null; notes.push(`The model on this computer could not start: ${e.message}`); }
      if (!here && a.model.use === "local") return fail(notes.at(-1) ?? "There is no model on this computer to run it on. Choose one in Settings, Your model.");
      if (!here) notes.push("Claude did it instead.");
    }

    // ── the Brief, from the website ──
    if (a.does.brief) {
      const before = getBrief(store, a.projectId).profile;
      let after = null, source = {};
      const job = (o.startSync ?? startSync)(store, {
        projectId: a.projectId, profile: true, pictures: false, swatch: false, mode: before ? "merge" : "replace", chatId: chat.id,
        provider: here ?? undefined, apiKey: o.apiKey, fetchImpl: o.fetchImpl, baseUrl: o.baseUrl, fetcher: o.fetcher,
        onProfile: (profile, from) => { after = profile; source = from ?? {}; },
      });
      const j = await ended(store, job.id, { signal: ctl.signal, stop: cancelSync });
      if (j.status !== "done" || after === null) {
        const why = j.error ?? j.progress?.steps?.profile?.note ?? "The Brief could not be brought up to date.";
        notes.push(`The Brief: ${why}`);
        if (!a.does.posts) return limited ? fail(`It ran past its ${a.limits.minutes} minutes.`) : fail(why);
      } else {
        const d = briefDiff(before, after);
        const at = new Date().toISOString();
        if (!d.added.length && !d.removed.length) { brief = { before, after, state: "unchanged", at }; summary.push("The Brief had nothing new"); }
        else if (a.output.brief === "apply") {
          setProfile(store, a.projectId, after, { actor: "model", built: true, source: { ...source, automation: { id: a.id, name: a.name, runId: run.id } } });
          brief = { before, after, state: "applied", at };
          summary.push(`The Brief brought up to date (${plural(d.added.length, "line")} added, ${d.removed.length} taken out)`);
        } else {
          brief = { before, after, state: "waiting", at };
          summary.push("A change to the Brief waits in Review");
        }
        updateRun(store, run.id, { brief });
      }
    }

    // ── the posts ──
    if (a.does.posts && !ctl.signal.aborted) {
      const profile = getBrief(store, a.projectId).profile;
      const seen = profileSeen(store, id);
      const prompt = postsPrompt(store, a, {
        topics: a.plan.about.from === "topics" ? topicsFor(a.plan.about.topics, postRuns(store, id), a.plan.count) : [],
        whatsNew: a.plan.about.from === "new" ? (seen === null ? profile.split("\n").filter((l) => l.trim()) : briefDiff(seen, profile).added) : null,
      });
      // A limit of its own on Claude, on top of Settings': this run's dollars, and the month's.
      const budget = (spent) => {
        const total = cost() + spent;
        if (a.limits.spendRun && total >= a.limits.spendRun) return `It reached this automation's limit of $${a.limits.spendRun} a run.`;
        if (a.limits.spendMonth && spentBefore + total >= a.limits.spendMonth) return `It reached this automation's limit of $${a.limits.spendMonth} a month.`;
        return null;
      };
      const agent = (provider, ask) => {
        const job = (o.startAgentJob ?? startAgentJob)(store, { chatId: chat.id, prompt: ask, provider: provider ?? undefined, model: a.model.model === "auto" ? AUTO : a.model.model, toolSet: postsTools(a.plan), fixedTools: true, onlyProject: a.projectId, maxKnits: a.limits.knits, knitCap: a.limits.knits, budget, apiKey: o.apiKey, fetchImpl: o.fetchImpl, baseUrl: o.baseUrl });
        updateRun(store, run.id, { jobId: job.id });
        return ended(store, job.id, { signal: ctl.signal, stop: cancelAgent });
      };
      let j = await agent(here, prompt);
      if (j.status === "failed" && here && a.model.use === "local-then-claude" && !ctl.signal.aborted) {
        notes.push(`The model on this computer could not finish (${j.error}), so Claude went on.`);
        j = await agent(null, `The model on this computer could not finish this: ${j.error}. Go on with the same task from where it got to: list_knits shows what is made already.`);
      }
      const jobs = j.result?.knitJobs ?? [];
      // Knits still being made when the agent finished are waited for, within the run's minutes.
      for (const kj of jobs) {
        const k = await ended(store, kj, { signal: ctl.signal, stop: (x) => { try { store.updateJob(x, { status: "cancelled", error: "Stopped at the automation's limit." }); } catch { /* gone */ } } });
        knitIds.push(...(k.result?.knitIds ?? []));
      }
      knitIds = [...new Set(knitIds)].filter((k) => { try { return !getKnit(store, k).trashedAt; } catch { return false; } });
      if (knitIds.length) attachKnits(store, run.id, knitIds);
      setProfileSeen(store, id, profile);
      if (j.status === "failed" && !knitIds.length) return fail(limited ? `It ran past its ${a.limits.minutes} minutes before it made anything.` : j.error ?? "The model could not make the posts.");
      if (j.status === "failed") notes.push(`It stopped part way: ${j.error}`);
      if (j.result?.stopped === "limit") notes.push("It stopped at a spending limit.");

      // One knit a unit (its sizes and formats are one post), in the order made.
      const units = [];
      for (const kid of knitIds) { const k = getKnit(store, kid); if (!units.some((u) => (u.unit ?? u.id) === (k.unit ?? k.id))) units.push(k); }
      const made = units.length;
      if (!made) summary.push("No posts were made");
      else if (a.output.to === "review") {
        markForReview(store, units.map((k) => k.id), { automationId: a.id, runId: run.id });
        summary.push(`${plural(made, "post")} made, waiting in Review`);
      } else if (a.output.to === "folder") {
        const folder = `Automations/${a.output.folder || a.name}/${day(now)}`;
        moveToFolder(store, a.projectId, "knits", knitIds, folder, "model");
        reviewKnits(store, units.map((k) => k.id), "keep", { now });
        summary.push(`${plural(made, "post")} made, in ${folder}`);
      } else {
        const plan = getPostPlan(store, a.projectId);
        const accounts = plan.accounts.flatMap((aid) => { try { const x = getAccount(store, aid); return [{ name: PLATFORMS[x.platform].name, status: x.status }]; } catch { return []; } });
        let out = 0, held = 0;
        for (const k of units) {
          let why = !plan.accounts.length ? ["The post plan has no accounts: pick where posts go first."] : [];
          if (!why.length) {
            let unbacked = [], claimsFailed;
            if (k.post.caption?.trim()) {
              try {
                const texts = [{ id: "caption", text: k.post.caption }, ...((k.report?.words ?? []).map((w, i) => ({ id: w.id || `w${i}`, slot: w.slot, text: w.text })))];
                const c = await checkTexts(store, a.projectId, texts, { provider: here ?? undefined, apiKey: o.apiKey, fetchImpl: o.fetchImpl, baseUrl: o.baseUrl, chatId: chat.id, signal: ctl.signal });
                unbacked = c.claims.filter((x) => x.verdict !== "backed").map((x) => x.quote);
              } catch (e) { claimsFailed = e.message; }
            }
            why = holdBackReasons({ caption: k.post.caption ?? "", unbacked, accounts, claimsFailed });
          }
          if (!why.length) {
            const r = reviewKnits(store, [k.id], "post", { now: new Date() });
            if (r.refused.length) why = r.refused.map((x) => x.why);
            else { out++; notes.push(...r.notes); continue; }
          }
          held++;
          markForReview(store, [k.id], { automationId: a.id, runId: run.id, note: why.join(" ") });
          notes.push(`${k.label} waits in Review: ${why.join(" ")}`);
        }
        summary.push([`${plural(made, "post")} made`, out && `${out} scheduled`, held && `${held} waiting in Review`].filter(Boolean).join(", "));
      }
    }
    if (limited) notes.push(`Stopped at its limit of ${a.limits.minutes} minutes, with what it made by then.`);
    return finishRun(store, run.id, { state: "done", summary: summary.join(". ") || "Done.", notes, knitIds, brief, cost: cost() });
  } catch (e) {
    return fail(e?.message ?? String(e));
  } finally {
    clearTimeout(timer);
    runs.delete(run.id);
  }
}

/** Stop a run part way: what it made by then is kept. */
export function cancelAutomationRun(runId) { g.__knittedAutomationRuns?.get(runId)?.abort(); }

/**
 * The scheduler: every minute, the automations due run, one at a time, the longest due first. One
 * missed while knitted was closed runs once when it opens, marked late. `deps.onEnd` hears each
 * run's end (the studio's notifications), with whether it turned the automation off.
 */
export function startAutomations(store, deps = {}) {
  if (g.__knittedAutomations) return g.__knittedAutomations;
  recoverRuns(store);
  const queue = [];
  let busy = false;
  const go = async () => {
    if (busy) return;
    busy = true;
    try {
      for (;;) {
        const now = new Date();
        const next = queue.shift() ?? dueAutomations(store, now).map((a) => ({ id: a.id, late: now.getTime() - Date.parse(a.nextRunAt) > 10 * 60_000 }))[0];
        if (!next) break;
        try {
          const end = await runAutomation(store, next.id, { ...deps, late: next.late, manual: next.manual });
          try { deps.onEnd?.(end.run, getAutomation(store, next.id), end.paused); } catch { /* telling is not running */ }
        } catch (e) { console.error("automation:", e?.message ?? e); }
      }
    } finally { busy = false; }
  };
  const timer = setInterval(() => void go(), deps.every ?? 60_000);
  timer.unref?.();
  setTimeout(() => void go(), deps.first ?? 5_000).unref?.();
  g.__knittedAutomations = {
    /** Run now, after the one running, if any. */
    runNow(id) { getAutomation(store, id); if (!queue.some((q) => q.id === id)) queue.push({ id, manual: true }); void go(); },
    busy: () => busy,
    kick: () => void go(),
    stop() { clearInterval(timer); g.__knittedAutomations = null; },
  };
  return g.__knittedAutomations;
}
