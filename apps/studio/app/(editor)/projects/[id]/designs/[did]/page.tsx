import { notFound } from "next/navigation";
import { activeSwatch, getDesign, getDesignMeta } from "@knitted/core/node";
import { DesignBoard } from "@/components/DesignBoard";
import { store } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ did: string }> }) {
  try { return { title: getDesign(store(), (await params).did).name }; } catch { return { title: "Design" }; }
}

export default async function Page({ params, searchParams }: { params: Promise<{ id: string; did: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id, did } = await params;
  // The tab a link opens: by its id or name.
  const { tab } = await searchParams;
  let design;
  try {
    // Without its code: the board asks for each frame's as it draws it.
    design = getDesignMeta(store(), did);
  } catch (e) {
    if ((e as { kind?: string }).kind === "not_found") notFound();
    throw e;
  }
  if (design.projectId !== id || design.deletedAt) notFound();
  return <DesignBoard projectId={id} initial={design} swatch={activeSwatch(store(), id)} initialTab={typeof tab === "string" ? tab : undefined} />;
}
