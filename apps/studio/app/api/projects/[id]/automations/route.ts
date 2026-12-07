import { z } from "zod";
import { createAutomation, listAutomations, listRuns } from "@knitted/core/node";
import { describeAutomation } from "@knitted/core";
import { body, ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";

// A project's automations: each with what it does in a sentence and its last run. A new one is saved off.
export const GET = route(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const s = store(), { id } = await params;
  return ok(listAutomations(s, id).map((a) => ({ ...a, says: describeAutomation(a), last: listRuns(s, a.id, { limit: 1 })[0] ?? null })));
});

const Post = z.object({ name: z.string().max(80), does: z.record(z.string(), z.unknown()).optional(), schedule: z.record(z.string(), z.unknown()).optional(), model: z.record(z.string(), z.unknown()).optional(), plan: z.record(z.string(), z.unknown()).optional(), output: z.record(z.string(), z.unknown()).optional(), limits: z.record(z.string(), z.unknown()).optional() });
export const POST = route(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  return ok(createAutomation(store(), id, await body(req, Post) as never, { by: "human" }), 201);
});
