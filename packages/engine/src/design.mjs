// Design sheets as pictures and as code: a whole sheet, one section or one frame drawn in the
// same browser that knits, for the person to download and for a model to look at its own
// work; and the sheet as HTML files a developer can build from.

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { BOARD, EMPTY_HIDE, calloutLine, findSection, findTab, fontFor, framePage, frameRev, frameSize, guessHeight, labelLook, labelSize, labelText, layoutDesign, layoutLabels, sectionsOn, stillMs, styleOf, tokensCss, withLabels, yarnIn } from "@knitted/core";
import { activeSwatch, codeHash, getDesign as getDesignRaw, getDesignMeta, getPart, listYarn, setFrameHeights, withPieces } from "@knitted/core/node";
import { bundledFont, fontFaceCss, fontPath } from "@knitted/fonts";
import { pageFor } from "@knitted/render";
import { openRenderer } from "./renderer.mjs";
import { renderContext } from "./runner.mjs";

/** A sheet with its pieces as they are now: their names, and heights for their shapes. */
const getDesign = (store, id) => withPieces(store, getDesignRaw(store, id));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const slug = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "frame";
/** Chromium draws a page up to about this many pixels a side; a bigger sheet is drawn smaller. */
const MAX_SIDE = 16_000;
/**
 * A window this many pixels a side at most. Chromium leaves a bigger window partly or wholly
 * undrawn (a whole sheet of 13,000 by 24,000 came out blank), so a sheet is drawn in tiles.
 */
const TILE = 4096;
/** The most pixels one picture holds (a side is held to MAX_SIDE as well): past it the tiles together do not fit in memory. */
const MAX_PIXELS = 120_000_000;

/**
 * Why an export did not finish, in words for a person. `kind` is picture_too_big (one picture
 * cannot hold it: ask for a picture of each section), export_timed_out or export_failed.
 */
export class ExportError extends Error {
  constructor(kind, message) { super(message); this.name = "ExportError"; this.kind = kind; }
}
/**
 * What one picture is held to. `minScale`: the smallest a picture is drawn, in pixels to a CSS
 * pixel. At a tenth a 1440 pixel frame is 144 pixels wide: the board is still an overview you can
 * tell the frames apart on, though no text reads. Below that the frames are specks, and a picture
 * of each section serves better, so the sheet is refused (picture_too_big). A real 150 frame sheet
 * (about 4800 by 103,000 pixels, frames 1800 tall) is drawn at 16%. `ms`: how long one picture may
 * take before it is stopped; that sheet drew in about 20 seconds in Chromium (measured in review),
 * so four minutes is for a slow machine, not a usual one.
 */
export const PICTURE_LIMITS = { minScale: 0.1, ms: 240_000 };

/** What to do instead, by what was asked for: a picture of each section only helps a sheet or a tab. */
const INSTEAD = { sheet: "Export a picture of each section instead (a zip), or the code.", section: "Export a picture of each of its frames instead, or its code.", frame: "Export its code instead.", guide: "The rest of the zip is made without it." };

/** The words for a picture that would have to be drawn too small to read. */
function tooBig(size, fit, kind, what) {
  return new ExportError("picture_too_big", `${what} is ${size.width} by ${size.height} pixels. One picture of it would have to be drawn at ${Math.max(1, Math.round(fit * 100))}% of its size, too small to read. ${INSTEAD[kind]}`);
}

/** `work` as it is, or an ExportError saying it took longer than `ms`. A browser that fails says so in words, not in its own. */
export async function within(work, ms, what, kind, stop, signal) {
  let timer, onAbort;
  const stopped = new Promise((_, reject) => {
    onAbort = () => reject(Object.assign(new Error("Stopped."), { name: "AbortError" }));
    if (signal?.aborted) onAbort(); else signal?.addEventListener("abort", onAbort, { once: true });
  });
  stopped.catch(() => {});
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new ExportError("export_timed_out", `Drawing ${what} took longer than ${Math.max(1, Math.round(ms / 1000))} second${Math.round(ms / 1000) > 1 ? "s" : ""} and was stopped. ${kind === "sheet" ? "Export a picture of each section instead, or fewer frames at a time." : INSTEAD[kind]}`)), ms); });
  work.catch(() => {});
  try { return await Promise.race([work, late, stopped]); } catch (e) {
    // A drawing that was given up on keeps its page in the shared browser until it is closed.
    stop?.();
    if (e?.kind || e?.name === "AbortError") throw e;
    throw new ExportError("export_failed", `Drawing ${what} failed: ${String(e?.message ?? e).split("\n")[0].trim()}`);
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); }
}
/**
 * A page file of its own for one drawing. Named by the time, two drawings of one sheet in the
 * same millisecond shared a file: each drew whichever frame was written last, and the first to
 * finish deleted it under the other.
 */
const pageFile = (dir, what) => join(dir, `${what}-${randomUUID()}.html`);

/**
 * What is drawn: a tab of the sheet (the first, unless `tab` names one), one section, or one
 * frame; and the labels drawn with it: a tab's own, or those on the section and its frames.
 */
function pick(design, { sectionId, frameId, tab } = {}) {
  if (frameId) {
    for (const s of design.sections) { const f = s.frames.find((x) => x.id === frameId); if (f) return { sections: [{ ...s, frames: [f] }], one: true, labels: [] }; }
    throw Object.assign(new Error(`There is no frame "${frameId}" in this design.`), { kind: "not_found" });
  }
  if (sectionId) {
    const s = findSection(design.sections, sectionId, design.tabs);
    const ids = new Set(s.frames.map((f) => f.id));
    return { sections: [s], one: false, labels: design.labels.filter((l) => l.on?.section === s.id || (l.on?.frame && ids.has(l.on.frame))) };
  }
  const t = tab ? findTab(design.tabs, tab) : design.tabs[0];
  return { sections: sectionsOn(design.sections, t.id), one: false, labels: design.labels.filter((l) => l.tab === t.id), tab: t };
}

/** The brand's fonts and the project's own, as file:// faces, and where each Yarn file is. */
function filesFor(store, projectId, swatch) {
  const yarn = listYarn(store, projectId);
  // A frame may show the Brief's reference too: the page as it is, beside a new design of it.
  const byId = new Map([...yarn, ...listYarn(store, projectId, { shelf: "reference" })].map((y) => [y.id, y]));
  const families = [...new Set([fontFor(swatch, "display"), fontFor(swatch, "body"), fontFor(swatch, "mono"), "Geist"])];
  const fontFaces = [
    fontFaceCss(families, (f) => pathToFileURL(fontPath(f)).href),
    ...yarn.filter((y) => y.kind === "font").map((y) => `@font-face{font-family:"${(y.meta.family ?? y.name).replace(/"/g, "")}";src:url("${pathToFileURL(join(store.paths.yarnDir(y.projectId), y.file)).href}");font-display:block}`),
  ].join("\n");
  const yarnUrl = (id) => { const y = byId.get(id); return y && !y.deletedAt ? pathToFileURL(join(store.paths.yarnDir(y.projectId), y.file)).href : undefined; };
  return { yarn, byId, families, fontFaces, yarnUrl };
}

/**
 * The pages of a sheet's pieces, by frame id: each pattern and part drawn by the renderer the
 * editor and the knits use, a Yarn picture as it is (a video by its poster), and a piece whose
 * thing has gone as a note saying so. Each is a page at the thing's own size, `w` by `h`; a
 * pattern that moves is shown at `still`, when everything is in.
 * @returns {Map<string, { doc: string, w: number, h: number, still: number }>}
 */
export function piecePages(store, projectId, frames, swatch, files) {
  const out = new Map();
  const bg = swatch.colors.find((c) => c.role === "background")?.hex;
  const yarnMap = Object.fromEntries(files.byId);
  for (const f of frames) {
    if (!f.piece) continue;
    const { kind, id, w, h, gone } = f.piece;
    const page = (body, css = "") => `<!doctype html><html><head><meta charset="utf-8"><style>${files.fontFaces}
html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden}${css}</style></head><body>${body}</body></html>`;
    if (gone) {
      out.set(f.id, { w, h, still: 0, doc: page(`<p>${esc(`This ${kind === "yarn" ? "file is not in Yarn" : `${kind} is not in the project`} any more.`)}</p>`,
        `body{display:grid;place-items:center;background:#f3efe9;font:500 ${Math.max(16, Math.round(w / 30))}px "Geist",system-ui,sans-serif;color:#7a6e61}`) });
      continue;
    }
    if (kind === "yarn") {
      const y = files.byId.get(id);
      const url = y?.kind === "video" ? (y.meta.thumb ? pathToFileURL(join(store.paths.yarnDir(y.projectId), ".thumbs", y.meta.thumb)).href : undefined) : files.yarnUrl(id);
      out.set(f.id, { w, h, still: 0, doc: page(url ? `<img src="${esc(url)}" alt="">` : "", "body{background:transparent}img{display:block;width:100%;height:100%;object-fit:contain}") });
      continue;
    }
    // A pattern shown at another of its sizes is laid out there: its stitches are fractions of it.
    const pattern = kind === "pattern" ? atSize(store.getPattern(id), f.piece.size, w, h) : partPattern(getPart(store, id), w, h);
    out.set(f.id, { w, h, still: stillMs(pattern), doc: pageFor({ ...pattern, background: bg }, renderContext(store, projectId, pattern, swatch, files.yarn, yarnMap)) });
  }
  return out;
}
/** A pattern at the size a piece shows it at: its own, unless the piece names another. */
const atSize = (p, size, w, h) => (size ? { ...p, size: { ...p.size, name: size, w, h } } : p);
/** A part as a pattern of its own, filling it: how the editor shows a part. */
const partPattern = (part, w, h) => ({ id: "piece", projectId: "", name: part.name, version: 1, updatedAt: "", durationMs: 0, size: { name: "piece", w, h },
  stitches: [{ id: "i", kind: "part", x: 0, y: 0, w: 1, h: 1, locked: false, partId: part.id, overrides: {}, partSlots: part.slots }] });

/** Room round the board in a picture of it, for the section names above the sections. */
const MARGIN = 96;

/**
 * The board as a page: each section and frame where the board in the studio has it (layoutDesign),
 * with its label. Each frame is its own page in a frame of its own, so its CSS stays its own.
 * Frames are placed at a guess of their height, then again once measured (placeBoard). Without
 * labels, frames one after another, to measure or to draw one. With `pictures`, each frame is
 * its picture (`src`, `h` tall) in place of its page: a sheet of hundreds, light to draw.
 */
export function boardPage(design, sections, { ctx, captions = true, pieces = new Map(), pictures, labels = [] }) {
  const frames = sections.flatMap((s) => s.frames);
  const styles = design.labelStyles ?? [];
  // A status on a frame or a section is a chip by its name.
  const chipsOn = (key, id) => labels.filter((l) => l.on?.[key] === id && styleOf(styles, l.style).kind === "status").map((l) => chipHtml(l, styleOf(styles, l.style))).join("");
  const caption = (f) => (captions ? `<figcaption>${esc(f.name)} <span>${esc(frameSize(f))}</span>${chipsOn("frame", f.id)}</figcaption>` : "");
  const frameHtml = (f, at) => {
    const pos = at ? ` style="left:${at.x}px;top:${at.y}px"` : "";
    if (pictures) {
      const pic = pictures.get(f.id);
      // A frame that could not be drawn is an empty box its size, so the board keeps its shape.
      return `<figure class="frame" data-f="${esc(f.id)}"${pos}>${caption(f)}${pic
        ? `<img class="pic" alt="" src="${pic.src}" onload="window.__loaded=(window.__loaded||0)+1" onerror="window.__loaded=(window.__loaded||0)+1" style="width:${f.width}px;height:${pic.h}px">`
        : `<div class="pic" style="width:${f.width}px;height:${guessHeight(f)}px"></div>`}</figure>`;
    }
    const p = pieces.get(f.id);
    // A piece is its thing's own page, at its own size, drawn as wide as the piece.
    if (p) return `<figure class="frame" data-f="${esc(f.id)}"${pos}>${caption(f)}<div class="piece" style="width:${f.width}px;height:${f.height}px"><iframe title="${esc(f.name)}" data-id="${esc(f.id)}" data-fixed="1" data-piece="1"${p.still ? ` data-still="${p.still}"` : ""} scrolling="no" onload="window.__loaded=(window.__loaded||0)+1" style="width:${p.w}px;height:${p.h}px;transform:scale(${f.width / p.w});transform-origin:0 0" srcdoc="${esc(p.doc)}"></iframe></div></figure>`;
    return `<figure class="frame" data-f="${esc(f.id)}"${pos}>${caption(f)}<iframe title="${esc(f.name)}" data-id="${esc(f.id)}" scrolling="no" onload="window.__loaded=(window.__loaded||0)+1" style="width:${f.width}px;height:${f.height ?? 200}px" ${f.height ? `data-fixed="1"` : ""} srcdoc="${esc(framePage(f, ctx))}"></iframe></figure>`;
  };
  let body;
  if (captions) {
    const { lay, laid, box } = boardBox(design, sections, labels);
    const ox = MARGIN - box.x, oy = MARGIN - box.y;
    body = `<div class="board" style="width:${box.w + 2 * MARGIN}px;height:${box.h + 2 * MARGIN}px">${sections.map((s, i) => {
      const b = lay.sections[i];
      const at = new Map(b.frames.map((f) => [f.id, { x: f.x - b.x, y: f.y - b.y }]));
      return `<section class="section" data-s="${esc(s.id)}" style="left:${b.x + ox}px;top:${b.y + oy}px;width:${b.w}px;height:${b.h}px"><header><b>${esc(s.name)}</b>${chipsOn("section", s.id)}${s.note ? `<span>${esc(s.note)}</span>` : ""}</header>${s.frames.length ? s.frames.map((f) => frameHtml(f, at.get(f.id))).join("") : `<p class="empty">No frames yet</p>`}</section>`;
    }).join("")}<svg class="arrows" width="${box.w + 2 * MARGIN}" height="${box.h + 2 * MARGIN}"></svg>${laid.filter((l) => !l.chip).map((l) => labelHtml(labels.find((x) => x.id === l.id), styles, { ...l, x: l.x + ox, y: l.y + oy, to: l.to && { ...l.to, x: l.to.x + ox, y: l.to.y + oy } })).join("")}</div>`;
  } else body = frames.map((f) => frameHtml(f)).join("");
  // What the page waits for: each frame's page, or each picture.
  const loads = pictures ? frames.filter((f) => pictures.has(f.id)).length : frames.length;
  return { frames: loads, html: `<!doctype html><html><head><meta charset="utf-8"><style>${ctx.fontFaces}
*{box-sizing:border-box}html,body{margin:0;background:${captions ? "#ebe6de" : "transparent"};font-family:"Geist",system-ui,sans-serif;color:#17110b}
.board{position:relative}
.section{position:absolute;border-radius:24px;background:rgba(255,255,255,.6);box-shadow:inset 0 0 0 1px rgba(23,17,11,.08)}
.section>header{position:absolute;left:0;bottom:100%;margin-bottom:14px;display:flex;align-items:baseline;gap:16px;white-space:nowrap}
.section>header b{font-size:22px;font-weight:600;background:#fff;padding:8px 16px;border-radius:999px;box-shadow:0 1px 2px rgba(0,0,0,.08)}
.section>header span{font-size:16px;color:#5e5246;max-width:${BOARD.emptyW * 2}px;overflow:hidden;text-overflow:ellipsis}
.section>.frame{position:absolute}
.frame{margin:0}.frame figcaption{position:absolute;left:0;bottom:100%;margin:0 0 12px;font-size:16px;font-weight:500;color:#3d342b;white-space:nowrap}.frame figcaption span{color:#7a6e61;font-weight:400;margin-left:6px}
.frame iframe{display:block;border:0;background:#fff;${captions ? "box-shadow:0 2px 6px rgba(0,0,0,.08),0 24px 48px -24px rgba(0,0,0,.25)" : ""}}
.frame .piece{overflow:hidden;${captions ? "box-shadow:0 2px 6px rgba(0,0,0,.08),0 24px 48px -24px rgba(0,0,0,.25)" : ""}}.frame .piece iframe{box-shadow:none;background:transparent}
.frame .pic{display:block;background:#fff;box-shadow:0 2px 6px rgba(0,0,0,.08),0 24px 48px -24px rgba(0,0,0,.25)}
.empty{position:absolute;left:${BOARD.pad}px;top:${BOARD.pad}px;font-size:16px;color:#7a6e61;margin:0}
.chip{display:inline-flex;align-items:center;vertical-align:middle;height:1.6em;padding:0 .7em;margin-left:10px;border-radius:999px;font-size:.85em;font-weight:600;font-style:normal;white-space:nowrap}
.section>header .chip{font-size:18px;margin-left:0}
.label{position:absolute;margin:0;white-space:pre-wrap;overflow-wrap:break-word;display:flex;align-items:flex-start;gap:.4em}
.label svg{flex:none;width:1em;height:1em;margin-top:.2em}
.arrows{position:absolute;left:0;top:0;pointer-events:none;overflow:visible}
</style></head><body>${body}</body></html>` };
}

/** Where a picture's sections and labels go, each Callout in its section's margin, and the box round them all. `size`: each label's, once measured. */
function boardBox(design, sections, labels, heightOf, size = labelSize) {
  const styles = design.labelStyles ?? [];
  const lay = layoutDesign(sections, heightOf, { callouts: { labels, styles, size } });
  const laid = layoutLabels(labels, styles, lay, size);
  return { lay, laid, box: withLabels(lay, laid) };
}
/** Simple marks for a label's icon, drawn in its ink. */
const ICONS = {
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  flag: '<path d="M4 22V4"/><path d="M4 4h13l-2 4 2 4H4"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  alert: '<path d="M12 3 2 21h20z"/><path d="M12 10v4"/><path d="M12 18h.01"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
};
const iconSvg = (icon) => (icon && ICONS[icon] ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[icon]}</svg>` : "");
/** A status label as a chip by a name. */
function chipHtml(l, style) {
  const k = labelLook(style, l.status);
  return `<i class="chip" style="background:${k.fill};color:${k.ink ?? "#17110b"}">${iconSvg(k.icon)}${esc(labelText(l, style))}</i>`;
}
/** A label where it goes on the picture's board, in its style; a Callout says what it points at. */
function labelHtml(l, styles, at) {
  const st = styleOf(styles, l.style);
  const k = labelLook(st, l.status);
  const width = l.width ?? k.width;
  const look = `left:${at.x}px;top:${at.y}px;${width ? `width:${width + 2 * k.padX}px;` : "white-space:pre;"}font:${k.weight} ${k.font}px/${k.lineHeight} "Geist",system-ui,sans-serif;${k.kind === "title" ? "letter-spacing:-.02em;" : ""}padding:${k.padY}px ${k.padX}px;border-radius:${k.radius}px;background:${k.fill};color:${k.ink ?? "#17110b"};${k.shadow ? "box-shadow:0 2px 6px rgba(0,0,0,.08),0 16px 32px -16px rgba(0,0,0,.35);" : ""}`;
  return `<p class="label" data-l="${esc(l.id)}" style="${look}">${iconSvg(k.icon)}<span>${esc(labelText(l, st))}</span></p>`;
}
/**
 * Each Callout's line, as the studio's board draws it (calloutLine): from its edge across its
 * margin to the side of what it is on, with a small head, or to the spot it points at, with a dot.
 */
function arrowsSvg(laid, labels, styles, ox, oy) {
  const byId = new Map(labels.map((l) => [l.id, l]));
  return laid.map((L) => {
    const l = byId.get(L.id), line = l && !L.chip ? calloutLine(L) : null;
    if (!line) return "";
    const { from, to, dot } = line;
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    if (len < 4 && !dot) return "";
    const k = labelLook(styleOf(styles, l.style), l.status);
    const color = k.fill === "transparent" ? "#17110b" : k.fill;
    const s = 18, ux = len ? (to.x - from.x) / len : 0, uy = len ? (to.y - from.y) / len : 0;
    const end = dot ? to : { x: to.x - ux * s, y: to.y - uy * s };
    const p = (x, y) => `${Math.round((x + ox) * 10) / 10} ${Math.round((y + oy) * 10) / 10}`;
    return `<path d="M${p(from.x, from.y)}L${p(end.x, end.y)}" stroke="${color}" stroke-width="4" stroke-linecap="round" fill="none"/>${dot
      ? `<circle cx="${to.x + ox}" cy="${to.y + oy}" r="9" fill="${color}" stroke="#fff" stroke-width="3"/>`
      : `<path d="M${p(to.x, to.y)}L${p(to.x - ux * s - uy * s * 0.55, to.y - uy * s + ux * s * 0.55)}L${p(to.x - ux * s + uy * s * 0.55, to.y - uy * s - ux * s * 0.55)}z" fill="${color}"/>`}`;
  }).join("");
}

/** The board's sections, frames and labels where they go now that every frame's height is known, and the Callouts' arrows. Returns the board's size. */
async function placeBoard(page, design, sections, labels, heights) {
  // Each label as the browser drew it, so the margins fit them.
  const sizes = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".label[data-l]")].map((el) => [el.dataset.l, { w: el.offsetWidth, h: el.offsetHeight }])));
  const { lay, laid, box } = boardBox(design, sections, labels, (f) => heights[f.id] ?? f.height ?? Math.round(f.width * 0.625), (l, st) => sizes[l.id] ?? labelSize(l, st));
  const ox = MARGIN - box.x, oy = MARGIN - box.y;
  const at = {
    sections: lay.sections.map((b) => ({ id: b.id, x: b.x + ox, y: b.y + oy, w: b.w, h: b.h, frames: b.frames.map((f) => ({ id: f.id, x: f.x - b.x, y: f.y - b.y })) })),
    labels: laid.filter((l) => !l.chip).map((l) => ({ id: l.id, x: l.x + ox, y: l.y + oy })),
    arrows: arrowsSvg(laid, labels, design.labelStyles ?? [], ox, oy),
    w: box.w + 2 * MARGIN, h: box.h + 2 * MARGIN,
  };
  await page.evaluate((a) => {
    const board = document.querySelector(".board");
    if (!board) return;
    board.style.width = `${a.w}px`; board.style.height = `${a.h}px`;
    for (const s of a.sections) {
      const el = board.querySelector(`[data-s="${CSS.escape(s.id)}"]`);
      if (!el) continue;
      Object.assign(el.style, { left: `${s.x}px`, top: `${s.y}px`, width: `${s.w}px`, height: `${s.h}px` });
      for (const f of s.frames) { const fe = el.querySelector(`[data-f="${CSS.escape(f.id)}"]`); if (fe) Object.assign(fe.style, { left: `${f.x}px`, top: `${f.y}px` }); }
    }
    for (const l of a.labels) {
      const el = board.querySelector(`[data-l="${CSS.escape(l.id)}"]`);
      if (!el) continue;
      Object.assign(el.style, { left: `${l.x}px`, top: `${l.y}px` });
    }
    const svg = board.querySelector(".arrows");
    if (svg) { svg.setAttribute("width", String(a.w)); svg.setAttribute("height", String(a.h)); svg.innerHTML = a.arrows; }
  }, at);
  return { width: at.w, height: at.h };
}

/** Wait for every frame, its fonts and pictures, then make each as tall as what is in it. Returns the page's size and each frame's height. */
async function settle(page, n) {
  await page.waitForFunction((k) => (window.__loaded ?? 0) >= k, n, { timeout: 30_000 });
  return page.evaluate(async () => {
    const frames = [...document.querySelectorAll("iframe")];
    await document.fonts.ready;
    const heights = {};
    for (const f of frames) {
      const doc = f.contentDocument;
      await doc.fonts.ready;
      await Promise.all([...doc.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
      // A pattern or a part is drawn by its own stage: ready, then at the moment everything is in.
      const stage = f.dataset.piece ? f.contentWindow.__stage : null;
      if (stage) { await stage.ready(); if (f.dataset.still) await stage.seek(Number(f.dataset.still)); }
      // Measured at one pixel tall: a page is never shorter than its window, so measured at its
      // first height, a header would keep the 200 pixels it started with.
      if (!f.dataset.fixed) { f.style.height = "1px"; const h = Math.max(40, doc.documentElement.scrollHeight); f.style.height = `${h}px`; heights[f.dataset.id] = h; }
    }
    const root = document.querySelector(".board") ?? document.body;
    const r = root.getBoundingClientRect();
    return { heights, width: Math.ceil(Math.max(r.width, document.documentElement.scrollWidth)), height: Math.ceil(Math.max(r.height, document.documentElement.scrollHeight)) };
  });
}

/**
 * What each frame's page drew, measured in it, for a model that cannot see the picture: how
 * tall what is in it is, what reaches past its right edge, and boxes that paint (a background or
 * a border) but are 0 pixels wide or tall, which is how a block with no styles for its size looks.
 * Runs in the board page, once every frame has settled.
 */
function measureFrames() {
  const out = {};
  // A colour's opacity, however the browser writes it: rgba(r, g, b, a), or a / a at the end of color(), oklab() and the rest.
  const alpha = (c) => {
    if (!c || c === "transparent") return 0;
    const slash = /\/\s*([\d.]+)(%?)\s*\)\s*$/.exec(c);
    if (slash) return parseFloat(slash[1]) / (slash[2] ? 100 : 1);
    const m = /^rgba\(([^)]*)\)/.exec(c);
    return m ? parseFloat(m[1].split(",")[3]) : 1;
  };
  // A page made of layers names an element by its path ("Hero/Headline"), as a model changes it.
  const name = (el) => {
    const k = el.closest?.("[data-k]")?.getAttribute("data-k");
    if (k != null) return `"${k || "the page"}"${el.hasAttribute("data-k") ? "" : ` (its ${el.tagName.toLowerCase()})`}`;
    return `${el.tagName.toLowerCase()}${el.classList.length ? `.${[...el.classList].slice(0, 3).join(".")}` : ""}`;
  };
  for (const f of document.querySelectorAll("iframe[data-id]:not([data-piece])")) {
    const doc = f.contentDocument, win = f.contentWindow;
    if (!doc?.body) continue;
    const W = parseFloat(f.style.width), H = f.dataset.fixed ? parseFloat(f.style.height) : null;
    let bottom = 0;
    const wide = new Map(), flat = new Map();
    let painted = 0;
    const text = (doc.body.innerText || "").trim().length;
    const clipsX = (el) => { for (let p = el.parentElement; p && p !== doc.body; p = p.parentElement) { const o = win.getComputedStyle(p).overflowX; if (o !== "visible") return true; } return false; };
    for (const el of doc.body.querySelectorAll("*")) {
      const cs = win.getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.display === "contents") continue;
      const r = el.getBoundingClientRect();
      if (cs.position !== "fixed") bottom = Math.max(bottom, r.bottom);
      const paints = alpha(cs.backgroundColor) > 0 || cs.backgroundImage !== "none" || ["Top", "Right", "Bottom", "Left"].some((s) => parseFloat(cs[`border${s}Width`]) > 0 && cs[`border${s}Style`] !== "none" && alpha(cs[`border${s}Color`]) > 0);
      if (paints && r.width >= 1 && r.height >= 1) painted++;
      if (paints && (r.width < 1 || r.height < 1) && !["BR", "WBR", "HR"].includes(el.tagName)) { const k = name(el); flat.set(k, (flat.get(k) ?? 0) + 1); }
      // Past the right edge: only the outermost, and not inside something that clips it.
      if (r.right > W + 1 && r.width > 0 && !(el.parentElement && el.parentElement.getBoundingClientRect().right > W + 1) && !clipsX(el)) { const k = name(el); wide.set(k, Math.max(wide.get(k) ?? 0, Math.round(r.right))); }
    }
    out[f.dataset.id] = { width: W, height: Math.round(Math.max(bottom, H ? 0 : doc.documentElement.scrollHeight)), fixed: H, wide: [...wide].slice(0, 6), flat: [...flat].slice(0, 8), empty: !text && !painted && !doc.body.querySelector("img,svg,video,canvas") };
  }
  return out;
}

/** Heights the engine measured, kept for the board, under each frame as it was drawn. */
function keepHeights(store, designId, frames, heights) {
  const sizes = {};
  for (const f of frames) if (!f.height && heights[f.id]) sizes[f.id] = { rev: frameRev({ code: codeHash(f.html, f.css), width: f.width }), height: heights[f.id] };
  try { setFrameHeights(store, designId, sizes); } catch { /* the sheet went while it was drawn */ }
}

/**
 * The page from its top left, `size` wide and tall, drawn at `s` pixels a pixel, a tile at a
 * time: the window is a tile, scrolled across and down the page, and the tiles put together.
 */
async function capture(page, size, s) {
  // A window past 4096 CSS pixels fails to capture at a small scale ("Unable to capture screenshot"), so a small scale takes more tiles, not bigger ones.
  const tile = Math.max(1, Math.floor(TILE / Math.max(s, 1)));
  const vw = Math.min(size.width, tile), vh = Math.min(size.height, tile);
  await page.setViewportSize({ width: vw, height: vh });
  if (size.width <= tile && size.height <= tile) return page.screenshot({ type: "png", clip: { x: 0, y: 0, width: size.width, height: size.height } });
  const W = Math.round(size.width * s), H = Math.round(size.height * s);
  const parts = [];
  for (let y = 0; y < size.height; y += tile) for (let x = 0; x < size.width; x += tile) {
    // Scrolled past the end, the window stops at the edge: the tile is placed where it stopped.
    // A frame off screen is not drawn until it has been on screen a moment, so the tile waits for
    // each frame in it to draw twice (one not drawing runs no animation frames), then the page once.
    const at = await page.evaluate(async ([tx, ty]) => {
      window.scrollTo(tx, ty);
      const drawn = (w) => new Promise((r) => { const t = setTimeout(r, 3000); w.requestAnimationFrame(() => w.requestAnimationFrame(() => { clearTimeout(t); r(); })); });
      const shown = [...document.querySelectorAll("iframe")].filter((f) => { const b = f.getBoundingClientRect(); return b.bottom > 0 && b.top < window.innerHeight && b.right > 0 && b.left < window.innerWidth; });
      await Promise.all([drawn(window), ...shown.map((f) => drawn(f.contentWindow))]);
      await drawn(window);
      return { x: window.scrollX, y: window.scrollY };
    }, [x, y]);
    const shot = await page.screenshot({ type: "png" });
    const left = Math.min(W - 1, Math.round(at.x * s)), top = Math.min(H - 1, Math.round(at.y * s));
    const m = await sharp(shot).metadata();
    const w = Math.min(m.width, W - left), h = Math.min(m.height, H - top);
    parts.push({ input: w < m.width || h < m.height ? await sharp(shot).extract({ left: 0, top: 0, width: w, height: h }).png().toBuffer() : shot, left, top });
  }
  return sharp({ create: { width: W, height: H, channels: 3, background: "#ebe6de" } }).composite(parts).removeAlpha().png().toBuffer();
}

/**
 * A design, a section of it or one frame, as PNG bytes. `scale` 2 draws twice the pixels; a
 * sheet too big for the browser is drawn smaller rather than not at all. The heights measured
 * on the way are kept for the board.
 * @param {any} store
 * @param {string} designId
 *
 * `model`: the picture is for a model, which sees it no more than MODEL_MAX pixels a side
 * (forModel). A sheet or section it will see smaller than its frames' kept pictures is then drawn
 * from those pictures, at about the size it is seen, in one shot: a sheet of hundreds of frames,
 * each a page of its own with a tall picture in it, is too heavy to draw live.
 * @param {any} store
 * @param {string} designId
 * `checks`: given what each frame drawn live measured (measureFrames), for a model that reads
 * words: a sheet drawn from its kept pictures measures nothing.
 * @param {{ sectionId?: string, frameId?: string, scale?: number, renderer?: any, model?: boolean, checks?: (m: Record<string, any>) => void, limits?: object, signal?: AbortSignal }} [opts]
 * @returns {Promise<Buffer>}
 */
export async function renderDesign(store, designId, { sectionId, frameId, tab, scale = 1, renderer: injected, model = false, checks, limits, signal } = {}) {
  const design = getDesign(store, designId);
  const picked = pick(design, { sectionId, frameId, tab });
  const max = { ...PICTURE_LIMITS, ...limits };
  const labels = picked.labels;
  // One section is drawn on its own, from the top left, wherever it is on the board.
  const sections = sectionId ? picked.sections.map(({ x: _x, y: _y, ...s }) => s) : picked.sections;
  const { one } = picked;
  const swatch = activeSwatch(store, design.projectId);
  const files = filesFor(store, design.projectId, swatch);
  const ctx = { swatch, fontFaces: files.fontFaces, yarnUrl: files.yarnUrl };
  if (model && !one && seenSmall(store, designId, sections)) return drawPictures(store, design, sections, labels, { swatch, files, ctx, renderer: injected });
  const all = sections.flatMap((s) => s.frames);
  const kind = frameId ? "frame" : sectionId ? "section" : "sheet";
  const what = frameId ? "This frame" : sectionId ? "This section" : picked.tab && design.tabs.length > 1 ? `The tab ${picked.tab.name}` : "This sheet";
  const open = new Set();
  const pieces = piecePages(store, design.projectId, all, swatch, files);
  const { html, frames } = boardPage(design, sections, { ctx, captions: !one, pieces, labels });
  const dir = join(store.paths.projectDir(design.projectId), ".pages");
  await mkdir(dir, { recursive: true });
  const file = pageFile(dir, `design-${designId}`);
  await writeFile(file, html, "utf8");
  const renderer = injected ?? (await openRenderer());
  const draw = async (s) => {
    if (signal?.aborted) throw Object.assign(new Error("Stopped."), { name: "AbortError" });
    const page = await renderer.newPage({ width: one ? sections[0].frames[0].width : 1600, height: 900, scale: s });
    open.add(page);
    try {
      await page.goto(pathToFileURL(file).href);
      let size = frames ? await settle(page, frames) : await page.evaluate(() => ({ width: document.body.scrollWidth, height: document.body.scrollHeight }));
      if (frames) keepHeights(store, designId, sections.flatMap((x) => x.frames), size.heights);
      if (checks && frames) checks(await page.evaluate(measureFrames).catch(() => ({})));
      if (!one) size = await placeBoard(page, design, sections, labels, size.heights ?? {});
      // The biggest it can be drawn at, measured from the page itself: past that it is drawn smaller, or refused when that is too small to read.
      const fit = Math.min(MAX_SIDE / Math.max(size.width, size.height), Math.sqrt(MAX_PIXELS / (size.width * size.height)));
      if (s > fit) {
        if (fit < max.minScale) throw tooBig(size, fit, kind, what);
        return { again: fit };
      }
      if (one) {
        // The frame asked for, and no other: a picture of another frame is worse than none.
        const drawn = await page.locator("iframe").getAttribute("data-id");
        if (drawn !== sections[0].frames[0].id) throw new Error(`Drawing ${sections[0].frames[0].id} drew ${drawn} instead. Look again with view_design.`);
        const r = await page.locator("iframe").boundingBox();
        return { png: await capture(page, { width: Math.ceil(r.width), height: Math.ceil(r.height) }, s) };
      }
      return { png: await capture(page, size, s) };
    } finally { open.delete(page); await page.close(); }
  };
  try {
    return await within((async () => {
      const first = await draw(scale);
      return first.png ?? (await draw(Math.floor(first.again * 100) / 100)).png;
    })(), max.ms, kind === "sheet" ? "the sheet" : `the ${kind}`, kind, () => { for (const page of open) page.close().catch(() => {}); }, signal);
  } finally { await rm(file, { force: true }); if (!injected) await renderer.close(); }
}

// ── a frame or section as a picture file ──────────────────────────────────────
/**
 * A frame, or a section, drawn as renderDesign draws it for the person (never shrunk for a model)
 * at 1x, 2x or 3x, saved as PNG or WebP (lossless, so the same pixels) in the library's exports
 * folder, under the sheet's id. The name says what and which version, so an export is never
 * mistaken for a later one. Bigger than 16,000 pixels a side, it is drawn smaller, and says so.
 */
export async function exportDesign(store, designId, { frameId, sectionId, scale = 1, format = "png", renderer } = {}) {
  if (!frameId && !sectionId) throw new Error("Say which frame (frameId) or section (sectionId) to export.");
  if (![1, 2, 3].includes(scale)) throw new Error("scale is 1, 2 or 3.");
  if (!["png", "webp"].includes(format)) throw new Error('format is "png" or "webp".');
  const design = getDesignRaw(store, designId);
  const frame = frameId ? design.sections.flatMap((s) => s.frames).find((f) => f.id === frameId) : null;
  if (frameId && !frame) throw new Error(`The sheet has no frame "${frameId}". get_design lists its frames.`);
  const section = frame ? null : findSection(design.sections, sectionId, design.tabs);
  const png = await renderDesign(store, designId, frame ? { frameId: frame.id, scale, renderer } : { sectionId: section.id, scale, renderer });
  const out = format === "webp" ? await sharp(png).webp({ lossless: true }).toBuffer() : png;
  const { width, height } = await sharp(out).metadata();
  const what = frame ? frame.id : section.id;
  const dir = join(store.paths.exportsDir, "designs", designId);
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${what}-v${design.version}-${scale}x.${format}`);
  await writeFile(file, out);
  // The size it was drawn at: smaller than asked only past the largest side.
  const own = frame ? frame.width : null;
  const drawnScale = own ? Math.round((width / own) * 100) / 100 : scale;
  return { file, name: frame ? frame.name : section.name, what: frame ? "frame" : "section", id: what, width, height, scale: drawnScale, asked: scale, format, version: design.version, bytes: out.length };
}

// ── what a model sees ─────────────────────────────────────────────────────────
/** The most a model is shown of a picture, a side, and how forModel cuts a tall one into columns. */
const MODEL_MAX = 2000;
const TALL = 2.2;
const COLUMNS = 6;

/** How much smaller forModel shows a picture `w` by `h`: cut into columns when tall, then no more than MODEL_MAX a side. */
function modelScale(w, h) {
  if (h > w * TALL) {
    const n = Math.min(COLUMNS, Math.ceil(h / Math.ceil(w * 1.5)));
    return Math.min(1, MODEL_MAX / Math.max(n * w + (n - 1) * Math.round(w * 0.04), Math.ceil(h / n)));
  }
  return Math.min(1, MODEL_MAX / Math.max(w, h));
}

/** Whether a model would see every one of these frames no bigger than its kept picture, which is THUMB pixels wide at most. */
function seenSmall(store, designId, sections) {
  const frames = sections.flatMap((s) => s.frames);
  if (!frames.length) return false;
  const measured = new Map(getDesignMeta(store, designId).sections.flatMap((s) => s.frames).map((f) => [f.id, f.measured]));
  const lay = layoutDesign(sections, (f) => measured.get(f.id) ?? guessHeight(f));
  return modelScale(lay.w + 2 * MARGIN, lay.h + 2 * MARGIN) * Math.max(...frames.map((f) => f.width)) <= THUMB;
}

/**
 * Sections drawn from their frames' kept pictures (frameThumb, the board's own), each made as
 * small as it is shown, with the labels drawn by the browser: in one shot, no more than TILE
 * pixels a side, so there is no seam where tiles meet.
 */
async function drawPictures(store, design, sections, labels, { swatch, files, ctx, renderer: injected }) {
  const frames = sections.flatMap((s) => s.frames);
  const pics = new Map(await Promise.all(frames.map(async (f) => [f.id, await frameThumb(store, design, f, { swatch, files }).catch(() => null)])));
  const heights = Object.fromEntries(frames.filter((f) => pics.get(f.id)).map((f) => [f.id, f.height ?? pics.get(f.id).height]));
  // The board with its labels and their margins: what the picture takes in.
  const lay = boardBox(design, sections, labels, (f) => heights[f.id] ?? guessHeight(f)).box;
  const side = Math.max(lay.w, lay.h) + 2 * MARGIN;
  // Twice the pixels the model is shown, so the names read, and never so many that it takes tiles.
  const s = Math.min(1, 2 * modelScale(lay.w + 2 * MARGIN, lay.h + 2 * MARGIN), (TILE - 1) / side);
  const pictures = new Map();
  for (const f of frames) {
    const p = pics.get(f.id);
    if (!p) continue;
    const h = heights[f.id];
    const small = await sharp(p.webp).resize(Math.max(1, Math.round(f.width * s)), Math.max(1, Math.round(h * s)), { fit: "fill" }).webp({ quality: 85 }).toBuffer();
    pictures.set(f.id, { h, src: `data:image/webp;base64,${small.toString("base64")}` });
  }
  const { html, frames: loads } = boardPage(design, sections, { ctx, pictures, labels });
  const dir = join(store.paths.projectDir(design.projectId), ".pages");
  await mkdir(dir, { recursive: true });
  const file = pageFile(dir, `sheet-${design.id}`);
  await writeFile(file, html, "utf8");
  const renderer = injected ?? (await openRenderer());
  const page = await renderer.newPage({ width: 1600, height: 900, scale: s });
  try {
    await page.goto(pathToFileURL(file).href);
    await settle(page, loads);
    return await capture(page, await placeBoard(page, design, sections, labels, heights), s);
  } finally { await page.close().catch(() => {}); await rm(file, { force: true }); if (!injected) await renderer.close(); }
}

// ── the board's pictures ──────────────────────────────────────────────────────
// A frame small on the board is shown as a picture of it, drawn here once and kept until the
// frame, the brand or a picture in it changes; a frame big enough to read is drawn live by the
// window. One browser stays open for them while the board asks, and closes a minute after.

const sheets = (globalThis.__knittedSheetRenderer ??= { opening: null, timer: null, running: 0, waiting: [] });
/** Run `fn` with the shared browser: two at a time, the rest in turn. */
async function withSheetRenderer(fn) {
  if (sheets.running >= 2) await new Promise((r) => sheets.waiting.push(r));
  sheets.running++;
  clearTimeout(sheets.timer);
  try {
    sheets.opening ??= openRenderer().catch((e) => { sheets.opening = null; throw e; });
    const renderer = await sheets.opening;
    try { return await fn(renderer); } catch (e) {
      // A browser that went away is opened again next time.
      if (/closed|crash|disconnected/i.test(String(e?.message))) { const o = sheets.opening; sheets.opening = null; o?.then((r) => r.close()).catch(() => {}); }
      throw e;
    }
  } finally {
    sheets.running--;
    sheets.waiting.shift()?.();
    if (!sheets.running && !sheets.waiting.length) {
      sheets.timer = setTimeout(() => { const o = sheets.opening; sheets.opening = null; o?.then((r) => r.close()).catch(() => {}); }, 60_000);
      sheets.timer.unref?.();
    }
  }
}

/** How wide a frame's picture is drawn, in pixels: sharp at the sizes it is shown as a picture. */
const THUMB = 720;
/** The tallest a picture is drawn, in pixels: a taller frame is drawn smaller. */
const THUMB_TALL = 16_000;

/** A frame drawn on a page of its own at `s` pixels a pixel: its picture, and how tall it is. */
async function drawFrame(renderer, file, f, s) {
  const page = await renderer.newPage({ width: f.width, height: 900, scale: s });
  try {
    await page.goto(pathToFileURL(file).href);
    const size = await settle(page, 1);
    const h = f.height ?? size.heights[f.id] ?? 900;
    if (h * s > THUMB_TALL) return { again: THUMB_TALL / h, height: h };
    return { png: await capture(page, { width: f.width, height: h }, s), height: h };
  } finally { await page.close().catch(() => {}); }
}

/**
 * A frame as a small picture, for the board: WebP bytes and how tall the frame is. Kept on disk
 * under the frame as drawn, so it is drawn once until something in it changes.
 * @returns {Promise<{ webp: Buffer, height: number }>}
 */
export async function designThumb(store, designId, frameId) {
  const design = getDesign(store, designId);
  const f = design.sections.flatMap((s) => s.frames).find((x) => x.id === frameId);
  if (!f) throw Object.assign(new Error(`There is no frame "${frameId}" in this design.`), { kind: "not_found" });
  const swatch = activeSwatch(store, design.projectId);
  return frameThumb(store, design, f, { swatch, files: filesFor(store, design.projectId, swatch) });
}

/** designThumb for a frame of a sheet already read, with its brand and files. */
async function frameThumb(store, design, f, { swatch, files }) {
  const designId = design.id, frameId = f.id;
  const ctx = { swatch, fontFaces: files.fontFaces, yarnUrl: files.yarnUrl };
  const { html } = boardPage(design, [{ id: "one", name: "", frames: [f] }], { ctx, captions: false, pieces: piecePages(store, design.projectId, [f], swatch, files) });
  const key = createHash("sha1").update(html).digest("hex").slice(0, 20);
  const dir = join(store.paths.cacheDir, "sheets", designId);
  const name = `${frameId}-${key}`;
  try {
    const [webp, h] = await Promise.all([readFile(join(dir, `${name}.webp`)), readFile(join(dir, `${name}.h`), "utf8")]);
    return { webp, height: Number(h) || 0 };
  } catch { /* not drawn yet */ }
  const { png, height } = await withSheetRenderer(async (renderer) => {
    const pages = join(store.paths.projectDir(design.projectId), ".pages");
    await mkdir(pages, { recursive: true });
    const file = pageFile(pages, `thumb-${design.id}-${f.id}`);
    await writeFile(file, html, "utf8");
    try {
      const first = await drawFrame(renderer, file, f, Math.min(2, THUMB / f.width));
      return first.png ? first : await drawFrame(renderer, file, f, Math.floor(first.again * 1000) / 1000);
    } finally { await rm(file, { force: true }); }
  });
  if (!f.height) keepHeights(store, designId, [f], { [f.id]: height });
  const webp = await sharp(png).webp({ quality: 82 }).toBuffer();
  await mkdir(dir, { recursive: true });
  // One picture a frame: the one before it, of the frame as it was, goes.
  for (const old of await readdir(dir).catch(() => [])) if (old.startsWith(`${frameId}-`) && !old.startsWith(`${name}.`)) await rm(join(dir, old), { force: true });
  await writeFile(join(dir, `${name}.webp`), webp);
  await writeFile(join(dir, `${name}.h`), String(height));
  return { webp, height };
}

/**
 * How tall the frames of a sheet that are as tall as what is in them are, measured in the shared
 * browser for those not measured since they last changed, and kept for the board. Returns each
 * one measured, under the frame as it was drawn.
 * @returns {Promise<Record<string, { rev: string, height: number }>>}
 */
export async function measureDesign(store, designId) {
  const meta = getDesignMeta(store, designId);
  const want = new Set(meta.sections.flatMap((s) => s.frames).filter((f) => !f.height && f.measured == null).map((f) => f.id));
  if (!want.size) return {};
  const design = getDesign(store, designId);
  const frames = design.sections.flatMap((s) => s.frames).filter((f) => want.has(f.id));
  const swatch = activeSwatch(store, design.projectId);
  const files = filesFor(store, design.projectId, swatch);
  const ctx = { swatch, fontFaces: files.fontFaces, yarnUrl: files.yarnUrl };
  const out = {};
  // Forty at a time: a page of hundreds of frames is slow to load and can run out of memory.
  for (let i = 0; i < frames.length; i += 40) {
    const some = frames.slice(i, i + 40);
    const { html } = boardPage(design, [{ id: "measure", name: "", frames: some }], { ctx, captions: false });
    const heights = await withSheetRenderer(async (renderer) => {
      const pages = join(store.paths.projectDir(design.projectId), ".pages");
      await mkdir(pages, { recursive: true });
      const file = pageFile(pages, `measure-${designId}`);
      await writeFile(file, html, "utf8");
      const page = await renderer.newPage({ width: 1600, height: 900, scale: 1 });
      try { await page.goto(pathToFileURL(file).href); return (await settle(page, some.length)).heights; }
      finally { await page.close().catch(() => {}); await rm(file, { force: true }); }
    });
    keepHeights(store, designId, some, heights);
    for (const f of some) if (heights[f.id]) out[f.id] = { rev: frameRev({ code: codeHash(f.html, f.css), width: f.width }), height: heights[f.id] };
  }
  return out;
}

/**
 * What is at a point of a frame: the element there, as a model reads it, and the elements it
 * sits in. `x` and `y` are fractions of the frame, across and down its whole height.
 * @returns {Promise<{ tag: string, path: string, text: string, html: string } | null>}
 */
export async function elementAt(store, designId, frameId, { x, y, renderer: injected } = {}) {
  const design = getDesign(store, designId);
  const f = design.sections.flatMap((s) => s.frames).find((v) => v.id === frameId);
  // A piece has no HTML of its own: what is under a pin on one is its stitches (stitchesAt).
  if (!f || f.piece) return null;
  const swatch = activeSwatch(store, design.projectId);
  const files = filesFor(store, design.projectId, swatch);
  const dir = join(store.paths.projectDir(design.projectId), ".pages");
  await mkdir(dir, { recursive: true });
  const file = pageFile(dir, `at-${designId}`);
  await writeFile(file, framePage(f, { swatch, fontFaces: files.fontFaces, yarnUrl: files.yarnUrl }), "utf8");
  const renderer = injected ?? (await openRenderer());
  const page = await renderer.newPage({ width: f.width, height: f.height ?? 900, scale: 1 });
  try {
    await page.goto(pathToFileURL(file).href);
    await page.evaluate(() => document.fonts.ready);
    const h = f.height ?? Math.min(MAX_SIDE, await page.evaluate(() => document.documentElement.scrollHeight));
    await page.setViewportSize({ width: f.width, height: h });
    return await page.evaluate(([px, py]) => {
      const el = document.elementFromPoint(px, py);
      if (!el || el === document.documentElement) return null;
      const name = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""}${[...e.classList].slice(0, 3).map((c) => `.${c}`).join("")}`;
      const path = []; for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) path.unshift(name(e));
      const html = el.outerHTML.replace(/\s+/g, " ");
      return { tag: name(el), path: path.join(" > "), text: (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 200), html: html.length > 600 ? `${html.slice(0, 600)}...` : html };
    }, [x * f.width, y * h]);
  } finally { await page.close(); await rm(file, { force: true }); if (!injected) await renderer.close(); }
}

/**
 * A picture for a model to read: a long page cut into columns side by side, then no more than
 * `max` pixels a side, as a model sees no more than that anyway.
 */
export async function forModel(png, { max = MODEL_MAX } = {}) {
  const img = sharp(png);
  const { width, height } = await img.metadata();
  let out = png;
  // As modelScale reckons it.
  if (height > width * TALL) {
    const tall = Math.ceil(width * 1.5);
    const n = Math.min(COLUMNS, Math.ceil(height / tall));
    const step = Math.ceil(height / n);
    const gap = Math.round(width * 0.04);
    const cols = await Promise.all(Array.from({ length: n }, (_, i) => sharp(png).extract({ left: 0, top: i * step, width, height: Math.min(step, height - i * step) }).png().toBuffer()));
    out = await sharp({ create: { width: n * width + (n - 1) * gap, height: step, channels: 4, background: "#ebe6de" } })
      .composite(cols.map((input, i) => ({ input, left: i * (width + gap), top: 0 }))).png().toBuffer();
  }
  return sharp(out).resize(max, max, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
}

/**
 * A design as files a developer can build from: a page per frame, the brand's tokens and
 * fonts, and the pictures it uses. Written to a folder under the project's .pages, which is
 * cleared of older ones each time. Returns the files, for a zip. With `sectionId`, only that
 * section: its frames, and the fonts and pictures they use.
 * @param {any} store
 * @param {string} designId
 * @param {{ sectionId?: string }} [opts]
 * @returns {Promise<{ name: string, entries: { name: string, path: string }[], dir: string, root: string, used: Map<string, string>, logo: string | undefined }>}
 */
export async function designCode(store, designId, { sectionId } = {}) {
  const design = designOrSection(getDesign(store, designId), sectionId);
  const swatch = activeSwatch(store, design.projectId);
  const files = filesFor(store, design.projectId, swatch);
  const pages = join(store.paths.projectDir(design.projectId), ".pages");
  await mkdir(pages, { recursive: true });
  for (const name of await readdir(pages).catch(() => [])) {
    if (!name.startsWith("code-")) continue;
    const at = join(pages, name);
    if (Date.now() - (await stat(at)).mtimeMs > 60 * 60_000) await rm(at, { recursive: true, force: true });
  }
  const dir = join(pages, `code-${designId}-${randomUUID()}`);
  await mkdir(dir, { recursive: true });
  const root = slug(design.title);
  const entries = [];
  const put = async (name, text) => { const at = join(dir, ...name.split("/")); await mkdir(join(at, ".."), { recursive: true }); await writeFile(at, text, "utf8"); entries.push({ name: `${root}/${name}`, path: at }); };

  // Fonts: the brand's bundled ones and any it uploaded, beside the pages.
  const fonts = [];
  const faces = [];
  for (const family of files.families) {
    const f = bundledFont(family);
    if (!f || fonts.includes(f.file)) continue;
    fonts.push(f.file);
    entries.push({ name: `${root}/fonts/${f.file}`, path: fontPath(f.file) });
  }
  faces.push(fontFaceCss(files.families, (file) => `../fonts/${file}`));
  for (const y of files.yarn.filter((x) => x.kind === "font")) {
    entries.push({ name: `${root}/fonts/${y.file}`, path: join(store.paths.yarnDir(y.projectId), y.file) });
    faces.push(`@font-face{font-family:"${(y.meta.family ?? y.name).replace(/"/g, "")}";src:url("../fonts/${y.file}");font-display:swap}`);
  }
  await put("tokens.css", `/* The brand, from its Swatch in knitted. Every page uses these. */\n${tokensCss(swatch).replace(/;/g, ";\n  ").replace("{", "{\n  ").replace(/\s*}$/, "\n}")}\n`);

  // Pictures from Yarn, named by what they are called there.
  const logo = swatch.logos.find((l) => l.use === "full")?.yarnId ?? swatch.logos[0]?.yarnId;
  const used = new Map();
  for (const s of design.sections) for (const f of s.frames) for (const ref of yarnIn(f.html, f.css)) {
    const id = ref === "logo" ? logo : ref;
    const y = id && files.byId.get(id);
    if (!y || used.has(id)) continue;
    let name = `${slug(y.name)}${extname(y.file).toLowerCase()}`;
    while ([...used.values()].includes(name)) name = `${slug(y.name)}-${used.size}${extname(y.file).toLowerCase()}`;
    used.set(id, name);
    entries.push({ name: `${root}/images/${name}`, path: join(store.paths.yarnDir(y.projectId), y.file) });
  }
  const ctx = { swatch, fontFaces: faces.join("\n"), tokensHref: "../tokens.css", yarnUrl: (id) => (used.has(id) ? `../images/${used.get(id)}` : undefined) };

  const contents = [];
  const byId = new Map(design.sections.flatMap((x) => x.frames).map((f) => [f.id, f]));
  const pageFile = new Map();
  // A sheet of several tabs: a folder for each tab, and in it a folder for each section.
  const many = !design.section && design.tabs.length > 1;
  const groups = many ? design.tabs.map((t) => ({ tab: t, sections: sectionsOn(design.sections, t.id) })) : [{ tab: null, sections: design.sections }];
  for (const [g, { tab, sections }] of groups.entries()) {
    if (tab) contents.push(`<h2>${esc(tab.name)}</h2>`);
    for (const [i, s] of sections.entries()) {
      const folder = `${tab ? `${String(g + 1).padStart(2, "0")}-${slug(tab.name)}/` : ""}${String(i + 1).padStart(2, "0")}-${slug(s.name)}`;
      const links = [];
      for (const [j, f] of s.frames.entries()) {
        // A piece is a pattern, a part or a picture from knitted, not code: it is in the sheet's picture.
        if (f.piece) { links.push(`<li>${esc(f.name)} <small>${esc(frameSize(f))}, from knitted: not code, so it is only in the picture of the sheet</small></li>`); continue; }
        // A page's phone version is that page: one responsive page, with its rules for a phone in it.
        const page = f.of && byId.get(f.of);
        if (page) { links.push(`<li>${esc(f.name)} <small>${esc(frameSize(f))}: ${pageFile.has(page.id) ? `<a href="${pageFile.get(page.id)}">${esc(page.name)}</a>` : esc(page.name)}, which fits a ${f.width <= 600 ? "phone" : "screen this wide"} by itself</small></li>`); continue; }
        const name = `${folder}/${String(j + 1).padStart(2, "0")}-${slug(f.name)}.html`;
        // A page made of layers fits any width: it is shown as a page, not at one width. What it
        // left empty is drawn on the sheet as a dashed box with its name, and left out of the page here.
        const put2 = f.layers && f.css.includes("[data-empty]") ? { ...f, css: `${f.css}\n${EMPTY_HIDE}` } : f;
        await put(name, framePage(put2, f.layers ? { ...ctx, fluid: true } : ctx).replace("overflow:hidden}", "}"));
        pageFile.set(f.id, name);
        links.push(`<li><a href="${name}">${esc(f.name)}</a> <small>${esc(frameSize(f))}</small>${f.note ? `<br><span>${esc(f.note)}</span>` : ""}</li>`);
      }
      contents.push(`<h${tab ? 3 : 2}>${esc(s.name)}</h${tab ? 3 : 2}>${s.note ? `<p>${esc(s.note)}</p>` : ""}<ul>${links.join("") || "<li>No frames</li>"}</ul>`);
    }
  }
  await put("index.html", `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(design.title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:720px;margin:48px auto;padding:0 24px}small,span{color:#666}li{margin:6px 0}</style></head><body><h1>${esc(design.title)}</h1><p>Every frame of the ${design.section ? "section" : "design"}, as a page. They use tokens.css, the brand's colours, fonts and corners, so a change there changes them all.</p>${contents.join("")}</body></html>`);
  await put("README.md", `# ${design.title}\n\n${design.section ? `The section ${design.section} of a design from knitted` : "A design from knitted"}: each frame is a page of HTML and CSS, in a folder for its ${many ? "tab and " : ""}section. Open index.html to see them all.\n\n- tokens.css holds the brand: \`${"--color-primary"}\` and the other colours, \`--font-display\`, \`--font-body\`, \`--font-mono\` and \`--radius\`. Build with these, not with the values.\n- fonts/ has the brand's fonts, and images/ the pictures the design uses.\n- A design shows one state of each screen. A menu open and a menu closed are two frames.\n${pageFile.size && [...byId.values()].some((f) => f.layers) ? "- A page made of layers is one page for every width: its rules for a tablet and a phone are in its CSS, and its phone version on the sheet is that same page.\n" : ""}`);
  return { name: `${root}.zip`, entries, dir, root, used, logo };
}

/**
 * The design, or with `sectionId` the design with only that section in it, and the name its
 * download goes by: "Website", or "Website, Pages".
 */
export function designOrSection(design, sectionId) {
  if (!sectionId) return { ...design, title: design.name, section: null };
  const s = findSection(design.sections, sectionId);
  return { ...design, sections: [s], title: `${design.name}, ${s.name}`, section: s.name };
}

// For the download of everything (design-bundle.mjs): the tiled capture and where the files are.
export { capture as captureTiles, filesFor as designFiles };
