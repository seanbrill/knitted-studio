// A 3D model of a character made from its pictures (December plan, phase 11b), as the browser
// sees it: who makes them, where their keys come from, and what one costs. Browser-safe: the
// making is make3d.ts, on the server.
//
// Prices are the providers' published ones on 2026-12-08, in US dollars: Tripo's per model and
// rig from its credits (1 credit = $0.01); Meshy's in credits, at its Pro plan's $20 for 1,000.

export type Model3dProvider = "tripo" | "meshy";
export const MODEL3D_PROVIDERS: Model3dProvider[] = ["tripo", "meshy"];

export interface Model3dSource {
  provider: Model3dProvider;
  name: string;
  keyUrl: string;
  /** The model a new one is made with. */
  model: string;
  /** How many of the character's pictures it works from. */
  pictures: number;
  price: { model: number; rig: number };
  notes: string[];
}

export const MODEL3D_SOURCES: Record<Model3dProvider, Model3dSource> = {
  tripo: {
    provider: "tripo", name: "Tripo", keyUrl: "https://developers.tripo3d.ai/en/keys", model: "v3.1-20260211", pictures: 1,
    price: { model: 0.3, rig: 0.25 },
    notes: [
      "Paid from your Tripo credits: about $0.30 a model, and $0.25 for its rig.",
      "It works from the character's front picture.",
      "Tripo keeps what it makes for 7 days; knitted keeps the model in Yarn.",
    ],
  },
  meshy: {
    provider: "meshy", name: "Meshy", keyUrl: "https://www.meshy.ai/developers/keys", model: "latest", pictures: 4,
    price: { model: 0.6, rig: 0.12 },
    notes: [
      "Its API needs a Meshy Pro plan or higher.",
      "Paid in Meshy credits: 30 a model, and 6 to check and make its rig, about $0.72 on Pro.",
      "It works from up to four of the character's pictures, front first.",
    ],
  },
};

/** The views a model is made from, in the order they are sent: the front always first. */
export const MODEL3D_VIEWS = ["front", "three-quarter", "side", "back"] as const;

export const model3dKey = (p: Model3dProvider) => `gen_${p}`;

/** What one costs, rigged or not. */
export const model3dCost = (p: Model3dProvider, rig: boolean) => MODEL3D_SOURCES[p].price.model + (rig ? MODEL3D_SOURCES[p].price.rig : 0);
