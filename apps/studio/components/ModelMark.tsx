"use client";

// Where a model works, on any card in the studio: the thing outlined in the model's colour, with
// who it is and what it is doing. Following it, the one it is on now is brought into view.

import { useEffect, useRef, type CSSProperties } from "react";
import { modelColor, type Mark } from "@/lib/agent";
import { useFollow } from "@/lib/follow";

/**
 * Inside a card that is position: relative. `lead`: the one the model is on now, of those marked.
 * `scroll`: false where the view brings it in its own way (a design sheet glides to it).
 */
export function ModelMark({ mark, lead = false, scroll = true }: { mark?: Mark | null; lead?: boolean; scroll?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  // Only the model followed moves the view: another at work beside it is outlined, and left there.
  const following = useFollow((f) => f.on && (!f.who || f.who === mark?.by));
  useEffect(() => {
    if (!mark || !lead || !following || !scroll) return;
    ref.current?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }, [mark?.at, lead, following, scroll]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!mark) return null;
  return (
    <span ref={ref} aria-hidden className="model-on" data-testid="model-on" data-running={mark.running || undefined} data-model={mark.by}
      style={{ "--model": modelColor(mark.color) } as CSSProperties}>
      <span className="model-tag model-on-tag">
        {mark.running && <span className="working model-tag-dot" />}
        <strong>{mark.who}</strong>
        <span className="model-tag-what">{mark.what}</span>
      </span>
    </span>
  );
}
