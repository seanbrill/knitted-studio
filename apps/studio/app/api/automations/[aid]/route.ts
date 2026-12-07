import { z } from "zod";
import { deleteAutomation, getAutomation, listRuns, setAutomationEnabled, updateAutomation } from "@knitted/core/node";
import { describeAutomation } from "@knitted/core";
import { body, ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";

type P = { params: Promise<{ aid: string }> };
const view = (aid: string) => { const s = store(), a = getAutomation(s, aid); return { ...a, says: describeAutomation(a), runs: listRuns(s, aid, { limit: 20 }) }; };

// One automation, with what it does in a sentence and its runs, the newest first.
export const GET = route(async (_req: Request, { params }: P) => ok(view((await params).aid)));

// Changed, or turned on and off: on runs from the next time its schedule gives.
const Patch = z.object({ on: z.boolean().optional(), name: z.string().max(80).optional(), does: z.record(z.string(), z.unknown()).optional(), schedule: z.record(z.string(), z.unknown()).optional(), model: z.record(z.string(), z.unknown()).optional(), plan: z.record(z.string(), z.unknown()).optional(), output: z.record(z.string(), z.unknown()).optional(), limits: z.record(z.string(), z.unknown()).optional() });
export const PATCH = route(async (req: Request, { params }: P) => {
  const { aid } = await params, s = store();
  const { on, ...change } = await body(req, Patch);
  if (Object.keys(change).length) updateAutomation(s, aid, change as never, { by: "human" });
  if (on !== undefined) setAutomationEnabled(s, aid, on);
  return ok(view(aid));
});

export const DELETE = route(async (_req: Request, { params }: P) => { deleteAutomation(store(), (await params).aid); return ok({ deleted: true }); });
