// A Pattern as HTML. PURE: no Node imports, so the editor in the browser and the
// engine in a render worker run this very file and cannot disagree about what a
// Pattern looks like (decision D8: re-render the design, never re-implement it).
//
// Stitch geometry is FRACTIONS of the frame, so one set of coordinates serves
// every output size. Font sizes are fractions of the frame WIDTH, for the same
// reason. Anything that is a token (`$color.primary`, `$font.display`) resolves
// against the Swatch here, so changing the brand restyles every Pattern.

import { FALLBACK_SWATCH, COLOR_ROLES, resolveStyle, colorFor, fontFor, fillTemplate, compileMotion, entersAt, pieceTimes, textClip, fillScene, sceneYarn, EASES, presetInfo, parseSvgTree, writeSvgTree, drawnElements, attr, setAttr } from "@knitted/core";

/**
 * @typedef {{ url: string, kind: string, mime?: string, width?: number, height?: number, meta?: Record<string, any> }} YarnRef
 * @typedef {{
 *   swatch?: import("@knitted/core").Swatch,
 *   yarn?: (id: string) => YarnRef | undefined,
 *   fontUrl?: (file: string) => string,
 *   part?: (id: string) => import("@knitted/core").Part | undefined,
 *   footage?: (stitchId: string) => { url: string, offsetMs: number } | undefined,
 *   fontFaces?: string,
 *   mode?: "render" | "edit",
 *   sceneRuntime?: string,
 *   sceneStill?: boolean,
 *   drawing?: (yarnId: string) => string | undefined,
 *   morph?: (fromYarnId: string, toYarnId: string) => import("@knitted/core").MorphPlan | undefined,
 * }} RenderCtx
 *
 * `drawing`: a drawing's SVG, to put on the page itself when its own parts play (draw-on, morph).
 * `morph`: the plan of one drawing becoming another (core's morphPlan), worked out where Node is.
 * Without them, a drawing shows as a picture, still.
 *
 * `sceneRuntime`: where the page loads knitted's 3D runtime from when a scene is on it (a file://
 * in a knit; the studio's own route by default in the editor). `sceneStill`: a scene is drawn
 * once and kept as a picture, for cards in a list, where each live one would hold a WebGL context.
 */

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const num = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const px = (n) => `${Math.round(n * 100) / 100}px`;

/**
 * A short word that starts a sentence, or the text, keeps to the word after it, with a no-break
 * space: "5 GB. No card. It / never charges." left "It" alone at the end of a line in a real
 * story, and "5 / GB" can come apart the same way.
 */
export function keepShortWords(text) {
  return String(text ?? "").replace(/(^|[.!?:]\s+)([\p{L}\p{N}'\u2019]{1,3}) (?=\S)/gu, "$1$2\u00a0");
}

/** `*word*` is the one accent word in a headline (Instrument Serif italic). */
export function richText(text) {
  return esc(keepShortWords(text)).replace(/\*([^*\n]+)\*/g, '<em class="accent">$1</em>').replace(/\n/g, "<br>");
}

/**
 * Text that plays its own type-on or stitch-in (core's textClip): every character, or every
 * word, in a span of its own with its moment as its animation-delay. The same accents and
 * line breaks as richText, and the same layout, since a piece not yet shown keeps its place.
 */
export function playedText(text, clip) {
  const typeOn = clip.preset === "type-on";
  const pieces = [];
  keepShortWords(text).split(/(\*[^*\n]+\*)/).forEach((part, k) => {
    const accent = k % 2 === 1, body = accent ? part.slice(1, -1) : part;
    if (typeOn) for (const ch of Array.from(body)) pieces.push({ t: ch, accent, kind: ch === "\n" ? "br" : ch === " " ? "sp" : "piece" });
    // Words joined by a no-break space (keepShortWords) rise in as one: the browser breaks
    // between two inline-blocks even across one.
    else for (const w of body.split(/([^\S\u00a0]+)/)) if (w) pieces.push({ t: w, accent, kind: /\S/.test(w) ? "piece" : w.includes("\n") ? "br" : "sp" });
  });
  // A character's moment counts the spaces before it, so typing keeps an even pace; a word's does not.
  const timed = typeOn ? pieces : pieces.filter((p) => p.kind === "piece");
  const at = pieceTimes(clip, timed.length);
  timed.forEach((p, i) => { p.at = at[i]; });
  let out = "", inAccent = false;
  for (const p of pieces) {
    if (p.accent !== inAccent) { out += p.accent ? '<em class="accent">' : "</em>"; inAccent = p.accent; }
    // Spaces are kept as written (a code block's indentation is pre-wrap), line breaks as <br>.
    out += p.kind !== "piece" ? p.t.replace(/\n/g, "<br>") : `<span class="${typeOn ? "kc" : "kw"}" style="animation-delay:${p.at}ms">${esc(p.t)}</span>`;
  }
  return inAccent ? `${out}</em>` : out;
}

function boxCss(s) {
  const r = (n) => Math.round(n * 1e4) / 100; // fraction to percent, 2 decimals
  return `left:${r(s.x)}%;top:${r(s.y)}%;width:${r(s.w)}%;height:${r(s.h)}%`;
}

/** The inline style that places and decorates one stitch. */
export function stitchStyle(s, frame, ctx) {
  const sw = ctx.swatch ?? FALLBACK_SWATCH;
  const st = resolveStyle(sw, s.style);
  const css = [boxCss(s)];
  const radius = num(st.radius, null);
  if (radius !== null) css.push(`border-radius:${px(radius * frame.w)}`);
  if (typeof st.background === "string" && s.kind !== "image") css.push(`background:${st.background}`);
  if (num(st.opacity, 1) < 1) css.push(`opacity:${num(st.opacity, 1)}`);
  if (num(st.rotate, 0)) css.push(`transform:rotate(${num(st.rotate, 0)}deg)`);
  if (typeof st.blend === "string") css.push(`mix-blend-mode:${esc(st.blend)}`);
  if (num(st.borderWidth, 0) > 0) css.push(`border:${px(st.borderWidth * frame.w)} solid ${typeof st.borderColor === "string" ? st.borderColor : colorFor(sw, "text")}`);
  if (st.shadow) css.push(`box-shadow:0 ${px(frame.w * 0.01)} ${px(frame.w * 0.03)} rgba(0,0,0,.25)`);
  if (s.kind === "text") {
    const fam = typeof st.fontFamily === "string" ? st.fontFamily : fontFor(sw, "display");
    // Single quotes: this string is placed inside a double-quoted style="..."
    // attribute, and a double quote here ended the attribute early and silently
    // dropped every declaration after it (text fell back to Times).
    css.push(`font-family:'${String(fam).replace(/['"<>&]/g, "")}',sans-serif`);
    css.push(`font-size:${px(num(st.fontSize, 0.05) * frame.w)}`);
    css.push(`font-weight:${num(st.fontWeight, 700)}`);
    css.push(`line-height:${num(st.lineHeight, 1.05)}`);
    css.push(`letter-spacing:${num(st.letterSpacing, -0.02)}em`);
    const align = ["left", "center", "right"].includes(st.textAlign) ? st.textAlign : "left";
    css.push(`text-align:${align}`);
    // A pop or grow-in scales from where the words are, not from the middle of a wide box:
    // left-aligned lines scaled from the centre slid sideways as they grew. A rotated box keeps
    // its centre, since moving the pivot would move the box.
    const va0 = { top: "0%", middle: "50%", bottom: "100%" }[st.verticalAlign] ?? "0%";
    if (!num(st.rotate, 0)) css.push(`transform-origin:${{ left: "0%", center: "50%", right: "100%" }[align]} ${va0}`);
    // No word left alone on a headline's last line: headline-sized text is balanced (even
    // lines), smaller text gets the browser's pretty wrapping. Widows were in 15+ real knits.
    css.push(`text-wrap:${num(st.fontSize, 0.05) >= 0.06 ? "balance" : "pretty"}`);
    // Code keeps its indentation and its runs of spaces.
    if (s.style?.fontFamily === "$font.mono" || fam === fontFor(sw, "mono")) css.push("white-space:pre-wrap");
    css.push(`color:${typeof st.color === "string" ? st.color : colorFor(sw, "text")}`);
    if (st.textTransform) css.push(`text-transform:${esc(st.textTransform)}`);
    const va = { top: "flex-start", middle: "center", bottom: "flex-end" }[st.verticalAlign] ?? "flex-start";
    css.push(`display:flex;flex-direction:column;justify-content:${va}`);
  }
  return css.join(";");
}

/** The heat grade from the theme: desaturate, then multiply with ember or red. */
function heatLayer(st, sw) {
  const heat = st.heat ?? (st.heatGrade ? sw.rules?.heatGrade?.hue : undefined);
  if (!heat) return { filter: "", overlay: "" };
  const strength = num(st.heatStrength, sw.rules?.heatGrade?.strength ?? 0.7);
  const hue = heat === "red" ? "#d92414" : "#df5a0f";
  return { filter: "grayscale(1) contrast(1.05)", overlay: `<i class="heat" style="background:${hue};opacity:${strength}"></i>` };
}

function mediaFilter(st, extra) {
  const f = [extra];
  if (num(st.brightness, 1) !== 1) f.push(`brightness(${num(st.brightness, 1)})`);
  if (num(st.contrast, 1) !== 1) f.push(`contrast(${num(st.contrast, 1)})`);
  if (num(st.saturate, 1) !== 1) f.push(`saturate(${num(st.saturate, 1)})`);
  if (num(st.blur, 0) > 0) f.push(`blur(${num(st.blur, 0)}px)`);
  return f.filter(Boolean).join(" ");
}

/**
 * A Part instance: the Part's own stitches, drawn inside the instance's box.
 * Child sizes are fractions of the PART's width, so resizing the instance scales
 * everything in it. A Part that has been deleted shows as a visible, fixable gap
 * in the editor and as nothing in a render.
 */
function partHtml(s, frame, ctx, attrs) {
  const part = ctx.part?.(s.partId);
  if (!part) return `<div ${attrs}>${ctx.mode === "edit" ? '<span class="missing">Missing part</span>' : ""}</div>`;
  const over = s.overrides ?? {};
  if (part.kind === "scene") {
    if (!part.scene) return `<div ${attrs}></div>`;
    const values = Object.fromEntries((part.slots ?? []).map((sl) => [sl.name, over[sl.name] ?? sl.default ?? ""]));
    return `<div ${attrs}>${sceneHost(fillScene(part.scene, values), ctx, entersAt(s.id, ctx.motion))}</div>`;
  }
  if (part.kind === "code") {
    const values = Object.fromEntries((part.slots ?? []).map((sl) => [sl.name, over[sl.name] ?? sl.default ?? ""]));
    // No scripts, no network: the sandbox has neither, and a CSP says so again inside.
    const doc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:"><style>*,*::before,*::after{box-sizing:border-box;animation-play-state:paused!important}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}${part.css ?? ""}</style>${fillTemplate(part.html ?? "", values)}`;
    return `<div ${attrs}><iframe class="partframe" sandbox="allow-same-origin" title="" srcdoc="${esc(doc)}"></iframe></div>`;
  }
  const w = (s.w * frame.w), h = (s.h * frame.h);
  const inner = { w, h };
  const kids = (part.stitches ?? []).map((c) => {
    const v = c.slot ? over[c.slot] : undefined;
    const child = v === undefined ? c : c.kind === "text" ? { ...c, content: v } : c.kind === "image" ? { ...c, yarnId: v } : c;
    return stitchHtml(child, inner, ctx);
  }).join("");
  return `<div ${attrs}><div class="partstage">${kids}</div></div>`;
}

/**
 * What the 3D runtime needs to draw a scene in this brand: the scene, the Swatch's colours by
 * role, its two fonts (the page loads them), the Yarn the scene names, and the logo.
 */
export function sceneConfig(scene, ctx) {
  const sw = ctx.swatch ?? FALLBACK_SWATCH;
  const colors = Object.fromEntries(COLOR_ROLES.map((r) => [r, colorFor(sw, r)]));
  const yarn = {};
  for (const id of sceneYarn(scene)) { const y = ctx.yarn?.(id); if (y?.url) yarn[id] = y.url; }
  const logoId = (sw.logos ?? []).find((l) => l.use === "full")?.yarnId ?? sw.logos?.[0]?.yarnId;
  return { scene, colors, fonts: { display: fontFor(sw, "display"), body: fontFor(sw, "body") }, yarn, logo: (logoId && ctx.yarn?.(logoId)?.url) || null };
}
/** The box a scene is drawn in: the runtime finds it by its class, and starts its clock at `from`. */
function sceneHost(scene, ctx, from) {
  const extra = `${ctx.mode === "edit" ? ' data-dpr="1"' : ""}${ctx.sceneStill ? ' data-still="1"' : ""}`;
  return `<div class="kn-scene" data-from="${Math.round(num(from, 0))}"${extra} data-cfg="${esc(JSON.stringify(sceneConfig(scene, ctx)))}"></div>`;
}

// ── A drawing played by its own parts (December plan, phase 10b) ─────────────────────────
// Draw-on draws each line in, one after another, its fill coming in behind it; a shape with no
// line is drawn round in its own colour first. Morph changes each shape into its partner in the
// other drawing, by the steps core's morphPlan sampled, eased here by the clip's own ease. Both
// are CSS on the drawing's own elements, so the stage's seek sets them like any other clip.

const cssName = (id) => String(id).replace(/[^A-Za-z0-9_-]/g, "_");

/** The ease at u (0 to 1), as the browser's cubic-bezier gives it; back-out goes past 1. */
export function easeAt(timing, u) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const m = /cubic-bezier\(([^)]+)\)/.exec(timing ?? "");
  if (!m) return u;
  const [x1, y1, x2, y2] = m[1].split(",").map(Number);
  const bez = (t, a, b) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  let lo = 0, hi = 1, t = u;
  for (let i = 0; i < 32; i++) { t = (lo + hi) / 2; if (bez(t, x1, x2) < u) lo = t; else hi = t; }
  return bez(t, y1, y2);
}

const NUM = /-?\d*\.?\d+(?:e[-+]?\d+)?/gi;
/** The shape at t between a morph's steps, which all have the same commands. Past 1 it carries on. */
export function between(frames, t) {
  const n = frames.length - 1;
  if (n <= 0) return frames[0] ?? "";
  const at = t * n;
  const i = Math.max(0, Math.min(n - 1, Math.floor(at))), f = at - i;
  if (Math.abs(f) < 1e-9) return frames[i];
  if (Math.abs(f - 1) < 1e-9) return frames[i + 1];
  const b = frames[i + 1].match(NUM) ?? [];
  let k = 0;
  return frames[i].replace(NUM, (v) => { const x = Number(v), y = Number(b[k++] ?? v); return String(Math.round((x + (y - x) * f) * 100) / 100); });
}

const hex6 = (c) => { const h = String(c ?? "").trim().toLowerCase(); if (/^#[0-9a-f]{6}$/.test(h)) return h; if (/^#[0-9a-f]{3}$/.test(h)) return "#" + [...h.slice(1)].map((x) => x + x).join(""); return null; };
/** A colour between two; "none" or a gradient changes at the middle. */
export function mixColor(a, b, t) {
  const x = hex6(a), y = hex6(b);
  if (!x || !y) return t < 0.5 ? a : b;
  const u = Math.max(0, Math.min(1, t));
  return "#" + [1, 3, 5].map((i) => { const p = parseInt(x.slice(i, i + 2), 16), q = parseInt(y.slice(i, i + 2), 16); return Math.round(p + (q - p) * u).toString(16).padStart(2, "0"); }).join("");
}

/** Every element's id made its own on the page (two stitches may show one drawing), kept as data-el. */
function ownIds(root, sid) {
  const go = (el) => {
    for (const k of el.kids) {
      if (k.type !== "el") continue;
      const id = attr(k, "id");
      if (id) { setAttr(k, "id", `${sid}-${id}`); setAttr(k, "data-el", id); }
      for (const a of k.attrs) {
        if ((a[0] === "href" || a[0] === "xlink:href") && a[1].startsWith("#")) a[1] = `#${sid}-${a[1].slice(1)}`;
        else if (a[1].includes("url(")) a[1] = a[1].replace(/url\(\s*#([^)\s]+)\s*\)/g, (_, x) => `url(#${sid}-${x})`);
      }
      go(k);
    }
  };
  go(root);
}

/** One more animation on an element, beside any it has: a morph's shape can be drawn on as well. */
function addAnimation(el, anim) {
  const style = attr(el, "style") ?? "";
  const m = /(^|;)\s*animation\s*:\s*([^;]+)/.exec(style);
  setAttr(el, "style", m ? style.replace(m[0], `${m[1]}animation:${m[2].trim()},${anim}`) : `${style ? style.replace(/;?\s*$/, ";") : ""}animation:${anim}`);
}

/** A morph as a drawing of its own: one path a part, each with its keyframes. */
function morphTree(plan, clip, sid, css) {
  const timing = EASES[clip.ease ?? presetInfo("morph").ease];
  const dur = Math.max(1, clip.endMs - clip.startMs);
  const kids = plan.parts.map((p, i) => {
    const name = `kn-m-${sid}-${i}`;
    const steps = p.frames.length - 1;
    const frames = Array.from({ length: steps + 1 }, (_, k) => {
      const t = easeAt(timing, k / steps);
      const c = Math.max(0, Math.min(1, t));
      const width = Math.round((p.width[0] + (p.width[1] - p.width[0]) * c) * 100) / 100;
      const opacity = Math.round((p.opacity[0] + (p.opacity[1] - p.opacity[0]) * c) * 1000) / 1000;
      // A shape with no line on either side leaves its stroke alone, so a draw-on can outline it.
      const line = p.stroke[0] !== "none" || p.stroke[1] !== "none" ? `;stroke:${mixColor(p.stroke[0], p.stroke[1], c)};stroke-width:${width}` : "";
      return `${Math.round((k / steps) * 10000) / 100}%{d:path("${between(p.frames, t)}");fill:${mixColor(p.fill[0], p.fill[1], c)}${line};opacity:${opacity}}`;
    });
    css.push(`@keyframes ${name}{${frames.join("")}}`);
    const attrs = [["data-el", p.id], ["d", p.frames[0]], ["fill", p.fill[0]], ...(p.stroke[0] !== "none" || p.stroke[1] !== "none" ? [["stroke", p.stroke[0]], ["stroke-width", String(p.width[0])]] : []), ["opacity", String(p.opacity[0])], ["fill-rule", "evenodd"],
      ...(p.cap ? [["stroke-linecap", p.cap]] : []), ...(p.join ? [["stroke-linejoin", p.join]] : []), ["style", `animation:${name} ${dur}ms linear ${clip.startMs}ms 1 both`]];
    return { type: "el", tag: "path", attrs, kids: [], selfClose: true };
  });
  return { type: "el", tag: "svg", attrs: [["xmlns", "http://www.w3.org/2000/svg"], ["viewBox", plan.viewBox.join(" ")]], kids };
}

/** Draw-on: each element drawn in at its own moment, in the order it is drawn. */
function drawOnParts(root, clip, sid, css) {
  const above = new Map();
  const go = (el, path) => { for (const k of el.kids) if (k.type === "el") { above.set(k, path); go(k, [...path, k]); } };
  go(root, [root]);
  const paint = (el, k, d) => {
    for (const e of [el, ...[...(above.get(el) ?? [])].reverse()]) {
      const v = attr(e, k) ?? new RegExp(`(?:^|;)\\s*${k}\\s*:\\s*([^;]+)`).exec(attr(e, "style") ?? "")?.[1]?.trim();
      if (v) return v;
    }
    return d;
  };
  const vb = (attr(root, "viewBox") ?? "0 0 24 24").trim().split(/[\s,]+/).map(Number);
  const side = Math.max(vb[2] || 24, vb[3] || 24);
  const parts = drawnElements(root).map(({ el }) => el).filter((el) => ["path", "circle", "ellipse", "rect", "line", "polyline", "polygon"].includes(el.tag))
    .map((el) => ({ el, stroke: paint(el, "stroke", "none"), fill: paint(el, "fill", "#000") }))
    .filter((p) => p.stroke !== "none" || p.fill !== "none");
  const n = parts.length;
  if (!n) return;
  const dur = Math.max(1, clip.endMs - clip.startMs);
  const each = n === 1 ? dur : Math.max(dur * 0.3, (dur * 2) / (n + 1));
  const timing = EASES[clip.ease ?? presetInfo("draw-on").ease];
  parts.forEach((p, i) => {
    const at = Math.round(clip.startMs + (n === 1 ? 0 : (i * (dur - each)) / (n - 1)));
    setAttr(p.el, "pathLength", "1");
    const lined = p.stroke !== "none";
    setAttr(p.el, "class", `${attr(p.el, "class") ? attr(p.el, "class") + " " : ""}${lined ? "kd" : "kdf"}`);
    const fo = attr(p.el, "fill-opacity");
    const own = [lined ? "" : `--ks:${p.fill};--kw:${Math.round((side / 150) * 100) / 100}`, fo ? `--fo:${fo}` : ""].filter(Boolean).join(";");
    if (own) setAttr(p.el, "style", `${attr(p.el, "style") ? attr(p.el, "style").replace(/;?\s*$/, ";") : ""}${own}`);
    addAnimation(p.el, `${lined ? "kn-draw" : "kn-draw-fill"} ${Math.round(each)}ms ${timing} ${at}ms 1 both`);
  });
  // Dashes 1 and gaps 2 of a line 1 long: at an offset just past 1 nothing shows, not even a round cap.
  css.push("@keyframes kn-draw{0%{stroke-dashoffset:1.05;fill-opacity:0}60%{stroke-dashoffset:0;fill-opacity:0}100%{stroke-dashoffset:0;fill-opacity:var(--fo,1)}}",
    "@keyframes kn-draw-fill{0%{stroke-dashoffset:1.05;stroke-opacity:1;fill-opacity:0}60%{stroke-dashoffset:0;stroke-opacity:1;fill-opacity:0}100%{stroke-dashoffset:0;stroke-opacity:0;fill-opacity:var(--fo,1)}}",
    `.kn-d-${sid} .kd{stroke-dasharray:1 2}`,
    `.kn-d-${sid} .kdf{stroke:var(--ks);stroke-width:var(--kw);stroke-linejoin:round;stroke-dasharray:1 2}`);
}

/**
 * A drawing whose own parts play, put on the page itself; null when it is shown as a picture
 * (nothing of its own plays, or its SVG is not to hand). `look`: the picture's fit, focus,
 * flip and filter, kept.
 */
function drawingHtml(s, ctx, look) {
  const clips = ctx.motion?.tracks?.[s.id] ?? [];
  const drawOn = clips.find((c) => c.preset === "draw-on");
  const morph = clips.find((c) => c.preset === "morph" && c.to);
  if (!drawOn && !morph) return null;
  const sid = cssName(s.id);
  const css = [];
  let root = null;
  const plan = morph ? ctx.morph?.(s.yarnId, morph.to) : undefined;
  if (plan?.parts?.length) root = morphTree(plan, morph, sid, css);
  else {
    const text = ctx.drawing?.(s.yarnId);
    if (!text) return null;
    try { root = parseSvgTree(text); } catch { return null; }
    ownIds(root, sid);
  }
  if (drawOn) drawOnParts(root, drawOn, sid, css);
  for (const k of ["width", "height", "x", "y", "preserveAspectRatio", "class", "style"]) setAttr(root, k, null);
  const ax = look.focalX < 0.34 ? "xMin" : look.focalX > 0.66 ? "xMax" : "xMid", ay = look.focalY < 0.34 ? "YMin" : look.focalY > 0.66 ? "YMax" : "YMid";
  setAttr(root, "width", "100%");
  setAttr(root, "height", "100%");
  setAttr(root, "preserveAspectRatio", look.fit === "fill" ? "none" : look.fit === "cover" ? `${ax}${ay} slice` : "xMidYMid meet");
  setAttr(root, "class", `kn-drawing kn-d-${sid}`);
  setAttr(root, "style", `display:block;${look.flip}filter:${look.filter}`);
  setAttr(root, "aria-hidden", "true");
  return `<style>${css.join("")}</style>${writeSvgTree(root)}`;
}

/**
 * A drawing's own clip, played without its parts (its SVG or the plan is not to hand, or it is
 * not a drawing): draw-on fades the picture in, and morph fades it into the other drawing. So it
 * is never simply not there, and never the wrong picture after.
 */
function drawingStill(s, ctx, imgStyle) {
  const sid = String(s.id).replace(/["\\<>]/g, "");
  const clips = ctx.motion?.tracks?.[s.id] ?? [];
  const css = [];
  let over = "";
  const draw = clips.find((c) => c.preset === "draw-on");
  const timing = (c) => EASES[c.ease ?? presetInfo(c.preset).ease];
  if (draw) css.push(`@keyframes kn-show{from{opacity:0}to{opacity:1}}[data-stitch-id="${sid}"] .media{animation:kn-show ${Math.max(1, draw.endMs - draw.startMs)}ms ${timing(draw)} ${draw.startMs}ms 1 both}`);
  const morph = clips.find((c) => c.preset === "morph" && c.to);
  const to = morph ? ctx.yarn?.(morph.to) : undefined;
  if (morph && to?.url) {
    const how = `${Math.max(1, morph.endMs - morph.startMs)}ms ${timing(morph)} ${morph.startMs}ms 1 both`;
    css.push(`@keyframes kn-show{from{opacity:0}to{opacity:1}}@keyframes kn-hide{from{opacity:1}to{opacity:0}}[data-stitch-id="${sid}"] .media>img:first-child{animation:kn-hide ${how}}[data-stitch-id="${sid}"] .media>img.kn-to{animation:kn-show ${how}}`);
    over = `<img class="kn-to" src="${esc(to.url)}" alt="" style="position:absolute;inset:0;width:100%;height:100%;${imgStyle}">`;
  }
  return css.length ? `<style>${css.join("")}</style>${over}` : "";
}

/** One stitch as HTML. */
export function stitchHtml(s, frame, ctx) {
  const sw = ctx.swatch ?? FALLBACK_SWATCH;
  const st = resolveStyle(sw, s.style);
  // A hidden stitch is not drawn in a render at all; the editor keeps it in the
  // layers panel so it can be shown again.
  if (st.hidden) return "";
  const attrs = `class="stitch ${esc(s.kind)}" data-stitch-id="${esc(s.id)}" data-slot="${esc(s.slot ?? "")}" style="${stitchStyle(s, frame, ctx)}"`;

  if (s.kind === "part") return partHtml(s, frame, ctx, attrs);

  if (s.kind === "text") {
    const clamp = num(st.maxLines, 0) > 0 ? ` data-max-lines="${Math.floor(st.maxLines)}"` : "";
    const fit = st.fit === "shrink" ? ' data-fit="shrink"' : "";
    const played = textClip(s, ctx.motion);
    return `<div ${attrs}${clamp}${fit}><span class="t">${played ? playedText(s.content, played) : richText(s.content)}</span></div>`;
  }

  if (s.kind === "image" || s.kind === "video") {
    const y = s.yarnId ? ctx.yarn?.(s.yarnId) : undefined;
    const heat = heatLayer(st, sw);
    const fit = ["cover", "contain", "fill"].includes(st.fit) ? st.fit : "cover";
    const pos = `${num(st.focalX, 0.5) * 100}% ${num(st.focalY, 0.5) * 100}%`;
    const flip = st.flipX ? "transform:scaleX(-1);" : "";
    const bg = typeof st.background === "string" ? st.background : "transparent";
    if (y && (y.kind === "image" || y.kind === "video")) {
      // A video plays: its clock is the pattern's, set by seek(), so the editor and a knit show the same frame.
      // It starts from its first frame (or from fromMs into the file) when its stitch starts to
      // come in: on the pattern's own clock, footage in a second scene began 5 s into its file.
      // Where it cannot be read (no decoder for it), its still stays in its place.
      if (s.kind === "video" && y.kind === "video") {
        const poster = y.posterUrl ? ` poster="${esc(y.posterUrl)}"` : "";
        // A knit plays a copy made the size it is drawn (engine footage.mjs), cut from the in-point.
        const copy = ctx.footage?.(s.id);
        const clock = ` data-from="${Math.round(entersAt(s.id, ctx.motion))}" data-in="${Math.max(0, Math.round(num(st.fromMs, 0) - (copy?.offsetMs ?? 0)))}"`;
        return `<div ${attrs}><div class="media" style="background:${bg}"><video class="kn-video" src="${esc(copy?.url ?? y.url)}"${poster}${clock} muted playsinline preload="auto" style="width:100%;height:100%;display:block;object-fit:${fit};object-position:${pos};${flip}filter:${esc(mediaFilter(st, heat.filter))}"></video>${heat.overlay}</div></div>`;
      }
      const imgStyle = `object-fit:${fit};object-position:${pos};${flip}filter:${esc(mediaFilter(st, heat.filter))}`;
      let still = "";
      if (s.kind === "image") {
        const drawn = drawingHtml(s, ctx, { fit, focalX: num(st.focalX, 0.5), focalY: num(st.focalY, 0.5), flip, filter: esc(mediaFilter(st, heat.filter)) });
        if (drawn) return `<div ${attrs}><div class="media" style="background:${bg}">${drawn}${heat.overlay}</div></div>`;
        still = drawingStill(s, ctx, imgStyle);
      }
      const src = s.kind === "video" && y.meta?.thumb ? y.posterUrl ?? y.url : y.url;
      return `<div ${attrs}><div class="media" style="background:${bg}"><img src="${esc(src)}" alt="" style="${imgStyle}">${still}${heat.overlay}</div></div>`;
    }
    // No yarn yet. In the editor that is a visible, fixable placeholder; in a
    // render it is just the field colour, and the Knit quality gates have
    // already told the user it was missing.
    const missing = s.yarnId && ctx.mode === "edit" ? '<span class="missing">Missing yarn</span>' : "";
    return `<div ${attrs}><div class="media" style="background:${bg === "transparent" ? "var(--kn-ph)" : bg}">${missing}</div></div>`;
  }

  if (s.kind === "shape") {
    const shape = st.shape === "ellipse" ? "border-radius:50%;" : "";
    const fill = typeof st.background === "string" ? st.background : colorFor(sw, "primary");
    if (st.shape === "chevrons") return `<div ${attrs}>${chevronRows(sw, st)}</div>`;
    return `<div ${attrs}><div class="media" style="${shape}background:${fill}"></div></div>`;
  }
  return `<div ${attrs}></div>`;
}

/** The stitch motif as a shape: rows of Vs, drawn in the swatch's neutral on its primary by default. */
function chevronRows(sw, st) {
  const color = typeof st.color === "string" ? st.color : colorFor(sw, "neutral");
  const n = Math.max(2, Math.min(24, Math.round(num(st.count, 8))));
  const v = `<svg viewBox="0 0 10 7" preserveAspectRatio="none"><path d="M1 1L5 5.6L9 1" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return `<div class="chevrons" style="grid-template-columns:repeat(${n},1fr)">${Array.from({ length: n }, () => v).join("")}</div>`;
}

export function bodyHtml(pattern, ctx) {
  const frame = pattern.size;
  const withMotion = { ...ctx, motion: pattern.motion };
  return (pattern.stitches ?? []).map((s) => stitchHtml(s, frame, withMotion)).join("\n");
}

/** Which bundled families a pattern uses, so a page only declares what it needs. */
export function familiesUsed(pattern, swatch) {
  const sw = swatch ?? FALLBACK_SWATCH;
  const set = new Set([fontFor(sw, "display"), fontFor(sw, "body"), fontFor(sw, "mono"), "Instrument Serif"]);
  for (const s of pattern.stitches ?? []) {
    const f = resolveStyle(sw, s.style).fontFamily;
    if (typeof f === "string") set.add(f);
  }
  return [...set].filter(Boolean);
}

const BASE_CSS = `
  *,*::before,*::after{box-sizing:border-box}
  html,body{margin:0;padding:0;overflow:hidden}
  .stage{position:relative;overflow:hidden}
  .stitch{position:absolute;margin:0}
  .stitch .t{display:block;max-width:100%}
  .stitch.text .t em.accent{font-family:"Instrument Serif",Georgia,serif;font-style:italic;font-weight:400;letter-spacing:0}
  .media{position:absolute;inset:0;overflow:hidden;isolation:isolate;border-radius:inherit}
  .media img{width:100%;height:100%;display:block}
  .media .heat{position:absolute;inset:0;mix-blend-mode:multiply}
  .missing{position:absolute;inset:0;display:grid;place-items:center;font:600 14px/1 system-ui,sans-serif;color:#6a5d50;text-align:center}
  .partstage{position:absolute;inset:0}
  .partframe{position:absolute;inset:0;width:100%;height:100%;border:0;background:transparent}
  .kn-scene{position:absolute;inset:0;overflow:hidden}
  .chevrons{display:grid;width:100%;height:100%;align-content:center;gap:0}
  .chevrons svg{width:100%;height:auto;display:block}
  /* Every animation is paused and driven by seek(). A page that animates on its
     own renders a different video each run. */
  *,*::before,*::after{animation-play-state:paused !important}
`;

const EDIT_CSS = `
  :root{--kn-ph:repeating-linear-gradient(45deg,#f1e6d9 0 12px,#f7efe4 12px 24px)}
  .stitch{pointer-events:none;user-select:none}
`;
const RENDER_CSS = `:root{--kn-ph:transparent}`;

/** The stage contract the engine depends on, plus text fitting. */
function stageScript(duration, mode, sceneRuntime) {
  return `
  // 3D scenes: knitted's runtime, loaded only once a scene is on the page (the editor puts its
  // content in after the page has loaded). It mounts every .kn-scene into window.__scenes.
  const SCENE_RUNTIME = ${JSON.stringify(sceneRuntime ?? "")};
  const scenes = () => window.__scenes || [];
  function loadScenes(){
    if (!SCENE_RUNTIME || !document.querySelector('.kn-scene')) return Promise.resolve();
    if (window.__knittedScene) { window.__knittedScene.mountAll(); return Promise.resolve(); }
    return window.__sceneLoad || (window.__sceneLoad = new Promise(r => { const s = document.createElement('script'); s.src = SCENE_RUNTIME; s.onload = s.onerror = () => r(); document.head.append(s); }));
  }
  async function scenesReady(){ await loadScenes(); await Promise.all(scenes().map(s => s.ready.catch(() => {}))); }
  function fitAll(){
    // Fitted as it is once everything has landed: a word still waiting to rise in sits below its
    // line, and shrinking the text to make room for it left it too small.
    const still = document.createElement('style'); still.textContent = '.stitch,.stitch *{animation:none!important}';
    document.head.append(still);
    try { fitEach(); } finally { still.remove(); }
    // Turned back on, the animations start again from 0: put them back where the clock is.
    const at = window.__t || 0;
    for (const a of document.getAnimations()) a.currentTime = at;
  }
  function fitEach(){
    for (const el of document.querySelectorAll('[data-fit="shrink"], [data-max-lines]')) {
      const t = el.querySelector('.t'); if (!t) continue;
      const base = parseFloat(el.style.fontSize);
      const maxLines = parseInt(el.dataset.maxLines || '0', 10);
      if (el.dataset.fit === 'shrink') {
        let lo = base * 0.2, hi = base, best = lo;
        for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; el.style.fontSize = mid + 'px';
          if (t.scrollHeight <= el.clientHeight + 1 && t.scrollWidth <= el.clientWidth + 1) { best = mid; lo = mid; } else hi = mid; }
        el.style.fontSize = best + 'px';
      }
      if (maxLines > 0) { const lh = parseFloat(getComputedStyle(el).lineHeight) || base * 1.05;
        t.style.display = '-webkit-box'; t.style.webkitBoxOrient = 'vertical'; t.style.webkitLineClamp = String(maxLines); t.style.overflow = 'hidden'; t.style.maxHeight = (lh * maxLines) + 'px'; }
    }
  }
  window.__stage = {
    duration: ${Number(duration) || 0},
    seek(ms) {
      window.__t = ms;
      // A stitch sliding in gets its own layer WHILE it slides, and loses it once it stops.
      // Drawn in place, it moves in whole pixels (2, 1, 2, 0 at the slow end of an ease),
      // which reads as choppy; on a layer it moves by fractions, as the ease says. Left on
      // a layer at rest, it stays resampled and softer than text that never moved, so the
      // layer goes. Scale moves gain nothing from a layer and are drawn in place.
      const sliding = new Set(), slides = new Set();
      for (const a of document.getAnimations()) {
        a.currentTime = ms;
        if (!String(a.animationName || "").startsWith("kn-slide-")) continue;
        const el = a.effect && a.effect.target; if (!el) continue;
        slides.add(el);
        const c = a.effect.getComputedTiming();
        if (ms > c.delay && ms < c.delay + c.activeDuration) sliding.add(el);
      }
      for (const el of slides) el.style.willChange = sliding.has(el) ? "translate" : "";
      // A code Part lives in its own (script-free, same-origin) frame: reach in and set its clock too.
      for (const f of document.querySelectorAll("iframe.partframe")) { try { for (const a of f.contentDocument.getAnimations()) a.currentTime = ms; } catch {} }
      document.documentElement.style.setProperty("--t", ms + "ms");
      // Each scene to its own moment, from when its stitch comes in; it draws there and then.
      for (const s of scenes()) s.seek(Math.max(0, ms - s.from));
      // Each video to its own moment (from when its stitch comes in), looping when the pattern runs
      // longer: a frame is taken once they are all there.
      const vids = [...document.querySelectorAll("video.kn-video")].filter(v => v.readyState >= 1 && v.duration > 0);
      // A millisecond late. Frames are asked for at whole milliseconds (33, 67, 100, 133...), and
      // footage frame 1 starts at 33.33: at 33 the browser showed frame 0 again, every third frame,
      // so footage stuttered, a frame twice and then one skipped. Seen in real Story knits.
      return Promise.all(vids.map(v => new Promise(r => {
        const own = Math.max(0, ms - (+v.dataset.from || 0)) + (+v.dataset.in || 0);
        const at = Math.min((own / 1000) % v.duration + 0.001, v.duration - 0.001);
        if (Math.abs(v.currentTime - at) < 0.0005) return r();
        const t = setTimeout(r, 1500);
        v.addEventListener("seeked", () => { clearTimeout(t); r(); }, { once: true });
        v.currentTime = at;
      })));
    },
    async ready() {
      if (document.fonts) await document.fonts.ready;
      await Promise.all([...document.images].filter(i => !i.complete).map(i => new Promise(r => { i.onload = i.onerror = r; })));
      await Promise.all([...document.querySelectorAll("video.kn-video")].filter(v => v.readyState < 2).map(v => new Promise(r => { const t = setTimeout(r, 8000); const done = () => { clearTimeout(t); r(); }; v.addEventListener("loadeddata", done, { once: true }); v.addEventListener("error", done, { once: true }); })));
      await Promise.all([...document.querySelectorAll("iframe.partframe")].map(f => new Promise(r => { if (f.contentDocument && f.contentDocument.readyState === "complete") r(); else f.addEventListener("load", r, { once: true }); })));
      await scenesReady();
      // Drawn where the clock is: a still that is never sought is taken at 0.
      for (const s of scenes()) s.seek(Math.max(0, (window.__t || 0) - s.from));
      fitAll();
      // Two frames, so the first paint has certainly happened.
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    },
  };
  ${mode === "edit" ? `window.__edit = {
    // Content and motion are replaced together, then the clock is put back where it was,
    // so editing while scrubbed does not snap the preview back to the start.
    set(html, css) { if (css !== undefined) document.getElementById('kn-motion').textContent = css; document.getElementById('root').innerHTML = html; fitAll(); for (const v of document.querySelectorAll("video.kn-video")) v.addEventListener("loadedmetadata", () => window.__stage.seek(window.__t || 0), { once: true }); if (window.__t) window.__stage.seek(window.__t); scenesReady().then(() => { if (scenes().length) window.__stage.seek(window.__t || 0); }); },
    fit: fitAll };
  if (document.fonts) document.fonts.ready.then(fitAll);
  // A card seeks once, as it loads; its scenes come later, and are drawn where its clock is then.
  addEventListener("load", () => scenesReady().then(() => { if (scenes().length) window.__stage.seek(window.__t || 0); }));` : ""}
  `;
}

/**
 * A Pattern as a standalone page. A Pattern authored with its own html/css
 * supplies the body instead, and still gets the stage contract.
 *
 * @param {import("@knitted/core").Pattern} pattern
 * @param {RenderCtx} [ctx]
 */
export function pageFor(pattern, ctx = {}) {
  const { w, h } = pattern.size;
  const sw = ctx.swatch ?? FALLBACK_SWATCH;
  const mode = ctx.mode ?? "render";
  const body = pattern.html ?? bodyHtml(pattern, { ...ctx, mode });
  const faces = ctx.fontFaces ?? "";
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=${w}">
<style>
  ${faces}
  ${BASE_CSS}
  ${mode === "edit" ? EDIT_CSS : RENDER_CSS}
  html,body{width:${w}px;height:${h}px;background:${mode === "edit" ? colorFor(sw, "background") : "transparent"}}
  .stage{width:${w}px;height:${h}px;background:${typeof pattern.background === "string" ? pattern.background : mode === "edit" ? colorFor(sw, "background") : "transparent"}}
  ${pattern.css ?? ""}
</style>
<style id="kn-motion">${compileMotion(pattern)}</style></head>
<body>
<div class="stage" id="root">
${body}
</div>
<script>${stageScript(pattern.durationMs, mode, ctx.sceneRuntime ?? (mode === "edit" ? "/api/scene-runtime.js" : ""))}</script>
</body></html>`;
}
