// A 3D model file (glTF 2.0, as one .glb, or a .gltf with everything inside it), read for what
// knitted needs to know before it keeps one in Yarn (December plan, phase 9b's 3D files, which
// 11b's made models land in): that it is one, that it loads nothing from elsewhere, how many
// triangles it has, its clips by name, and whether it has a rig, and whose bone names. Pure.

export const MODEL_MAX_BYTES = 50 * 1024 * 1024;

export interface ModelFacts {
  triangles: number;
  /** Its animations, by name. */
  clips: string[];
  /** The bones of its rig, 0 when it has none. */
  bones: number;
  rigged: boolean;
  /** "mixamo" when its bones are named as Mixamo's (as Tripo's and Meshy's rigs are, asked so), so knitted's poses fit it. */
  skeleton: "mixamo" | "other" | null;
  /** Its bones' names, as they are in the file: what a pose turns. */
  boneNames: string[];
}

type Json = Record<string, unknown>;
const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

/** Reads a .glb's JSON, or a .gltf's. Throws in words when it is not one knitted can use. */
export function readModelJson(bytes: Uint8Array): { json: Json; glb: boolean } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength >= 12 && dv.getUint32(0, true) === 0x46546c67) {
    const version = dv.getUint32(4, true);
    if (version !== 2) throw new Error(`That is a glTF ${version} file. knitted reads glTF 2.0: export it again as GLB from your 3D app.`);
    if (bytes.byteLength < 20) throw new Error("That .glb file is cut short.");
    const len = dv.getUint32(12, true), type = dv.getUint32(16, true);
    if (type !== 0x4e4f534a || 20 + len > bytes.byteLength) throw new Error("That .glb file is damaged: its description could not be read.");
    try { return { json: JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len))) as Json, glb: true }; }
    catch { throw new Error("That .glb file is damaged: its description could not be read."); }
  }
  let json: Json;
  try { json = JSON.parse(new TextDecoder().decode(bytes)) as Json; } catch { throw new Error("That file is not a 3D model knitted can read: give it a .glb, glTF 2.0."); }
  if (!json || typeof json !== "object" || !json.asset) throw new Error("That file is not a 3D model knitted can read: give it a .glb, glTF 2.0.");
  return { json, glb: false };
}

const BONE = (n: string) => n.replace(/^.*[:|]/, "").replace(/^mixamorig_?/i, "").toLowerCase();
const MIXAMO = ["hips", "spine", "head", "leftarm", "leftforearm", "rightarm", "rightforearm", "leftupleg", "leftleg", "rightupleg", "rightleg"];

/** What a model file holds, and whether knitted can keep it. Throws in words. */
export function modelFacts(bytes: Uint8Array): ModelFacts {
  const { json, glb } = readModelJson(bytes);
  const asset = (json.asset ?? {}) as Json;
  if (!String(asset.version ?? "").startsWith("2")) throw new Error(`That model says it is glTF ${String(asset.version ?? "of no version")}. knitted reads glTF 2.0.`);
  // Nothing from elsewhere: every buffer and picture inside the file.
  const outside: string[] = [];
  arr(json.buffers).forEach((b, i) => {
    if (b.uri === undefined) { if (!(glb && i === 0)) outside.push(`buffer ${i}`); return; }
    if (!/^data:/i.test(String(b.uri))) outside.push(String(b.uri));
  });
  for (const im of arr(json.images)) if (im.uri !== undefined && !/^data:/i.test(String(im.uri))) outside.push(String(im.uri));
  if (outside.length) throw new Error(`That model loads ${outside.length === 1 ? "a file" : `${outside.length} files`} from elsewhere (${outside.slice(0, 3).join(", ")}). Export it as one .glb with its textures inside.`);
  const used = arr(json.extensionsRequired).map(String).filter((e) => e !== "KHR_materials_unlit" && e !== "KHR_texture_transform" && e !== "KHR_mesh_quantization" && e !== "KHR_draco_mesh_compression" && e !== "EXT_meshopt_compression");
  if (used.length) throw new Error(`That model needs ${used.join(", ")}, which knitted's 3D runtime does not read. Export it without ${used.length === 1 ? "it" : "them"}.`);

  const accessors = arr(json.accessors), meshes = arr(json.meshes), nodes = arr(json.nodes);
  const meshTriangles = meshes.map((m) => arr(m.primitives).reduce((n, p) => {
    const mode = p.mode === undefined ? 4 : Number(p.mode);
    const attrs = (p.attributes ?? {}) as Json;
    const at = p.indices !== undefined ? accessors[Number(p.indices)] : accessors[Number(attrs.POSITION)];
    const count = Number(at?.count ?? 0);
    return n + (mode === 4 ? Math.floor(count / 3) : mode === 5 || mode === 6 ? Math.max(0, count - 2) : 0);
  }, 0));
  const refs = nodes.filter((n) => n.mesh !== undefined).map((n) => Number(n.mesh));
  const triangles = refs.length ? refs.reduce((t, m) => t + (meshTriangles[m] ?? 0), 0) : meshTriangles.reduce((a, b) => a + b, 0);
  const clips = arr(json.animations).map((a, i) => (typeof a.name === "string" && a.name.trim() ? a.name.trim() : `Clip ${i + 1}`));
  const joints = new Set<number>();
  for (const s of arr(json.skins)) for (const j of arr(s.joints) as unknown as number[]) joints.add(Number(j));
  const boneNames = [...joints].map((j) => String(nodes[j]?.name ?? `bone ${j}`));
  const have = new Set(boneNames.map(BONE));
  const skeleton = !joints.size ? null : MIXAMO.every((b) => have.has(b)) ? "mixamo" : "other";
  return { triangles, clips, bones: joints.size, rigged: joints.size > 0, skeleton, boneNames };
}

/** A model's size in words, for a list: "24,800 triangles, rigged, 2 clips". */
export function modelWords(f: Pick<ModelFacts, "triangles" | "rigged" | "clips">): string {
  const t = f.triangles >= 1e6 ? `${(f.triangles / 1e6).toFixed(1)} million triangles` : `${f.triangles.toLocaleString("en-US")} triangles`;
  return [t, f.rigged ? "rigged" : "", f.clips.length ? `${f.clips.length} ${f.clips.length === 1 ? "clip" : "clips"}` : ""].filter(Boolean).join(", ");
}
