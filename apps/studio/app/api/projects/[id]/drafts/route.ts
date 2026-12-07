import { designMeta, listDrafts, trashDays } from "@knitted/core/node";
import { ok, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

// A project's drafts, behind Designs' Drafts switch: those open, as cards, and those discarded and
// still in the Trash, with the day each goes for good (null when the Trash keeps things until emptied).
export const GET = route(async (_: Request, { params }: Ctx) => {
  const s = store();
  const { open, discarded } = listDrafts(s, (await params).id);
  const days = trashDays(s);
  return ok({
    open: open.map((d) => designMeta(s, d)),
    discarded: discarded.map((d) => ({ id: d.id, name: d.name, label: d.draft!.label, owner: d.draft!.owner, discardedAt: d.draft!.discardedAt!,
      until: days ? new Date(Date.parse(d.draft!.discardedAt!) + days * 86_400_000).toISOString() : null })),
  });
});
