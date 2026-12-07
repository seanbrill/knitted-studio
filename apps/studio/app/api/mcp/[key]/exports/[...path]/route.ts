// export_design's pictures, fetched by a model's app over HTTP: under the MCP address's own key,
// so only what has the address gets them, and only for a day after each export. The link a model
// is given is /api/mcp/<key>/exports/designs/<designId>/<file>; exporting again makes a new day.

import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { EXPORT_LINK_MS } from "@knitted/mcp/tools";
import { isMcpKey } from "@/lib/mcp-key";
import { fail, store } from "@/lib/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ key: string; path: string[] }> };

const TYPES: Record<string, string> = { png: "image/png", webp: "image/webp" };

export async function GET(_req: Request, { params }: Ctx) {
  const { key, path } = await params;
  if (!isMcpKey(key)) return fail(404, "not_found", "There is nothing at this address. Copy the current one from Settings, Model.");
  // designs/<designId>/<file>: an id and a name as export_design writes them, nothing that walks out of the folder.
  const [kind, designId, file, ...more] = path ?? [];
  const ext = /^[fs]\d+-v\d+-[123]x\.(png|webp)$/.exec(file ?? "")?.[1];
  if (kind !== "designs" || more.length || !/^ds_[\w]+$/.test(designId ?? "") || !ext) return fail(404, "not_found", "There is no exported picture at this address.");
  const at = join(store().paths.exportsDir, "designs", designId, file);
  const st = await stat(at).catch(() => null);
  if (!st?.isFile()) return fail(404, "not_found", "There is no exported picture at this address. export_design saves one.");
  if (Date.now() - st.mtimeMs > EXPORT_LINK_MS) return fail(410, "gone", "This link lasted a day and has run out. Call export_design again for a new one.");
  return new Response(new Uint8Array(await readFile(at)), { headers: { "content-type": TYPES[ext], "cache-control": "no-store", "content-length": String(st.size) } });
}
