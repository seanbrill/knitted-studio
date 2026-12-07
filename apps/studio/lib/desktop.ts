"use client";

/**
 * What the page can ask of the desktop app (apps/studio/electron/preload.cjs): its updates.
 * In a browser there is no app, so there is nothing to ask and nothing is shown.
 */
import { useEffect, useState } from "react";

export type UpdatePhase = "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "failed" | "manual" | "updated";

/** As electron/update.mjs reports it. */
export interface UpdateState {
  phase: UpdatePhase;
  /** This copy's version. */
  current: string;
  /** Whether it looks for new versions by itself: null until the person answers. */
  auto: boolean | null;
  /** An installed copy that has not asked yet: the card asks whether to look by itself. */
  ask: boolean;
  /** The version on offer, downloading, ready; or the one it was updated to. */
  version?: string;
  /** Its NOTES.md (lib/release-notes.ts). */
  notes?: string | null;
  size?: number | null;
  got?: number;
  total?: number;
  startedAt?: number;
  message?: string;
  /** The download's SHA-256 was not the release's. */
  mismatch?: boolean;
  /** The Download page, for what it cannot do by itself. */
  page?: string;
  /** Ready, and restarting once no knit is running. */
  waiting?: boolean;
  /** Updated: the version it had before, when it knows. */
  from?: string | null;
}

export interface KnittedDesktop {
  platform: string;
  update: {
    state(): Promise<UpdateState | null>;
    check(): Promise<UpdateState | null>;
    install(): Promise<UpdateState | null>;
    cancel(): Promise<UpdateState | null>;
    restart(whenIdle?: boolean): Promise<UpdateState | null>;
    dismiss(): Promise<UpdateState | null>;
    auto(on: boolean): Promise<UpdateState | null>;
    onChange(cb: (s: UpdateState) => void): () => void;
  };
}

declare global {
  interface Window { knittedDesktop?: KnittedDesktop }
}

/** The app, or undefined in a browser (and while the server renders). */
export const desktop = (): KnittedDesktop | undefined => (typeof window === "undefined" ? undefined : window.knittedDesktop);

/** Phases with a version to take: out, downloading, ready to restart, or failed on the way. */
export const NEWER: UpdatePhase[] = ["available", "manual", "downloading", "ready", "failed"];

/** The updater's state as it changes, with about how long the download has left; null in a browser. */
export function useUpdate(): (UpdateState & { eta: number | null }) | null {
  const [s, setS] = useState<(UpdateState & { eta: number | null }) | null>(null);
  useEffect(() => {
    const d = desktop();
    if (!d) return;
    let live = true;
    const take = (v: UpdateState | null) => {
      if (!live || !v) return;
      const spent = v.startedAt ? (Date.now() - v.startedAt) / 1000 : 0;
      const eta = v.phase === "downloading" && v.got && v.total && spent > 1 ? ((v.total - v.got) * spent) / v.got : null;
      setS({ ...v, eta });
    };
    d.update.state().then(take, () => {});
    const off = d.update.onChange(take);
    return () => { live = false; off(); };
  }, []);
  return s;
}

/** How many knits are running or waiting, while `on`: a restart stops them. */
export function useKnitsGoing(on: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const get = () => fetch("/api/jobs?active=1").then((r) => (r.ok ? r.json() : [])).then((j) => { if (live) setN(Array.isArray(j) ? j.length : 0); }, () => {});
    get();
    const t = window.setInterval(get, 3000);
    return () => { live = false; window.clearInterval(t); };
  }, [on]);
  return on ? n : 0;
}
