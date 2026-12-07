import { z } from "zod";
import { localView, saveLocalSettings } from "@/lib/local";
import { body, ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";

// Models on this computer: what it has, the models grouped by how they fit, what is downloaded,
// what is running and what it is used for. `use` picks what Recommended is for.
export const GET = route(async (req: Request) => {
  const use = new URL(req.url).searchParams.get("use");
  return ok(await localView(store(), use === "pages" || use === "everything" ? use : "small"));
});

const Put = z.object({ use: z.enum(["everything", "small", "nothing"]).optional(), model: z.string().max(80).nullable().optional() });
export const PUT = route(async (req: Request) => {
  const s = store();
  await saveLocalSettings(s, await body(req, Put));
  return ok(await localView(s));
});
