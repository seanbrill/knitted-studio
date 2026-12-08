// Cut out (December plan, phase 11a): a picture's background taken away, kept as a new file
// beside it, made from it, with the original left as it is. Node only (sharp).
//
// knitted's own way needs no model: the background is the colour all round the edges, and what
// of it is joined to the edges is taken away, softly where it meets the subject. It is for
// pictures on a plain background, like a character's references and a made pose asked for on
// one. A busy background needs a model that knows what the subject is: `segment` gives its mask
// (the cut-out tool on this computer), and without one a busy picture is refused in words.
//
// Then, as asked: the edge smoothed, a sticker outline round it, and a soft shadow under it.

import sharp, { type OverlayOptions } from "sharp";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NotFoundError, ValidationError, type Store } from "./store.ts";
import { getYarn, importYarn, uploadTempPath, yarnPath, type ImportResult } from "./yarn.ts";

export interface CutOptions {
  /** Smooth the edge, a little softer: for fur, fuzz and hair. */
  edges?: boolean;
  /** A soft shadow under it, as if it stands on the page. */
  shadow?: boolean;
  /** A sticker outline round it. */
  outline?: "none" | "thin" | "thick";
  /** The outline's colour, as #rrggbb. White if left out. */
  outlineColor?: string;
  name?: string;
  folder?: string;
  actor?: "human" | "model";
}

/** A mask of what to keep (255) from a picture's pixels, from a model that knows the subject. */
export type Segmenter = (rgb: Buffer, width: number, height: number) => Promise<Uint8Array>;

const MAX_SIDE = 4096;

/**
 * What of a picture is plain background, by the colour all round its edges: the mask of what to
 * keep, whether the edges are plain enough to say, and the background's colour. See-through
 * pixels count as background.
 */
export function plainMask(rgba: Uint8Array, w: number, h: number): { mask: Uint8Array; plain: boolean; background: string; share: number } {
  const at = (i: number) => [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2], rgba[i * 4 + 3]];
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
  // The edge's colour: the most common, in steps of 16 a channel, then its mean.
  const bins = new Map<number, number[]>();
  for (const i of border) {
    const [r, g, b, a] = at(i);
    if (a < 16) continue;
    const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    (bins.get(k) ?? bins.set(k, []).get(k)!).push(i);
  }
  let top: number[] = [];
  for (const v of bins.values()) if (v.length > top.length) top = v;
  const bg = [0, 0, 0];
  for (const i of top) { const p = at(i); bg[0] += p[0]; bg[1] += p[1]; bg[2] += p[2]; }
  if (top.length) for (let c = 0; c < 3; c++) bg[c] /= top.length;
  const dist = (i: number) => { const [r, g, b, a] = at(i); return a < 16 ? 0 : Math.hypot(r - bg[0], g - bg[1], b - bg[2]); };
  const LOW = 28, HIGH = 64;
  const near = border.filter((i) => dist(i) < HIGH).length;
  const share = near / border.length;
  const plain = share >= 0.9;
  // What of the background is joined to the edges, filled from every edge pixel near its colour.
  const mask = new Uint8Array(w * h).fill(255);
  const seen = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0, tail = 0;
  for (const i of border) if (!seen[i] && dist(i) < HIGH) { seen[i] = 1; queue[tail++] = i; }
  while (head < tail) {
    const i = queue[head++];
    const d = dist(i);
    mask[i] = d <= LOW ? 0 : Math.round(((d - LOW) / (HIGH - LOW)) * 255);
    if (d > LOW) continue; // the soft edge: kept in part, and not gone past
    const x = i % w, y = (i / w) | 0;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
      if (j < 0 || seen[j]) continue;
      seen[j] = 1;
      if (dist(j) < HIGH) queue[tail++] = j;
    }
  }
  const hex = `#${bg.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
  return { mask, plain, background: top.length ? hex : "see-through", share };
}

/** The picture with what the mask takes away gone, and an outline and shadow as asked: a PNG. */
export async function cutWithMask(rgb: Buffer, w: number, h: number, mask: Uint8Array, o: CutOptions = {}): Promise<{ png: Buffer; width: number; height: number; empty: boolean }> {
  let alpha: Buffer = Buffer.from(mask);
  if (o.edges) alpha = await sharp(alpha, { raw: { width: w, height: h, channels: 1 } }).blur(0.8).extractChannel(0).raw().toBuffer();
  let kept = 0, minX = w, minY = h, maxX = -1, maxY = -1;
  for (let i = 0; i < w * h; i++) if (alpha[i] > 127) { kept++; const x = i % w, y = (i / w) | 0; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const cut = await sharp(rgb, { raw: { width: w, height: h, channels: 3 } }).joinChannel(alpha, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer();
  if (!kept) return { png: cut, width: w, height: h, empty: true };
  const side = Math.min(w, h);
  const r = o.outline === "thick" ? Math.max(3, Math.round(side * 0.025)) : o.outline === "thin" ? Math.max(2, Math.round(side * 0.012)) : 0;
  const subjectH = maxY - minY + 1, subjectW = maxX - minX + 1;
  const shadowH = o.shadow ? Math.max(4, Math.round(subjectH * 0.07)) : 0;
  // Room round it, so neither the outline nor the shadow is cut off at the edge.
  const pad = Math.ceil(r * 1.3) + 2, padBottom = Math.max(pad, o.shadow ? Math.round(shadowH * 0.9) : 0);
  const W = w + 2 * pad, H = h + pad + padBottom;
  const layers: OverlayOptions[] = [];
  if (o.shadow) {
    const ew = Math.round(subjectW * 0.8), eh = shadowH;
    const blur = Math.max(2, Math.round(eh / 2));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ew + 4 * blur}" height="${eh + 4 * blur}"><ellipse cx="${ew / 2 + 2 * blur}" cy="${eh / 2 + 2 * blur}" rx="${ew / 2}" ry="${eh / 2}" fill="#000" fill-opacity=".28"/></svg>`;
    const shadow = await sharp(Buffer.from(svg)).blur(blur).png().toBuffer();
    layers.push({ input: shadow, left: Math.round(pad + minX + subjectW / 2 - (ew / 2 + 2 * blur)), top: Math.round(pad + maxY - eh / 2 - 2 * blur + eh * 0.25) });
  }
  if (r) {
    // The outline: the mask grown by r, rounded, in its colour, under the picture.
    // Padded by hand: sharp's extend with a colour gives back three channels, not one.
    const padded = Buffer.alloc(W * H);
    for (let y = 0; y < h; y++) alpha.copy(padded, (y + pad) * W + pad, y * w, y * w + w);
    // Blurred by r, a straight edge falls to about 40 of 255 at r out: cut there, softly, and the
    // outline is r wide all round, with round corners.
    const grown = await sharp(padded, { raw: { width: W, height: H, channels: 1 } }).blur(r).extractChannel(0).raw().toBuffer();
    const solid = Buffer.alloc(W * H);
    for (let i = 0; i < solid.length; i++) solid[i] = grown[i] <= 30 ? 0 : Math.min(255, Math.round((grown[i] - 30) * 12.75));
    const hex = /^#[0-9a-f]{6}$/i.test(o.outlineColor ?? "") ? o.outlineColor! : "#ffffff";
    const [cr, cg, cb] = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));
    const sticker = await sharp({ create: { width: W, height: H, channels: 3, background: { r: cr, g: cg, b: cb } } }).joinChannel(solid, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
    layers.push({ input: sticker, left: 0, top: 0 });
  }
  if (!layers.length) return { png: cut, width: w, height: h, empty: false };
  layers.push({ input: cut, left: pad, top: pad });
  const png = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toBuffer();
  return { png, width: W, height: H, empty: false };
}

/** A picture's pixels as RGB and RGBA, turned upright, no bigger than MAX_SIDE. */
export async function picturePixels(file: string | Buffer): Promise<{ rgb: Buffer; rgba: Buffer; width: number; height: number }> {
  const img = sharp(file).rotate().resize(MAX_SIDE, MAX_SIDE, { fit: "inside", withoutEnlargement: true });
  const { data: rgba, info } = await img.clone().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const rgb = Buffer.alloc(info.width * info.height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) { rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2]; }
  return { rgb, rgba, width: info.width, height: info.height };
}

const BUSY = "Its background is not one plain colour all round, so knitted cannot tell it from the subject on its own. Cutting out a busy background needs the cut-out tool on this computer, which is not set up yet. For a made picture, ask for a see-through or plain background instead.";

/** A picture's background cut out, as a PNG, with words on how. Throws in words when it cannot be. */
export async function cutOutPicture(file: string | Buffer, o: CutOptions = {}, segment?: Segmenter): Promise<{ png: Buffer; width: number; height: number; how: string }> {
  const { rgb, rgba, width, height } = await picturePixels(file);
  let mask: Uint8Array, how: string;
  const plain = plainMask(rgba, width, height);
  if (plain.plain) { mask = plain.mask; how = plain.background === "see-through" ? "Its background was already see-through." : `Its plain ${plain.background} background was taken away.`; }
  else if (segment) { mask = await segment(rgb, width, height); how = "The cut-out tool found the subject."; }
  else throw new ValidationError(BUSY);
  const out = await cutWithMask(rgb, width, height, mask, o);
  if (out.empty) throw new ValidationError("Nothing was left once the background was taken away: the whole picture is the background's colour.");
  return { png: out.png, width: out.width, height: out.height, how };
}

/** Cut out a picture in Yarn, kept as a new file beside it, made from it. The original stays as it is. */
export async function cutOutYarn(store: Store, yarnId: string, o: CutOptions = {}, segment?: Segmenter): Promise<ImportResult & { how: string }> {
  const src = getYarn(store, yarnId);
  if (src.deletedAt) throw new NotFoundError(`${src.name} is not in Yarn any more.`);
  if (src.kind !== "image") throw new ValidationError(`Only a picture can be cut out, and ${src.name} is not one.`);
  if (src.mime === "image/svg+xml") throw new ValidationError(`${src.name} is a drawing: its background is already see-through where nothing is drawn. Change its parts with edit_svg instead.`);
  const r = await cutOutPicture(yarnPath(store, src), o, segment);
  const tmp = uploadTempPath(store, src.projectId);
  await mkdir(join(tmp, ".."), { recursive: true });
  await writeFile(tmp, r.png);
  const name = (o.name?.trim() || `${src.name}, cut out`).slice(0, 120);
  const res = await importYarn(store, src.projectId, tmp, `${name}.png`, {
    name, tags: src.tags, folder: o.folder ?? (src.folder || undefined), shelf: src.shelf, actor: o.actor ?? "human",
    made: { by: "knitted", tool: "cut out", from: [{ id: src.id, name: src.name }], at: new Date().toISOString() },
  });
  return { ...res, how: r.how };
}
