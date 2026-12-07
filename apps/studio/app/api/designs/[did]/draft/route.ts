import { z } from "zod";
import { commitDraft, deleteDraftForGood, discardDraft } from "@knitted/core/node";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { body, ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ did: string }> };

// What the person does with a draft: commit it into a sheet of the project (or make it a sheet of
// its own), discard it to the Trash, or delete a discarded one for good, with its exported pictures.
const Act = z.union([
  z.object({ commit: z.object({ into: z.string().min(1), tabs: z.array(z.string()).max(50).optional(), sections: z.array(z.string()).max(200).optional(), tab: z.string().max(60).optional() }) }),
  z.object({ discard: z.literal(true) }),
  z.object({ forget: z.literal(true) }),
]);
export const POST = route(async (req: Request, { params }: Ctx) => {
  const { did } = await params;
  const b = await body(req, Act);
  const s = store();
  if ("commit" in b) { const r = commitDraft(s, did, b.commit); return ok({ said: r.said, already: !!r.already, designId: r.design.id, frames: r.frames }); }
  if ("discard" in b) return ok(discardDraft(s, did));
  deleteDraftForGood(s, did);
  await rm(join(s.paths.exportsDir, "designs", did), { recursive: true, force: true });
  return ok({ ok: true });
});
