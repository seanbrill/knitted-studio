import { localLog } from "@/lib/local";
import { ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";

// The model runtime's log, its last lines, for Settings.
export const GET = route(async () => ok({ lines: await localLog(store()) }));
