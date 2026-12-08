import { readFileSync } from "node:fs";
import { sceneRuntimePath } from "@knitted/scene";

// knitted's 3D runtime (packages/scene), for pattern pages in the editor and the cards. The same
// file a knit loads from disk. It changes only with a new knitted, so an hour in the cache is safe.
export async function GET() {
  return new Response(readFileSync(sceneRuntimePath), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
