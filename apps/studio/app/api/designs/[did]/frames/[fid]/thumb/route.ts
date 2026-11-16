import { designThumb } from "@knitted/engine";
import { frameRev } from "@knitted/core";
import { activeSwatch, codeHash, getDesign, getDesignMeta } from "@knitted/core/node";
import { brandKey } from "@/lib/design";
import { fail, route, store } from "@/lib/server";

export const dynamic = "force-dynamic";

/**
 * A frame as a small picture, for the board to show while it is small on screen. Asked for with
 * ?v=<the frame as drawn and the brand>, so it is kept by the window until one of those changes.
 */
export const GET = route(async (req: Request, { params }: { params: Promise<{ did: string; fid: string }> }) => {
  const { did, fid } = await params;
  try {
    const s = store();
    const { webp, height } = await designThumb(s, did, fid);
    // The window keeps a picture for good only when it is of the frame and brand its address names.
    // Asked for with an older address (a board a version behind), the picture is of the frame as it
    // is now: kept under the old address, it would show for that code if it ever came back.
    const v = new URL(req.url).searchParams.get("v");
    let versioned = false;
    if (v) {
      const d = getDesign(s, did);
      const f = d.sections.flatMap((x) => x.frames).find((x) => x.id === fid);
      // A piece's code is the thing it shows, which the sheet's outline works out; a frame's is its own.
      const meta = f?.piece ? getDesignMeta(s, did).sections.flatMap((x) => x.frames).find((x) => x.id === fid) : f && { code: codeHash(f.html, f.css), width: f.width, height: f.height };
      versioned = !!meta && v === `${frameRev(meta)}.${brandKey(activeSwatch(s, d.projectId))}`;
    }
    return new Response(new Uint8Array(webp), { headers: { "content-type": "image/webp", "x-frame-height": String(height), "cache-control": versioned ? "private, max-age=31536000, immutable" : "private, no-cache" } });
  } catch (e) {
    if ((e as { kind?: string }).kind === "renderer_unavailable") return fail(503, "renderer_unavailable", (e as Error).message);
    throw e;
  }
});
