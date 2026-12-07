import { removeLocalModel, startDownload } from "@/lib/local";
import { ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

// Download a model (and the runtime, the first time) as a job; pause it with DELETE /api/jobs/<job>.
export const POST = route(async (_: Request, { params }: Ctx) => ok(await startDownload(store(), (await params).id), 202));

// Remove a downloaded model and the files no other downloaded model uses.
export const DELETE = route(async (_: Request, { params }: Ctx) => ok(await removeLocalModel(store(), (await params).id)));
