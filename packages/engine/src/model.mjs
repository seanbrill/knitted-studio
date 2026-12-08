// A 3D model in Yarn (December plan, phase 11b), drawn by knitted's own 3D runtime: from the
// front, the side, the back or three-quarter, on a see-through background. The pictures are its
// thumbnail in Yarn, what a model looks at, and what a made model is checked against its
// character's pictures with. Drawn as a scene of one object, in the page a knit uses.

import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { activeSwatch, getYarn, setYarnThumb } from "@knitted/core/node";
import { pageFor } from "@knitted/render";
import { openRenderer } from "./renderer.mjs";
import { renderContext } from "./runner.mjs";

/** Which way the model is turned, and the camera, for each view. Its front faces the camera at 0. */
export const MODEL_VIEWS = {
  front: { turn: 0, camera: "front" },
  side: { turn: 90, camera: "front" },
  back: { turn: 180, camera: "front" },
  "three-quarter": { turn: 0, camera: "three-quarter" },
};

/** The scene a view is drawn as: the model alone, filling the frame, lit as a product shot. */
export function modelScene(yarnId, view, { pose } = {}) {
  const v = MODEL_VIEWS[view];
  if (!v) throw new Error(`A model is drawn from ${Object.keys(MODEL_VIEWS).join(", ")}.`);
  const object = { id: "model", name: "Model", shape: { model: `yarn:${yarnId}` }, size: 0.8, turn: [0, v.turn, 0] };
  if (pose) object.pose = pose;
  return { camera: { preset: v.camera, frame: "fit" }, look: { light: "studio", background: "transparent", floor: "none" }, objects: [object], animate: [] };
}

/**
 * @param {string} yarnId a model in Yarn
 * @param {{ views?: string[], size?: number, pose?: any, renderer?: any }} [o]
 * @returns {Promise<{ views: { view: string, png: Buffer }[], problems: string[], triangles: number }>}
 */
export async function viewModel(store, yarnId, { views = ["front", "side", "back"], size = 768, pose, renderer: injected } = {}) {
  const y = getYarn(store, yarnId);
  if (y.kind !== "model") throw new Error(`${y.name} is not a 3D model.`);
  const W = Math.round(size / 2) * 2;
  const swatch = activeSwatch(store, y.projectId);
  const dir = join(store.paths.projectDir(y.projectId), ".pages");
  await mkdir(dir, { recursive: true });
  const renderer = injected ?? (await openRenderer());
  const out = [];
  let problems = [], triangles = 0;
  try {
    for (const view of views) {
      const part = { id: `model-${y.id}-${view}`, kind: "scene", name: y.name, version: 1, aspect: 1, slots: [], projectId: y.projectId, scene: modelScene(y.id, view, { pose }) };
      const pattern = {
        id: part.id, projectId: y.projectId, name: y.name, version: 1, updatedAt: y.updatedAt, durationMs: 1,
        size: { name: "Model", w: W, h: W },
        stitches: [{ id: "scene", kind: "part", slot: "scene", x: 0, y: 0, w: 1, h: 1, locked: false, partId: part.id, partVersion: 1, overrides: {}, partSlots: [] }],
      };
      const ctx = { ...renderContext(store, y.projectId, pattern, swatch, [y], { [y.id]: y }), part: (id) => (id === part.id ? part : undefined), sceneStill: false };
      const file = join(dir, `${part.id}-${randomUUID()}.html`);
      await writeFile(file, pageFor(pattern, ctx), "utf8");
      const page = await renderer.newPage({ width: W, height: W, scale: 1 });
      try {
        await page.goto(pathToFileURL(file).href);
        await page.evaluate(() => window.__stage.ready());
        const m = await page.evaluate(() => { const s = window.__scenes?.[0]; if (!s) return null; const r = s.measure(0); return { triangles: r.triangles, problems: r.problems }; });
        if (!m) throw new Error(`${y.name} could not be drawn: knitted's 3D runtime did not start in its browser.`);
        triangles = m.triangles; problems = m.problems;
        out.push({ view, png: await page.screenshot({ type: "png", omitBackground: true }) });
      } finally {
        await page.close();
        await rm(file, { force: true });
      }
    }
  } finally {
    if (!injected) await renderer.close();
  }
  return { views: out, problems, triangles };
}

/** Pictures side by side on a plain light background, each labelled: what a person or a model looks at. */
export async function modelSheet(views, { tile = 360, background = "#eeeeee" } = {}) {
  const gap = 12, label = 28;
  const tiles = await Promise.all(views.map(async (v, i) => ({ input: await sharp(v.png).resize(tile, tile, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer(), left: i * (tile + gap), top: label })));
  const words = views.map((v, i) => ({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${tile}" height="${label}"><text x="6" y="20" font-family="Helvetica, Arial, sans-serif" font-size="16" fill="#333">${v.view}</text></svg>`), left: i * (tile + gap), top: 0 }));
  return sharp({ create: { width: views.length * tile + (views.length - 1) * gap, height: tile + label, channels: 3, background } }).composite([...tiles, ...words]).png().toBuffer();
}

/** One view flattened onto a plain background, for a check that compares it with pictures. */
export const flatView = (png, background = "#eeeeee") => sharp(png).flatten({ background }).png().toBuffer();

/**
 * A model's picture in Yarn, drawn from three-quarter. Kept as its thumbnail; a model that
 * cannot be drawn keeps none, and says why once.
 */
export async function drawModelThumb(store, yarnId, { renderer } = {}) {
  const { views, problems } = await viewModel(store, yarnId, { views: ["three-quarter"], size: 640, renderer });
  if (problems.length) throw new Error(problems.join(" "));
  return setYarnThumb(store, yarnId, views[0].png);
}
