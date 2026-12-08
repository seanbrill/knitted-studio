// Bundle the scene runtime with three.js into files/scene-runtime.js, one script with no imports.
// The result is COMMITTED, like the fonts: a packaged app has no node_modules, and a knit loads
// the file from disk. three.js is MIT (its licence is kept at the top of the file).
//
//   npm run build -w @knitted/scene

import { build } from "esbuild";
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// three's exports do not include its package.json: it is read from where npm puts it.
const { version } = JSON.parse(readFileSync(join(here, "../../node_modules/three/package.json"), "utf8"));
mkdirSync(join(here, "files"), { recursive: true });

await build({
  entryPoints: [join(here, "src/browser.mjs")],
  outfile: join(here, "files/scene-runtime.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "chrome120",
  minify: true,
  legalComments: "none",
  banner: { js: `/* knitted scene runtime. three.js ${version}, MIT License, Copyright 2010-2025 three.js authors. */` },
  logLevel: "warning",
});
console.log(`ok   files/scene-runtime.js (three.js ${version})`);
