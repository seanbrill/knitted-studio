// A picture traced into a drawing (December plan, phase 10b): a flat logo, a sketch, a mascot
// pose made by a provider, made into clean SVG that stays sharp and can be changed by its parts.
// imagetracerjs (public domain) finds the shapes; the colours come first, from sharp's own
// quantiser (libimagequant) or the brand's Swatch, so the layers are few and clean. See-through
// pixels are kept apart and left out, and specks too small to see are dropped. Then it is saved
// as any drawing is (core's saveDrawing): ids, roles, optimised, checked, drawn back.

import sharp from "sharp";
import ImageTracer from "imagetracerjs";
import { COLOR_ROLES, LIBRARY_ID, colorFor } from "@knitted/core";
import { ValidationError, activeSwatch, getYarn, saveDrawing, yarnPath } from "@knitted/core/node";

const SIDE = { low: 256, medium: 512, high: 1024 };
const FIT = { low: 2, medium: 1, high: 0.5 };
const OMIT = { low: 24, medium: 12, high: 6 };
const SPECK = { low: 0.001, medium: 0.0003, high: 0.0001 };
const n2 = (v) => String(Math.round(v * 100) / 100);
const hexOf = (c) => "#" + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
const rgbOf = (h) => ({ r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16), a: 255 });

/** The area a traced path encloses, near enough to tell a speck from a shape. */
function areaOf(seg) {
  let a = 0;
  for (const s of seg) a += s.x1 * (s.type === "L" ? s.y2 : s.y3) - (s.type === "L" ? s.x2 : s.x3) * s.y1;
  return Math.abs(a / 2);
}

/** The SVG of a picture's shapes, in its own few colours or the brand's. */
export async function traceMarkup(file, { colors = 6, detail = "medium", brand = null } = {}) {
  const side = SIDE[detail];
  if (!side) throw new ValidationError("detail is low, medium or high.");
  const base = sharp(file).rotate().resize(side, side, { fit: "inside" }).ensureAlpha();
  let raw;
  if (brand) raw = await base.clone().raw().toBuffer({ resolveWithObject: true });
  else {
    const n = Math.round(Number(colors));
    if (!(n >= 2 && n <= 16)) throw new ValidationError("colors is how many, 2 to 16, or \"brand\" for the brand's own.");
    // See-through takes a colour of the palette: one more is asked for, so n are seen.
    const seeThrough = ((await base.clone().stats()).channels[3]?.min ?? 255) < 128;
    raw = await sharp(await base.clone().png({ palette: true, colours: Math.min(256, n + (seeThrough ? 1 : 0)), dither: 0 }).toBuffer()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  }
  const { data, info } = raw;
  const px = new Uint8ClampedArray(data);
  // See-through is one colour of its own, left out at the end.
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] < 128) { px[i] = px[i + 1] = px[i + 2] = 0; px[i + 3] = 0; } else px[i + 3] = 255;
  let pal;
  if (brand) pal = [{ r: 0, g: 0, b: 0, a: 0 }, ...brand.map(rgbOf)];
  else {
    const seen = new Set();
    for (let i = 0; i < px.length; i += 4) seen.add(((px[i] << 24) | (px[i + 1] << 16) | (px[i + 2] << 8) | px[i + 3]) >>> 0);
    pal = [...seen].map((k) => ({ r: (k >>> 24) & 255, g: (k >>> 16) & 255, b: (k >>> 8) & 255, a: k & 255 }));
  }
  const td = ImageTracer.imagedataToTracedata({ width: info.width, height: info.height, data: px }, {
    pal, numberofcolors: pal.length, colorquantcycles: 1, colorsampling: 0, ltres: FIT[detail], qtres: FIT[detail], pathomit: OMIT[detail], roundcoords: 2, blurradius: 0, linefilter: true,
  });
  const speck = info.width * info.height * SPECK[detail];
  const layers = [];
  td.layers.forEach((layer, li) => {
    const c = td.palette[li];
    if (c.a < 128) return;
    let area = 0;
    const parts = [];
    for (const p of layer) {
      if (p.isholepath) continue;
      const a = areaOf(p.segments);
      if (a < speck) continue;
      area += a;
      parts.push([p, ...p.holechildren.map((h) => layer[h])].map((q) => q.segments.map((g, i) => (i === 0 ? `M${n2(g.x1)} ${n2(g.y1)}` : "") + (g.type === "L" ? `L${n2(g.x2)} ${n2(g.y2)}` : `Q${n2(g.x2)} ${n2(g.y2)} ${n2(g.x3)} ${n2(g.y3)}`)).join("") + "Z").join(""));
    }
    if (parts.length) layers.push({ hex: hexOf(c), d: parts.join(""), area });
  });
  if (!layers.length) throw new ValidationError("Nothing was found to trace: the picture may be see-through, or one flat colour.");
  // The biggest colour at the back; a hairline of each colour's own closes the seams between them.
  layers.sort((a, b) => b.area - a.area);
  const seam = n2(side / 512);
  const body = layers.map((l, i) => `<path id="color_${i + 1}" d="${l.d}" fill="${l.hex}" stroke="${l.hex}" stroke-width="${seam}" stroke-linejoin="round"/>`).join("");
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${info.width} ${info.height}">${body}</svg>`, colors: layers.length };
}

/**
 * Trace a picture in Yarn into a drawing kept beside it, from it. colors: how many (2 to 16), or
 * "brand", which snaps every colour to the brand's own and draws it in their roles.
 */
export async function traceToSvg(store, yarnId, o = {}) {
  const y = getYarn(store, yarnId);
  if (y.deletedAt) throw new ValidationError(`${y.name} was deleted.`);
  if (y.kind !== "image") throw new ValidationError(`${y.name} is not a picture: only a picture is traced.`);
  if (y.mime === "image/svg+xml") throw new ValidationError(`${y.name} is a drawing already: change it with edit_svg.`);
  const projectId = o.projectId ?? y.projectId;
  const brand = o.colors === "brand";
  if (brand && projectId === LIBRARY_ID) throw new ValidationError("A picture in the Library is traced in its own colours: the brand's are a project's. Give projectId to trace it into that project.");
  const sw = brand ? activeSwatch(store, projectId) : null;
  const brandHex = sw ? [...new Set(COLOR_ROLES.map((r) => colorFor(sw, r).toLowerCase()))] : null;
  const detail = o.detail ?? "medium";
  const { svg, colors } = await traceMarkup(yarnPath(store, y), { colors: o.colors ?? 6, detail, brand: brandHex });
  const kb = Math.round(Buffer.byteLength(svg) / 1024);
  if (kb > 400) throw new ValidationError(`Traced at ${detail} detail it is ${kb} KB, more than a drawing keeps (400 KB). Trace it at ${detail === "high" ? "medium" : "low"} detail, or with fewer colours.`);
  const r = await saveDrawing(store, projectId, {
    svg, roles: brand, name: o.name ?? `${y.name}, traced`, folder: o.folder ?? (y.projectId === projectId ? y.folder || undefined : undefined),
    from: [y.id], prompt: `Traced from ${y.name}: ${brand ? "the brand's colours" : `${colors} colours`}, ${detail} detail`, tags: ["traced"], actor: o.actor ?? "model",
  });
  return { ...r, traced: { colors, detail } };
}
