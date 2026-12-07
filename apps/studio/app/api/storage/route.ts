import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { ValidationError, setTrashDays, trashDays } from "@knitted/core/node";
import { body, ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";

function size(dir: string): number {
  let total = 0;
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      total += e.isDirectory() ? size(p) : statSync(p).size;
    }
  } catch {}
  return total;
}

export const GET = route(() => {
  const s = store();
  return ok({ root: s.paths.root, bytes: size(s.paths.root), projects: s.listProjects().length, trashDays: trashDays(s) });
});

/** How many days a knit stays in the Trash: 7, 30 or 90, or 0 for until the person empties it. */
export const PUT = route(async (req: Request) => {
  const { trashDays: days } = await body(req, z.object({ trashDays: z.number() }).strict());
  try { return ok({ trashDays: setTrashDays(store(), days) }); } catch (e) { throw new ValidationError((e as Error).message); }
});
