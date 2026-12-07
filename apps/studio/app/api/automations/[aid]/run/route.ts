import { getAutomation } from "@knitted/core/node";
import { startAutomations } from "@knitted/agent";
import { ok, route, store } from "@/lib/server";
import { automationDeps } from "@/lib/automations";

export const dynamic = "force-dynamic";

// Run now: after the run going, if one is. The schedule stays as it is.
export const POST = route(async (_req: Request, { params }: { params: Promise<{ aid: string }> }) => {
  const { aid } = await params, s = store();
  getAutomation(s, aid);
  startAutomations(s, automationDeps()).runNow(aid);
  return ok({ queued: true }, 202);
});
