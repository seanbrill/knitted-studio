// What the fixture is made of: words, code frames and photos, all from a seed.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";

const WORDS = "amber harbor linen ember quartz meadow copper lantern willow tidal velvet orchard granite saffron ribbon monsoon cedar pebble thistle juniper marble drift fennel canvas bramble cobalt dune echo fable glacier hollow indigo jasmine kelp lumen mosaic nectar opal prairie quill russet slate timber umber vista wander yonder zephyr".split(" ");

export const words = (r, n) => Array.from({ length: n }, () => r.pick(WORDS)).join(" ");
export const sentence = (r, n = r.int(5, 12)) => { const s = words(r, n); return s[0].toUpperCase() + s.slice(1) + "."; };
const title = (r, n = r.int(2, 4)) => words(r, n).replace(/\b\w/g, (c) => c.toUpperCase());
export { title };

/**
 * One code frame's HTML and CSS, as long as asked (bytes, to within one card): a page of cards, each with
 * a picture from Yarn, a heading and words, styled by rules that are all used. No script, nothing from the web.
 */
export function codeFrame(r, { htmlBytes, cssBytes, yarn }) {
  const uid = r.int(100, 999);
  let css = `.pg${uid}{font-family:var(--font-body);color:var(--color-text);background:var(--color-background);padding:48px}.pg${uid} h2{font-family:var(--font-display);margin:0 0 12px}\n`;
  let i = 0;
  while (css.length < cssBytes) {
    const n = i++;
    css += `.pg${uid} .k${n}{display:flex;gap:${r.int(4, 32)}px;padding:${r.int(8, 40)}px;border-radius:${r.int(0, 24)}px;background:hsl(${r.int(0, 359)} ${r.int(10, 60)}% ${r.int(85, 97)}%);border:1px solid hsl(${r.int(0, 359)} 20% ${r.int(60, 85)}%);margin:0 0 ${r.int(8, 28)}px}\n.pg${uid} .k${n} h3{font-size:${r.int(16, 30)}px;letter-spacing:${(r.next() * 0.04).toFixed(3)}em;margin:0}\n.pg${uid} .k${n} p{font-size:${r.int(13, 18)}px;line-height:1.${r.int(3, 7)};margin:0;max-width:${r.int(320, 720)}px}\n`;
  }
  const classes = Math.max(1, i);
  let html = `<main class="pg${uid}"><h2>${title(r)}</h2>\n`;
  let card = 0;
  while (html.length < htmlBytes) {
    const pic = yarn.length ? r.pick(yarn) : null;
    html += `<article class="k${card % classes}">${pic ? `<img src="yarn:${pic}" alt="" width="96" height="96" style="object-fit:cover;border-radius:8px">` : ""}<div><h3>${title(r)}</h3><p>${sentence(r, r.int(14, 30))}</p><p>${sentence(r, r.int(8, 20))}</p></div></article>\n`;
    card++;
  }
  html += `</main>`;
  return { html, css };
}

/** A photo: a gradient with noise, 3,000 to 4,000 px on its long side, between 1 and 3 MB as a JPEG. */
export async function photo(r) {
  const long = r.int(3000, 4000), short = r.int(2400, 3000);
  const [w, h] = r.chance(0.5) ? [long, short] : [short, long];
  const target = r.int(1_300_000, 2_700_000);
  const hue = () => ({ r: r.int(20, 235), g: r.int(20, 235), b: r.int(20, 235) });
  const [a, b, c] = [hue(), hue(), hue()];
  const angle = r.next() * Math.PI;
  const dx = Math.cos(angle), dy = Math.sin(angle);
  const px = Buffer.allocUnsafe(w * h * 3);
  let s = (r.int(1, 2 ** 31 - 1) | 1) >>> 0;
  const amp = r.int(10, 26);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = ((x / w - 0.5) * dx + (y / h - 0.5) * dy) + 0.5;
      const m = t < 0.5 ? t * 2 : (t - 0.5) * 2, from = t < 0.5 ? a : b, to = t < 0.5 ? b : c;
      s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
      const n = ((s & 0xff) - 128) * amp / 128;
      const o = (y * w + x) * 3;
      px[o] = clamp(from.r + (to.r - from.r) * m + n);
      px[o + 1] = clamp(from.g + (to.g - from.g) * m + n);
      px[o + 2] = clamp(from.b + (to.b - from.b) * m + n);
    }
  }
  // Quality is searched, not chosen: the same noise at a lower quality is a smaller file, and the target is a size.
  let lo = 40, hi = 95, best = null;
  for (let step = 0; step < 5; step++) {
    const q = Math.round((lo + hi) / 2);
    const out = await sharp(px, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: q, chromaSubsampling: "4:4:4" }).toBuffer();
    best = out;
    if (out.length > target) hi = q - 1; else lo = q + 1;
  }
  return { data: best, width: w, height: h };
}
const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

/** A short video as an mp4, made by the ffmpeg on the PATH: the one the engine uses too. */
export async function video() {
  const dir = mkdtempSync(join(tmpdir(), "knitted-perf-video-"));
  const file = join(dir, "clip.mp4");
  try {
    const r = spawnSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24:duration=3", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-movflags", "+faststart", file], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(`ffmpeg could not make the clip (is ffmpeg on the PATH?): ${r.error?.message ?? (r.stderr ?? "").slice(-300)}`);
    return readFileSync(file);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
