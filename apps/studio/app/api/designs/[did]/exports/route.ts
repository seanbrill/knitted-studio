import { z } from "zod";
import { startExportJob } from "@knitted/engine";
import { body, ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";

const Spec = z.object({ kind: z.enum(["picture", "pictures", "code", "bundle"]), tab: z.string().optional(), section: z.string().optional(), frame: z.string().optional(), scale: z.union([z.literal(1), z.literal(2)]).optional() });

/**
 * Start a download of the sheet as a job: a picture (of the sheet, a tab, a section or a frame), a
 * picture of each section, the code, or everything. Answers at once with the job, which says its
 * progress and then, done, the file at /api/jobs/<id>/file, or failed, why.
 */
export const POST = route(async (req: Request, { params }: { params: Promise<{ did: string }> }) => {
  const b = await body(req, Spec);
  return ok(startExportJob(store(), { designId: (await params).did, ...b }), 202);
});
