import { z } from "zod";
import { cleanPostPlan } from "@knitted/core";
import { ValidationError, getPostPlan, postPlanSlots, setPostPlan } from "@knitted/core/node";
import { body, ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** The project's post plan, and its next times: free, or taken by what is scheduled already. */
export const GET = route(async (_: Request, { params }: Ctx) => {
  const id = (await params).id;
  return ok({ plan: getPostPlan(store(), id), slots: postPlanSlots(store(), id) });
});

const Change = z.object({
  accounts: z.array(z.string()).max(30).optional(),
  when: z.enum(["times", "spaced"]).optional(),
  times: z.array(z.string()).max(8).optional(),
  perDay: z.number().optional(), weekdays: z.boolean().optional(), everyDays: z.number().optional(), from: z.string().optional(),
  options: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  approve: z.enum(["post", "keep"]).optional(),
  /** Only say what the plan would be, and its next times: the dialog shows them as the person changes it. */
  dryRun: z.boolean().optional(),
}).strict();
/** Change the plan: what is not given stays. */
export const PUT = route(async (req: Request, { params }: Ctx) => {
  const id = (await params).id;
  const { dryRun, ...change } = await body(req, Change);
  if (dryRun) {
    let plan;
    try { plan = cleanPostPlan(change as never, getPostPlan(store(), id)); } catch (e) { throw new ValidationError((e as Error).message); }
    return ok({ plan, slots: postPlanSlots(store(), id, { plan }) });
  }
  const plan = setPostPlan(store(), id, change as never);
  return ok({ plan, slots: postPlanSlots(store(), id, { plan }) });
});
