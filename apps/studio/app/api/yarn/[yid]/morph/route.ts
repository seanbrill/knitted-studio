import { drawingMorph } from "@knitted/core/node";
import { ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";

/** One drawing becoming another (?to=<yarn id>): the morph preset's plan, which the editor plays. */
export const GET = route(async (req: Request, { params }: { params: Promise<{ yid: string }> }) => {
  const to = new URL(req.url).searchParams.get("to") ?? "";
  return ok(await drawingMorph(store(), (await params).yid, to));
});
