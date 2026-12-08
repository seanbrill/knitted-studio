import type { ImportResult, Store } from "@knitted/core/node";

/**
 * A 3D model just added to Yarn gets its picture, drawn by the engine (it has the browser). The
 * engine is loaded only for a model. One that cannot be drawn keeps its box icon, and says why.
 */
export async function withModelThumb(s: Store, r: ImportResult): Promise<ImportResult> {
  if (r.yarn.kind !== "model" || r.yarn.meta.thumb) return r;
  try {
    const { drawModelThumb } = await import("@knitted/engine");
    return { ...r, yarn: await drawModelThumb(s, r.yarn.id) };
  } catch (e) {
    return { ...r, yarn: { ...r.yarn, meta: { ...r.yarn.meta, warnings: [...(r.yarn.meta.warnings ?? []), `It could not be drawn: ${String((e as Error)?.message ?? e).slice(0, 200)}`] } } };
  }
}
