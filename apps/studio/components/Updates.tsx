"use client";

/**
 * Updates, in the app (electron/update.mjs, through preload.cjs). Modelled on EZPipeline's.
 *
 *   VersionPill     the version by the logo; a dot when a newer one is out (red if the update
 *                   failed on the way), and a click says what is new
 *   UpdateCard      at the foot of the sidebar: whether to look by itself (asked once); a new
 *                   version with its notes, Update and What's new; a ring while it downloads;
 *                   ready, naming the knits a restart would stop; failed; and once, after the
 *                   restart, that it worked
 *   UpdateSettings  Settings, About: what it found, Check for updates, and looking by itself
 *
 * In a browser there is no app to update, so only the version shows.
 */
import Link from "next/link";
import { useState } from "react";
import { Button, Dialog, IconButton, Switch, icons } from "@knitted/ui";
import { NEWER, desktop, useKnitsGoing, useUpdate, type UpdateState } from "@/lib/desktop";
import { noteDate, parseNotes } from "@/lib/release-notes";
import { SetRow } from "./SettingsParts";

const { Check, Download, ExternalLink, RefreshCw, RotateCw, ShieldCheck, Sparkles, X } = icons;
const VERSION = process.env.KNITTED_VERSION ?? "";
const CHANGELOG = "https://knitted.filefreak.page/changelog/";

const mb = (n = 0) => `${n >= 100 * 1024 * 1024 ? Math.round(n / 1024 / 1024) : Math.max(0.1, n / 1024 / 1024).toFixed(1).replace(/\.0$/, "")} MB`;
const about = (secs: number) => (secs < 60 ? `about ${Math.max(1, Math.round(secs))} s` : `about ${Math.round(secs / 60)} min`);
const knitsSaid = (n: number) => (n === 1 ? "A knit is running" : `${n} knits are running or waiting`);
/** Update: one press downloads, checks its SHA-256 and restarts once no knit is running. */
const install = () => void desktop()?.update.install();

function Ring({ pct, size = 36 }: { pct: number | null; size?: number }) {
  const r = 18, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 44 44" width={size} height={size} className="update-ring" data-spin={pct === null || undefined} aria-hidden>
      <circle cx="22" cy="22" r={r} fill="none" strokeWidth="4" className="update-ring-track" />
      <circle cx="22" cy="22" r={r} fill="none" strokeWidth="4" strokeLinecap="round" className="update-ring-fill" strokeDasharray={c} strokeDashoffset={c * (1 - (pct ?? 25) / 100)} />
    </svg>
  );
}

/** The version by the logo. A newer one out: a dot, and a click says what it has. */
export function VersionPill() {
  const s = useUpdate();
  const [reading, setReading] = useState(false);
  const shown = s?.current ?? VERSION;
  if (!shown) return null;
  if (!s?.version || !NEWER.includes(s.phase)) return <span className="version-pill" title={`knitted ${shown}`}>{shown}</span>;
  const failed = s.phase === "failed";
  const said = failed ? `${s.version} did not finish updating, you have ${s.current}` : `${s.version} is out, you have ${s.current}`;
  return (
    <>
      <button type="button" className="version-pill" title={said} aria-label={`${said}. What's new`} onClick={() => setReading(true)}>
        {shown}<span className="update-dot" data-failed={failed || undefined} aria-hidden />
      </button>
      <WhatsNew open={reading} onClose={() => setReading(false)} s={s} />
    </>
  );
}

/** At the foot of the sidebar. Collapsed, a button with a dot. */
export function UpdateCard({ collapsed }: { collapsed: boolean }) {
  const s = useUpdate();
  const [reading, setReading] = useState(false);
  const knits = useKnitsGoing(s?.phase === "ready");
  const d = desktop();
  if (!d || !s) return null;
  const shows = ["available", "manual", "downloading", "ready", "failed", "updated"].includes(s.phase);
  if (!shows && !s.ask) return null;
  const u = d.update;
  const notes = parseNotes(s.notes);
  const pct = s.total ? Math.min(100, Math.round(((s.got ?? 0) * 100) / s.total)) : null;
  const whatsNew = <WhatsNew open={reading} onClose={() => setReading(false)} s={s} knits={knits} />;

  if (collapsed) {
    if (!shows) return (
      <Link href="/settings?tab=about" className="update-rail" aria-label="Look for new versions by itself? Answer in Settings, About" title="Look for new versions by itself?">
        <RefreshCw size={16} aria-hidden /><span className="update-dot" aria-hidden />
      </Link>
    );
    const label = s.phase === "ready" ? `Restart to update to ${s.version}` : s.phase === "downloading" ? `Downloading ${s.version}${pct !== null ? `, ${pct}%` : ""}`
      : s.phase === "updated" ? `Updated to ${s.version}` : s.phase === "failed" ? "The update did not finish" : `Update to ${s.version}`;
    return (
      <>
        <button type="button" className="update-rail" aria-label={label} title={label} onClick={() => (s.phase === "ready" && knits === 0 ? void u.restart(false) : setReading(true))}>
          {s.phase === "downloading" ? <Ring pct={pct} size={24} /> : s.phase === "updated" ? <Check size={16} aria-hidden /> : s.phase === "ready" ? <RotateCw size={16} aria-hidden /> : <Download size={16} aria-hidden />}
          {s.phase !== "downloading" && <span className="update-dot" data-failed={s.phase === "failed" || undefined} aria-hidden />}
        </button>
        {whatsNew}
      </>
    );
  }

  const close = (
    <IconButton label={s.phase === "available" || s.phase === "manual" ? "Hide until the next version" : "Dismiss"} className="update-close" onClick={() => void u.dismiss()}>
      <X size={14} />
    </IconButton>
  );

  if (!shows) return (
    <section className="update-card" aria-label="Updates">
      <div className="update-card-head"><span className="update-badge"><RefreshCw size={11} aria-hidden />Updates</span></div>
      <b>Look for new versions by itself?</b>
      <p className="muted">Every half hour, knitted can read the list of its releases on FileFreak, the way a browser opens a page. It sends nothing about your work. Settings, About can change this.</p>
      <div className="update-card-actions">
        <Button size="sm" variant="primary" onClick={() => void u.auto(true)}>Check automatically</Button>
        <Button size="sm" variant="ghost" onClick={() => void u.auto(false)}>Don&rsquo;t check</Button>
      </div>
    </section>
  );

  if (s.phase === "available" || s.phase === "manual") return (
    <section className="update-card" data-tone="new" role="status" aria-label="A new version">
      <div className="update-card-head"><span className="update-badge"><Sparkles size={11} aria-hidden />New version</span>{close}</div>
      <b className="update-card-title">knitted <span className="mono-num">{s.version}</span></b>
      <span className="mono">you have {s.current}</span>
      {notes?.title && <p className="update-card-lead">{notes.title}</p>}
      {notes && notes.items.length > 0 && <ul>{notes.items.slice(0, 3).map((l) => <li key={l}>{l}</li>)}</ul>}
      {s.phase === "manual" && <p className="muted">{s.message}</p>}
      <div className="update-card-actions">
        {s.phase === "available"
          ? <Button size="sm" variant="primary" onClick={install}><Download size={13} aria-hidden />Update</Button>
          : s.page && <a className="btn btn-primary btn-sm" href={s.page} target="_blank" rel="noreferrer">Download page <ExternalLink size={12} aria-hidden /></a>}
        <Button size="sm" variant="ghost" onClick={() => setReading(true)}>What&rsquo;s new</Button>
      </div>
      {whatsNew}
    </section>
  );

  if (s.phase === "downloading") return (
    <section className="update-card" role="status" aria-label={`Downloading ${s.version}`}>
      <div className="update-card-row">
        <Ring pct={pct} />
        <div className="update-card-words">
          <b>Downloading {s.version}</b>
          <span className="mono">{s.total ? `${mb(s.got).replace(" MB", "")} of ${mb(s.total)}` : "Starting"}</span>
          {s.eta != null && s.eta > 0.5 && <span className="mono">{about(s.eta)} left</span>}
        </div>
      </div>
      <p className="muted">Checked against the release&rsquo;s SHA-256 before it is used.</p>
      <div className="update-card-actions">
        <Button size="sm" variant="ghost" onClick={() => void u.cancel()}>Cancel</Button>
      </div>
    </section>
  );

  if (s.phase === "ready") return (
    <section className="update-card" data-tone="ok" role="status" aria-label={`${s.version} is ready`}>
      <div className="update-card-row">
        <span className="update-tile"><ShieldCheck size={16} aria-hidden /></span>
        <div className="update-card-words">
          <b>{s.version} is ready</b>
          <span className="muted">The checksum matches. Restarting takes a few seconds, and your library stays as it is.</span>
        </div>
      </div>
      {knits > 0 && <p className="update-card-warn">{knitsSaid(knits)}: a restart now stops {knits === 1 ? "it" : "them"}.</p>}
      {knits > 0 ? (
        <div className="update-card-actions">
          {s.waiting ? <span className="muted" style={{ flex: 1 }}>Restarts when {knits === 1 ? "it finishes" : "they finish"}.</span>
            : <Button size="sm" variant="primary" onClick={() => void u.restart(true)}><RotateCw size={13} aria-hidden />Restart when {knits === 1 ? "it finishes" : "they finish"}</Button>}
          <Button size="sm" variant="ghost" onClick={() => void u.restart(false)}>Restart now</Button>
        </div>
      ) : (
        <div className="update-card-actions">
          <Button size="sm" variant="primary" onClick={() => void u.restart(false)}><RotateCw size={13} aria-hidden />Restart to update</Button>
        </div>
      )}
    </section>
  );

  if (s.phase === "updated") return (
    <section className="update-card" role="status" aria-label={`Updated to ${s.version}`}>
      <div className="update-card-row">
        <span className="update-tile"><Check size={15} aria-hidden /></span>
        <div className="update-card-words">
          <b>Updated to {s.version}</b>
          <span className="muted">Everything is as you left it.</span>
          <button type="button" className="update-link" onClick={() => setReading(true)}>What&rsquo;s new</button>
        </div>
        {close}
      </div>
      {whatsNew}
    </section>
  );

  // failed
  return (
    <section className="update-card" data-tone="failed" role="status" aria-label="The update did not finish">
      <div className="update-card-row">
        <span className="update-tile" data-tone="failed"><X size={15} aria-hidden /></span>
        <div className="update-card-words">
          <b>{s.mismatch ? "The download did not match" : s.version ? "The update did not finish" : "Could not check for updates"}</b>
          <span className="muted">{s.message}</span>
        </div>
        {close}
      </div>
      <div className="update-card-actions">
        {s.version && <Button size="sm" variant="primary" onClick={install}>Try again</Button>}
        {s.page && <a className="btn btn-ghost btn-sm" href={s.page} target="_blank" rel="noreferrer">Download page <ExternalLink size={12} aria-hidden /></a>}
      </div>
    </section>
  );
}

/** What's new: the release's notes, and what to do about it. */
function WhatsNew({ open, onClose, s, knits = 0 }: { open: boolean; onClose: () => void; s: UpdateState; knits?: number }) {
  const notes = parseNotes(s.notes);
  const version = s.version ?? notes?.version ?? s.current;
  const had = s.phase === "updated" ? (s.from ? `you had ${s.from}` : null) : `you have ${s.current}`;
  const u = desktop()?.update;
  const act = s.phase === "available" || (s.phase === "failed" && s.version)
    ? <Button variant="primary" onClick={() => { install(); onClose(); }}><Download size={14} aria-hidden />Update and restart</Button>
    : s.phase === "ready" ? <Button variant="primary" onClick={() => { void u?.restart(knits > 0); onClose(); }}><RotateCw size={14} aria-hidden />{knits > 0 ? "Restart when knits finish" : "Restart to update"}</Button>
      : s.phase === "manual" && s.page ? <a className="btn btn-primary" href={s.page} target="_blank" rel="noreferrer">Download page <ExternalLink size={13} aria-hidden /></a>
        : null;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }} size="md"
      title={`What's new in knitted ${version}`}
      description={[noteDate(notes?.date ?? null), had].filter(Boolean).join(" · ") || undefined}
      note={notes ? "From the release's notes" : undefined}
      actions={<><Button variant="ghost" onClick={onClose}>{act ? "Later" : "Close"}</Button>{act}</>}>
      {notes ? (
        <div className="whats-new">
          {notes.title && <p className="whats-new-lead">{notes.title}</p>}
          {notes.items.length > 0 && <ul>{notes.items.map((it, i) => <li key={i}>{it}</li>)}</ul>}
        </div>
      ) : (
        <p className="body-sm" style={{ color: "var(--ink-muted)" }}>This release came without notes. <a className="link" href={CHANGELOG} target="_blank" rel="noreferrer">What changed</a> lists every version.</p>
      )}
    </Dialog>
  );
}

/** Settings, About, in the app: what it found, Check for updates, and looking by itself. */
export function UpdateSettings() {
  const s = useUpdate();
  const [asking, setAsking] = useState(false);
  const d = desktop();
  if (!d || !s) return null;
  const said = s.phase === "checking" ? "Looking for a newer version."
    : s.phase === "current" ? `Up to date: ${s.current} is the newest version.`
      : s.phase === "available" || s.phase === "manual" ? `knitted ${s.version} is out. The card at the foot of the sidebar updates it.`
        : s.phase === "downloading" ? `Downloading ${s.version}.`
          : s.phase === "ready" ? `${s.version} is ready: restart knitted to update.`
            : s.phase === "failed" ? s.message
              : s.phase === "updated" ? `Updated to ${s.version}.`
                : "Not checked since knitted started.";
  const check = async () => { setAsking(true); try { await d.update.check(); } finally { setAsking(false); } };
  return (
    <>
      <SetRow label="Updates" hint={said}>
        <Button size="sm" busy={asking || s.phase === "checking"} disabled={["downloading", "ready"].includes(s.phase)} onClick={() => void check()}><RefreshCw size={13} aria-hidden />Check for updates</Button>
      </SetRow>
      <SetRow label="Look for new versions by itself" hint="Every half hour, and when you come back to knitted. It reads the list of releases on FileFreak, the way a browser opens a page, and sends nothing about your work." htmlFor="update-auto">
        <Switch id="update-auto" label="Look for new versions by itself" checked={s.auto === true} onCheckedChange={(on) => void d.update.auto(on)} />
      </SetRow>
    </>
  );
}
