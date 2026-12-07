import { z } from "zod";
import { decideBrief } from "@knitted/core/node";
import { body, ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";

// A change to the Brief an automation made, waiting in Review: applied (Undo on the Brief puts the one before back), or let go.
const Post = z.object({ to: z.enum(["apply", "discard"]) });
export const POST = route(async (req: Request, { params }: { params: Promise<{ rid: string }> }) => {
  const { rid } = await params;
  return ok(decideBrief(store(), rid, (await body(req, Post)).to));
});
