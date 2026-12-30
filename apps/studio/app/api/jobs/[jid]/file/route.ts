import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fail, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The file a finished download made (a design sheet's picture, code or everything). */
export const GET = route(async (_: Request, { params }: { params: Promise<{ jid: string }> }) => {
  const s = store();
  const job = s.getJob((await params).jid);
  const r = job.result as { name?: string; mime?: string } | null;
  if (job.kind !== "design-export" || job.status !== "done" || !r?.name) return fail(404, "not_found", "That download is not ready, or it is not a download.");
  // Built from the job's id and the name it made, never a path kept in the database.
  const file = join(s.paths.exportsDir, "design-exports", job.id, r.name.replace(/[\\/]/g, ""));
  // Looked at before the 200 goes out: a stream that fails after it cannot say 404.
  const size = await stat(file).then((x) => (x.isFile() ? x.size : null), () => null);
  if (size === null) return fail(404, "not_found", "That download is not here any more. Make it again.");
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { headers: { "content-type": r.mime ?? "application/octet-stream", "content-length": String(size), "cache-control": "no-store", "content-disposition": `attachment; filename="${r.name.replace(/"/g, "")}"` } });
});
