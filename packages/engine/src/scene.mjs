// A 3D scene Part looked at on its own, the way a model checks its work: pictures at its start,
// middle and end, and the runtime's measurements at moments across it (where each object is on
// the frame, which way it faces, its box in the scene), which core's sceneChecks puts in words.
// Drawn by the same page and runtime a knit uses.

import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { sceneDuration } from "@knitted/core";
import { activeSwatch, getPart, listYarn } from "@knitted/core/node";
import { pageFor } from "@knitted/render";
import { openRenderer } from "./renderer.mjs";
import { renderContext } from "./runner.mjs";

/**
 * @param {string} partId a scene Part
 * @param {{ projectId?: string, overrides?: Record<string, string>, width?: number, samples?: number, pictures?: boolean, renderer?: any }} [o]
 *   projectId: whose brand a library scene is drawn in. overrides: its slots filled. pictures: false
 *   measures only (for a model that reads words).
 * @returns {Promise<{ picture: Buffer | null, moments: number[], samples: any[], triangles: number, problems: string[], width: number, height: number, lengthMs: number }>}
 */
export async function viewScene(store, partId, { projectId, overrides = {}, width = 1080, samples = 25, pictures = true, renderer: injected } = {}) {
  const part = getPart(store, partId);
  if (part.kind !== "scene" || !part.scene) throw new Error(`${part.name} is not a 3D scene.`);
  const home = part.projectId ?? projectId;
  if (!home) throw new Error("Say which project's brand to draw this library scene in.");
  const W = Math.round(width / 2) * 2, H = Math.round(W / part.aspect / 2) * 2;
  const end = sceneDuration(part.scene);
  const pattern = {
    id: `scene-${part.id}`, projectId: home, name: part.name, version: part.version, updatedAt: part.updatedAt, durationMs: Math.max(end, 1),
    size: { name: "Scene", w: W, h: H },
    stitches: [{ id: "scene", kind: "part", slot: "scene", x: 0, y: 0, w: 1, h: 1, locked: false, partId: part.id, partVersion: part.version, overrides, partSlots: part.slots }],
  };
  const swatch = activeSwatch(store, home);
  const yarn = listYarn(store, home);
  const ctx = renderContext(store, home, pattern, swatch, yarn, Object.fromEntries(yarn.map((y) => [y.id, y])));
  const dir = join(store.paths.projectDir(home), ".pages");
  await mkdir(dir, { recursive: true });
  const file = join(dir, `scene-${part.id}-${randomUUID()}.html`);
  await writeFile(file, pageFor(pattern, ctx), "utf8");
  const renderer = injected ?? (await openRenderer());
  const page = await renderer.newPage({ width: W, height: H, scale: 1 });
  try {
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(() => window.__stage.ready());
    const times = end > 0 ? Array.from({ length: Math.max(2, samples) }, (_, i) => Math.round((end * i) / (Math.max(2, samples) - 1))) : [0];
    const measured = await page.evaluate((times) => {
      const s = window.__scenes?.[0];
      if (!s) return null;
      const all = times.map((ms) => ({ ms, ...s.measure(ms) }));
      return { samples: all.map(({ ms, objects }) => ({ ms, objects })), triangles: all[0]?.triangles ?? 0, problems: all.at(-1)?.problems ?? [] };
    }, times);
    if (!measured) throw new Error(`${part.name} could not be drawn: knitted's 3D runtime did not start in its browser.`);
    const moments = [...new Set([0, Math.round(end / 2), end])];
    let picture = null;
    if (pictures) {
      const shots = [];
      for (const t of moments) {
        await page.evaluate((t) => window.__stage.seek(t), t);
        shots.push(await page.screenshot({ type: "png" }));
      }
      // Side by side, each 480 high, with a gap: start, middle, end.
      const h = 480, w = Math.round((W / H) * h), gap = 12;
      const tiles = await Promise.all(shots.map(async (png, i) => ({ input: await sharp(png).resize(w, h).toBuffer(), left: i * (w + gap), top: 0 })));
      picture = await sharp({ create: { width: shots.length * w + (shots.length - 1) * gap, height: h, channels: 3, background: "#7f7f7f" } }).composite(tiles).png().toBuffer();
    }
    return { picture, moments, samples: measured.samples, triangles: measured.triangles, problems: measured.problems, width: W, height: H, lengthMs: end };
  } finally {
    await page.close();
    await rm(file, { force: true });
    if (!injected) await renderer.close();
  }
}
