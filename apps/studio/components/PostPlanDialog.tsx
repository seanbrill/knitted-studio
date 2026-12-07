"use client";

// The post plan: where a project's approved posts go, and when. Review's bar opens it. Approved
// knits take the plan's next free times in order, and show in Posts as scheduled, where they can
// be moved or cancelled. The next free times are worked out as the plan is changed, unsaved.

import { useEffect, useState } from "react";
import { PLATFORMS } from "@knitted/core";
import { api, type PlanSlot, type PostPlan, type SocialAccount, type TikTokCreator } from "@knitted/core/client";
import { Button, Dialog, Input, SegmentedControl, Select, Skeleton, icons, useToast } from "@knitted/ui";
import { useLive } from "@/lib/hooks";
import { AccountRow } from "./PostDialog";

const { X, Plus } = icons;
const PRIVACY: Record<string, string> = { PUBLIC_TO_EVERYONE: "Everyone", MUTUAL_FOLLOW_FRIENDS: "Friends", FOLLOWER_OF_CREATOR: "Followers", SELF_ONLY: "Only me" };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** "9:00", as the plan's times read. */
export const clock = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
/** When a post goes, as a person says it: "today 17:00", "tomorrow 9:00", "Thursday 9:00", or "Mon 22 Dec, 9:00". */
export function whenText(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ahead = Math.round((day(d) - day(now)) / 86_400_000);
  if (ahead === 0) return `today ${clock(d)}`;
  if (ahead === 1) return `tomorrow ${clock(d)}`;
  if (ahead > 1 && ahead < 7) return `${DAYS[d.getDay()]} ${clock(d)}`;
  return `${d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}, ${clock(d)}`;
}
/** "Instagram @filefreak and LinkedIn": the plan's accounts, named. */
export function accountsText(ids: string[], accounts: SocialAccount[] | null | undefined): string {
  const names = ids.map((id) => accounts?.find((a) => a.id === id)).filter((a): a is SocialAccount => !!a).map((a) => `${PLATFORMS[a.platform].name}${a.handle ? ` @${a.handle}` : ""}`);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] ?? "";
}
/** What an account takes, said before it is picked: TikTok and YouTube take videos, so a picture approved skips them. */
const takes = (a: SocialAccount) => (PLATFORMS[a.platform].images === 0 || a.platform === "youtube" ? "videos only: an approved picture skips it" : undefined);

export function PostPlanDialog({ projectId, projectName, open, onOpenChange, approve, onSaved }: {
  projectId: string; projectName?: string; open: boolean; onOpenChange: (o: boolean) => void;
  /** Saved with the plan: what approving does, when the person picked Post it before there was a plan. */
  approve?: PostPlan["approve"];
  onSaved?: (plan: PostPlan) => void;
}) {
  const { data: view } = useLive(() => api.postPlan.get(projectId), [projectId]);
  const { data: accounts } = useLive(() => api.social.accounts(), []);
  const title = "When approved posts go out";
  const description = `For ${projectName ?? "this project"}. Knits you approve with Post it take the next free time, and show in Posts as scheduled.`;
  if (!view || !accounts) return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} description={description}>
      <div style={{ display: "grid", gap: 10 }} aria-busy>{[0, 1, 2].map((i) => <Skeleton key={i} height={40} />)}</div>
    </Dialog>
  );
  return <PlanForm key={projectId} projectId={projectId} title={title} description={description} open={open} onOpenChange={onOpenChange}
    start={{ ...view.plan, ...(approve ? { approve } : {}) }} startSlots={view.slots} accounts={accounts} onSaved={(p) => { onSaved?.(p); onOpenChange(false); }} />;
}

function PlanForm({ projectId, title, description, open, onOpenChange, start, startSlots, accounts, onSaved }: {
  projectId: string; title: string; description: string; open: boolean; onOpenChange: (o: boolean) => void;
  start: PostPlan; startSlots: PlanSlot[]; accounts: SocialAccount[]; onSaved: (p: PostPlan) => void;
}) {
  const toast = useToast();
  const [plan, setPlan] = useState<PostPlan>(start);
  const [slots, setSlots] = useState<PlanSlot[]>(startSlots);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState("12:00");
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<PostPlan>) => setPlan((p) => ({ ...p, ...change }));
  const tiktok = accounts.find((a) => a.platform === "tiktok" && plan.accounts.includes(a.id));
  const tiktokId = tiktok?.id;
  const { data: creator } = useLive<TikTokCreator | null>(() => (tiktokId ? api.social.creator(tiktokId) : Promise.resolve(null)), [tiktokId]);

  // The next free times, as the plan is now: asked a moment after each change, never saved.
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api.postPlan.save(projectId, { ...plan, approve: "keep" }, true)
        .then((v) => { if (live) { setSlots(v.slots); setProblem(null); } }, (e) => { if (live) setProblem((e as Error).message); });
    }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [projectId, plan]);

  const save = async () => {
    setBusy(true);
    try { const v = await api.postPlan.save(projectId, plan); toast("The post plan is saved."); onSaved(v.plan); }
    catch (e) { setProblem((e as Error).message); } finally { setBusy(false); }
  };
  const named = (id: string) => { const a = accounts.find((x) => x.id === id); return a ? PLATFORMS[a.platform].name : "an account"; };
  const free = slots.filter((s) => s.free).length;
  const live = accounts.filter((a) => a.status !== "reconnect" || plan.accounts.includes(a.id));

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} description={description}
      note={problem ? <span className="field-error" role="alert">{problem}</span> : undefined}
      actions={<>
        <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => void save()}>Save the plan</Button>
      </>}>
    <div className="plan-form">
      <fieldset className="plan-group">
        <legend className="label">Accounts</legend>
        {!live.length ? <p className="body-sm muted" style={{ margin: 0 }}>No account is connected yet. Connect one in Settings, Social, and pick it here.</p>
          : live.map((a) => <AccountRow key={a.id} a={a} on={plan.accounts.includes(a.id)} note={takes(a)} toggle={(on) => set({ accounts: on ? [...plan.accounts, a.id] : plan.accounts.filter((x) => x !== a.id) })} />)}
        {tiktok && (
          <div style={{ maxWidth: 280 }}>
            <Select aria-label="Who can see it on TikTok" placeholder="Who can see it on TikTok" value={String(plan.options.tiktok?.privacy ?? "")}
              onValueChange={(v) => set({ options: { ...plan.options, tiktok: { ...(plan.options.tiktok ?? {}), privacy: v } } })}
              options={(creator?.privacy_level_options ?? []).map((v) => ({ value: v, label: PRIVACY[v] ?? v }))} />
          </div>
        )}
      </fieldset>

      <fieldset className="plan-group">
        <legend className="label">When</legend>
        <SegmentedControl<PostPlan["when"]> label="When posts go" value={plan.when} onChange={(when) => set({ when })} options={[{ value: "times", label: "At times of day" }, { value: "spaced", label: "Spaced out" }]} />
        {plan.when === "times" ? (
          <div className="plan-row">
            <ul className="plan-times" aria-label="Times of day">
              {plan.times.map((t) => (
                <li key={t} className="plan-time"><span className="mono">{t}</span>
                  {plan.times.length > 1 && <button type="button" aria-label={`Take ${t} off`} onClick={() => set({ times: plan.times.filter((x) => x !== t) })}><X size={12} aria-hidden /></button>}</li>
              ))}
            </ul>
            {plan.times.length < 8 && (
              <span className="plan-add">
                <Input type="time" aria-label="Another time of day" value={adding} onChange={(e) => setAdding(e.target.value)} style={{ width: 118 }} />
                <Button size="sm" variant="ghost" disabled={!adding || plan.times.includes(adding)} onClick={() => set({ times: [...plan.times, adding].sort() })}><Plus size={13} aria-hidden /> A time</Button>
              </span>
            )}
          </div>
        ) : (
          <div className="plan-row">
            <span className="body-sm">One every</span>
            <div style={{ minWidth: 110 }}><Select aria-label="Days apart" value={String(plan.everyDays)} onValueChange={(v) => set({ everyDays: Number(v) })} options={[1, 2, 3, 4, 5, 6, 7, 10, 14, 21, 30].map((n) => ({ value: String(n), label: n === 1 ? "day" : `${n} days` }))} /></div>
            <span className="body-sm">at</span>
            <Input type="time" aria-label="At what time" value={plan.from} onChange={(e) => e.target.value && set({ from: e.target.value })} style={{ width: 118 }} />
          </div>
        )}
        <div className="plan-row">
          {plan.when === "times" && (
            <div style={{ minWidth: 230 }}>
              <Select aria-label="Posts a day to each account" value={String(plan.perDay)} onValueChange={(v) => set({ perDay: Number(v) })}
                options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `At most ${n} a day per account` }))} />
            </div>
          )}
          <label className="body-sm" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={plan.weekdays} onChange={(e) => set({ weekdays: e.target.checked })} /> Weekdays only</label>
        </div>
      </fieldset>

      <section className="plan-next" aria-label="The next free times">
        <p className="label" style={{ margin: 0 }}>The next free times</p>
        {!plan.accounts.length ? <p className="body-sm muted" style={{ margin: 0 }}>Pick an account to see them.</p>
          : !slots.length ? <p className="body-sm muted" style={{ margin: 0 }}>None in the next 60 days.</p>
          : <ul>{slots.map((s) => <li key={s.at} data-free={s.free || undefined}><span className="mono">{whenText(s.at)}</span><span>{s.free ? plan.accounts.map(named).join(", ") : `taken by "${s.takenBy}"`}</span></li>)}</ul>}
        {plan.accounts.length > 0 && free > 0 && <p className="body-sm muted" style={{ margin: 0 }}>Each knit approved takes the next free one. {plan.when === "times" ? `A time is passed over when an account has a post then, or has its ${plan.perDay === 1 ? "post" : `${plan.perDay} posts`} that day already.` : `A day is passed over when an account has a post within ${plan.everyDays === 1 ? "a day" : `${plan.everyDays} days`} of it.`}</p>}
      </section>
      <p className="body-sm muted" style={{ margin: 0 }}>A knit with no post text is never posted: it waits in Review until it has words.</p>
    </div>
    </Dialog>
  );
}
