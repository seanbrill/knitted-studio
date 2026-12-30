"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { ApiError, api, type ExportJob } from "@knitted/core/client";
import { useToast } from "@knitted/ui";

export type ExportSpec = Parameters<typeof api.designs.startExport>[1];

/** How often a running download is asked how far it is, and how many failed asks in a row mean the studio is gone. */
const POLL_MS = 600;
const LOST_AFTER = 4;

/**
 * Downloads from a design sheet. Each is a job on the server (a big sheet takes a minute or more,
 * so never a request held open): this starts it, shows its progress with a Cancel, and saves the
 * file when it is done. A failed one says why in the server's own words; a sheet too big for one
 * picture offers a picture of each section. Only one runs at a time, held in a ref so a second
 * click, or the toast's own button, cannot start another while one is going.
 */
export type Downloader = (designId: string, spec: ExportSpec, label: string, offer?: { spec: ExportSpec; label: string }) => Promise<void>;

export function useDesignExport(): { run: Downloader; status: ReactNode } {
  const toast = useToast();
  const busy = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  const [line, setLine] = useState<string | null>(null);

  const run = useCallback(async function go(designId: string, spec: ExportSpec, label: string, offer?: { spec: ExportSpec; label: string }): Promise<void> {
    if (busy.current) { toast("Another download is still being made. Cancel it, or wait for it to finish."); return; }
    busy.current = true;
    const ctl = new AbortController();
    let jobId: string | null = null;
    stop.current = () => { ctl.abort(); if (jobId) void api.designs.cancelExport(jobId).catch(() => {}); };
    // Ends a wait the moment Cancel is pressed, so the flag and the status line are freed at once.
    const aborted = new Promise<"stopped">((r) => ctl.signal.addEventListener("abort", () => r("stopped"), { once: true }));
    const wait = (ms: number) => Promise.race([new Promise<void>((r) => setTimeout(r, ms)), aborted]);
    setLine(label);
    let job: ExportJob | null = null;
    try {
      const starting = api.designs.startExport(designId, spec);
      const first = await Promise.race([starting, aborted]);
      if (first === "stopped") {
        // Cancel came before the server answered: the job is cancelled as soon as its id is known.
        void starting.then((j) => api.designs.cancelExport(j.id)).catch(() => {});
        toast(`${label} stopped.`);
        return;
      }
      job = first;
      jobId = job.id;
      let lost = 0;
      while (!ctl.signal.aborted && !["done", "failed", "cancelled", "interrupted"].includes(job.status)) {
        await wait(POLL_MS);
        if (ctl.signal.aborted) break;
        try {
          job = await api.designs.exportJob(job.id, ctl.signal);
          lost = 0;
          const p = job.progress;
          setLine(`${label}${p && p.total > 1 ? ` (${Math.min(p.done + 1, p.total)} of ${p.total})` : ""}${p?.current ? `: ${p.current}` : ""}`);
        } catch (e) {
          if (ctl.signal.aborted) break;
          if (++lost >= LOST_AFTER) throw e;
        }
      }
      if (ctl.signal.aborted) { toast(`${label} stopped.`); return; }
      if (job.status === "done" && job.result?.name) {
        const link = document.createElement("a");
        link.href = api.designs.exportFileUrl(job.id);
        link.download = job.result.name;
        document.body.appendChild(link);
        link.click();
        link.remove();
      } else if (job.status === "cancelled") toast(`${label} stopped.`);
      else {
        const again = job.result?.kind === "picture_too_big" && offer ? { label: offer.label, onClick: () => void go(designId, offer.spec, offer.label) } : undefined;
        toast.problem(`${label} failed: ${job.error ?? "the studio stopped before it was done."}`, again);
      }
    } catch (e) {
      toast.problem(`${label} failed: ${e instanceof ApiError || e instanceof Error ? e.message : "the studio did not answer."}`);
    } finally { busy.current = false; stop.current = null; setLine(null); }
  }, [toast]);

  const status = line === null ? null : (
    <span className="design-export" role="status" aria-label="Download in progress">
      {line}
      <button type="button" className="btn btn-sm" onClick={() => stop.current?.()}>Cancel</button>
    </span>
  );
  return { run, status };
}
