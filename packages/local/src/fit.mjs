// Which models run well on this computer, which run slowly, and which are too big.
//
// A model fits a place (the graphics card, or the processor) when what it needs at a context
// is at most three quarters of what a model may use there: Fred's "comfortable". knitted needs
// 16K tokens of context and prefers 32K, since the design tools and the guide take about 8K
// before a word of the conversation. Places are tried best first; a model is never split
// between the card and the processor.

export const MIN_CONTEXT = 16_384;
export const GOOD_CONTEXT = 32_768;
const COMFORT = 0.75;

/** What a model needs at a context: the entry for it, or the next larger one listed. */
export function needAt(model, context) {
  const sorted = [...model.needs].sort((a, b) => a.context - b.context);
  return (sorted.find((n) => n.context >= context) ?? sorted.at(-1)).bytes;
}
/** The most of a model this computer has room for, on its best place. */
export const roomFor = (c) => Math.floor(Math.max(c.usable.gpu, c.usable.cpu) * COMFORT);

/**
 * Where and how a model runs here: on the card ("gpu") or the processor ("cpu"), at 32K when it
 * fits and 16K when only that does. `group` sorts the wizard: "well" on a card, "slowly" on the
 * processor alone, "big" when it fits nowhere, with what it needs and the room there is.
 * @returns {{ group: "well" | "slowly" | "big", where: "gpu" | "cpu" | null, context: number | null, need: number, room: number }}
 */
export function fitModel(model, c) {
  /** @type {{ where: "gpu" | "cpu", room: number }[]} */
  const places = [];
  if (c.gpu && c.usable.gpu > 0) places.push({ where: "gpu", room: Math.floor(c.usable.gpu * COMFORT) });
  places.push({ where: "cpu", room: Math.floor(c.usable.cpu * COMFORT) });
  for (const p of places) {
    for (const context of [GOOD_CONTEXT, MIN_CONTEXT]) {
      const need = needAt(model, context);
      if (need <= p.room) return { group: p.where === "gpu" ? "well" : "slowly", where: p.where, context, need, room: p.room };
    }
  }
  return { group: "big", where: null, context: null, need: needAt(model, MIN_CONTEXT), room: roomFor(c) };
}

const ORDER = { good: 3, okay: 2, weak: 1 };
/** The work a model can be asked for, and the trial's families each needs. */
export const USES = {
  small: ["captions", "brief", "patterns"],
  pages: ["captions", "brief", "patterns", "pages"],
  everything: ["captions", "brief", "patterns", "pages", "sites"],
};
/**
 * The models grouped as the wizard shows them, the smallest first in each, and the one
 * recommended: the smallest that runs well here and the trial rated Good at every family
 * `use` needs. When none is Good at all of them, the one that runs here and scores best. Before
 * the trial has scored any of them, none: Recommended is said only when it was measured.
 */
export function pickModels(models, c, use = "small") {
  const families = USES[use] ?? USES.small;
  const rows = models.filter((m) => (m.kind ?? "chat") === "chat").map((m) => ({ model: m, fit: fitModel(m, c) })).sort((a, b) => a.model.weights.bytes - b.model.weights.bytes);
  const score = (m) => families.reduce((n, f) => n + (ORDER[m.knitted?.scores?.[f]] ?? 0), 0);
  const runs = rows.filter((r) => r.fit.group !== "big");
  const best = runs.find((r) => r.fit.group === "well" && families.every((f) => m(r).knitted?.scores?.[f] === "good"))
    ?? [...runs].filter((r) => score(r.model) > 0).sort((a, b) => (a.fit.group === b.fit.group ? 0 : a.fit.group === "well" ? -1 : 1) || score(b.model) - score(a.model))[0];
  return { well: rows.filter((r) => r.fit.group === "well"), slowly: rows.filter((r) => r.fit.group === "slowly"), big: rows.filter((r) => r.fit.group === "big"), recommended: best?.model.id ?? null };
}
const m = (r) => r.model;
