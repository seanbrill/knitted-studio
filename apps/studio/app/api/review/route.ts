import { z } from "zod";
import { countKnits, getAutomation, getRun, listReview, reviewCounts, reviewKnits, withVersions, type KnitRecord } from "@knitted/core/node";
import { body, ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";

/** What made a knit waiting in Review: an automation's run, or else its pattern. */
function madeBy(k: KnitRecord) {
  const s = store();
  let automation: { id: string; name: string } | null = null, run: { id: string; startedAt: string } | null = null;
  if (k.automationId) try { const a = getAutomation(s, k.automationId); automation = { id: a.id, name: a.name }; } catch { /* deleted since */ }
  if (k.runId) try { const r = getRun(s, k.runId); run = { id: r.id, startedAt: r.startedAt }; } catch { /* gone with its automation */ }
  return { automation, run };
}

/**
 * What waits in Review, the first made first: one project's (`?project=`), or every project's.
 * `?only=counts`: how many wait in each project, for the nav.
 */
export const GET = route(async (req: Request) => {
  const q = new URL(req.url).searchParams;
  const s = store();
  const counts = reviewCounts(s);
  // A project in the Trash waits for nobody.
  const live = new Set(s.listProjects().map((p) => p.id));
  for (const id of Object.keys(counts)) if (!live.has(id)) delete counts[id];
  const total = Object.values(counts).reduce((n, c) => n + c, 0);
  if (q.get("only") === "counts") return ok({ counts, total });
  const project = q.get("project") ?? undefined;
  const names = new Map(s.listProjects().map((p) => [p.id, p.name]));
  const knits = withVersions(s, listReview(s, project)).map((k) => ({ ...k, projectName: names.get(k.projectId) ?? "", madeBy: madeBy(k) }));
  return ok({ knits, counts, total: project ? countKnits(s, project, { review: "waiting" }) : total });
});

const Move = z.object({ ids: z.array(z.string()).min(1).max(500), to: z.enum(["trash", "keep", "post", "waiting"]) }).strict();
/** Move knits in Review: to the Trash, approved to keep or to post, or back to waiting. What it answers undoes it. */
export const POST = route(async (req: Request) => {
  const { ids, to } = await body(req, Move);
  return ok(reviewKnits(store(), ids, to));
});
