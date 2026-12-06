"use client";

// Follow: go where one model works, and keep going as it moves, to watch it design.
// It lasts until the person goes somewhere else themselves or makes a change of their
// own (lib/editor/store.ts), so it never pulls anyone away from their own work.

import { create } from "zustand";

interface Follow {
  on: boolean;
  /** Where Follow last went. Anywhere else means the person went there. */
  target: string | null;
  /** The page Follow is taking them away from, while that page still shows. */
  from: string | null;
  /**
   * The one model followed: its session (a connection from outside), or the job of one of the
   * studio's own runs. Only its calls move the person. Absent, the one model at work is followed.
   */
  who: string | null;
  /** When Follow last set off for a page: a move that never lands is tried again, not waited on, and moves come a second apart at most. */
  at: number;
  start(to: string, from: string, who?: string | null): void;
  went(to: string, from: string): void;
  arrived(): void;
  stop(): void;
}

export const useFollow = create<Follow>((set) => ({
  on: false,
  target: null,
  from: null,
  who: null,
  at: 0,
  start: (to, from, who) => set({ on: true, target: to, from: to === from ? null : from, who: who ?? null, at: Date.now() }),
  went: (to, from) => set({ target: to, from, at: Date.now() }),
  arrived: () => set({ from: null }),
  stop: () => set({ on: false, target: null, from: null, who: null }),
}));

export const stopFollowing = () => { if (useFollow.getState().on) useFollow.getState().stop(); };
