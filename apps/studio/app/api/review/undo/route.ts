import { z } from "zod";
import { undoReview } from "@knitted/core/node";
import { body, ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";

const Was = z.object({
  id: z.string(), files: z.array(z.string()),
  review: z.enum(["waiting", "approved"]).nullable(), approvedTo: z.enum(["keep", "post"]).nullable(), reviewedAt: z.string().nullable(),
  note: z.string().nullable().optional(),
  trashed: z.array(z.string()), posts: z.array(z.string()),
});
/** Undo moves made in Review, as their answers said them: the last first. */
export const POST = route(async (req: Request) => {
  const { was } = await body(req, z.object({ was: z.array(Was).min(1).max(500) }).strict());
  return ok(undoReview(store(), was));
});
