import { z } from "zod";
import { ensureLocalModel, localRuntime, stopLocalModel, testSpeed } from "@/lib/local";
import { body, ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";

// The model running on this computer: start one, stop it, or time it here.
export const GET = route(async () => ok(localRuntime(store()).status()));

const Post = z.object({ action: z.enum(["start", "stop", "speed"]), model: z.string().max(80).optional() });
export const POST = route(async (req: Request) => {
  const s = store();
  const b = await body(req, Post);
  if (b.action === "stop") { await stopLocalModel(s); return ok(localRuntime(s).status()); }
  if (b.action === "speed") return ok(await testSpeed(s, b.model));
  return ok(await ensureLocalModel(s, b.model));
});
