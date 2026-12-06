// Writes packages/core/src/layer-icons.ts: the icons a page's icon layer can show, as SVG inside a
// 24 by 24 box, taken from Lucide (ISC licence) so the core draws them without React.
// Run it again after adding a name to NAMES: node scripts/gen-layer-icons.mjs

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const NAMES = [
  "house", "menu", "search", "shopping-cart", "shopping-bag", "user", "users", "heart", "star", "mail", "phone", "map-pin",
  "calendar", "clock", "play", "circle-play", "download", "upload", "external-link", "chevron-right", "chevron-left",
  "chevron-down", "chevron-up", "arrow-right", "arrow-left", "arrow-up-right", "check", "circle-check", "x", "plus", "minus",
  "info", "triangle-alert", "lock", "shield-check", "zap", "globe", "image", "camera", "music", "headphones",
  "message-circle", "send", "share-2", "settings", "credit-card", "truck", "package", "gift", "tag", "bell", "bookmark",
  "eye", "sparkles", "rocket", "leaf", "coffee", "sun", "moon", "quote", "chart-column", "briefcase", "book-open", "code", "layers",
];

const dir = join(import.meta.dirname, "..", "node_modules", "lucide-react", "dist", "esm", "icons");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const out = {};
for (const name of NAMES) {
  // A renamed icon's old name only passes its component on: its data is under the new name.
  let file = `${name}.mjs`;
  for (let to; (to = readFileSync(join(dir, file), "utf8").match(/export \{ default \} from '\.\/([^']+)'/)); ) file = to[1];
  const { __iconData: data } = await import(pathToFileURL(join(dir, file)).href);
  if (!data?.node) throw new Error(`No icon data in ${name}`);
  out[name] = data.node.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([k]) => k !== "key").map(([k, v]) => `${k}="${esc(v)}"`).join(" ")}/>`).join("");
}
const body = Object.entries(out).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join("\n");
writeFileSync(join(import.meta.dirname, "..", "packages", "core", "src", "layer-icons.ts"), `// Made by scripts/gen-layer-icons.mjs from Lucide (https://lucide.dev, ISC licence). Do not edit by hand.

/** The icons an icon layer can show: what goes inside a 24 by 24 SVG drawn with currentColor strokes. */
export const LAYER_ICONS: Record<string, string> = {
${body}
};
`);
console.log(`${NAMES.length} icons`);
