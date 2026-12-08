// Where the built runtime is, for the studio's server and the engine. Node only: a page loads
// the file itself (a file:// in a knit, /api/scene-runtime.js in the studio).

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// As with the fonts (packages/fonts src/index.mjs): in the studio's bundled server this file's
// own path is the one it had where it was built, so the folder is also looked for from where
// the server runs, apps/studio, two folders below the repo.
const here = (() => { try { return dirname(fileURLToPath(import.meta.url)); } catch { return undefined; } })();
const built = here && join(here, "..", "files");
export const sceneFilesDir = built && existsSync(built) ? built : join(process.cwd(), "..", "..", "packages", "scene", "files");
export const SCENE_RUNTIME_FILE = "scene-runtime.js";
export const sceneRuntimePath = join(sceneFilesDir, SCENE_RUNTIME_FILE);
