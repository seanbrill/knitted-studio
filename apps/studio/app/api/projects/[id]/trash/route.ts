import { z } from "zod";
import { emptyTrash, listTrash, restoreKnits, trashDays } from "@knitted/core/node";
import { body, ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** What is in the project's Trash, the last trashed first, its size, and how many days things stay. */
export const GET = route(async (_: Request, { params }: Ctx) => {
  const id = (await params).id;
  store().getProject(id);
  return ok({ ...listTrash(store(), id), days: trashDays(store()) });
});

const Act = z.discriminatedUnion("action", [
  z.object({ action: z.literal("restore"), ids: z.array(z.string()).min(1).max(5000) }).strict(),
  /** Delete for good: these files, or everything in the project's Trash. Only a person does this. */
  z.object({ action: z.literal("empty"), ids: z.array(z.string()).min(1).max(5000).optional() }).strict(),
]);
export const POST = route(async (req: Request, { params }: Ctx) => {
  const id = (await params).id;
  const a = await body(req, Act);
  const s = store();
  // Only this project's files: an id from another project is left alone.
  const mine = (ids: string[]) => ids.filter((k) => (s.db.prepare("select project_id from knits where id = ?").get(k) as { project_id?: string } | undefined)?.project_id === id);
  if (a.action === "restore") return ok({ restored: restoreKnits(s, mine(a.ids)) });
  return ok(await emptyTrash(s, { projectId: id, ids: a.ids ? mine(a.ids) : undefined }));
});
