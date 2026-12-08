// A small figure as a .glb, built by hand for tests: boxes for a body, a head with a nose (so its
// front and back differ), arms and legs, about 1.8 high, facing +Z with its left at +X. Rigged
// (`rig: true`) with Mixamo's bone names, each box moved by one bone, so a pose shows; `clips`
// adds animations by name (each lifts the left arm).

const BONES = [
  // name, parent, world position of its joint
  ["Hips", null, [0, 1.0, 0]],
  ["Spine", "Hips", [0, 1.05, 0]],
  ["Head", "Spine", [0, 1.53, 0]],
  ["LeftArm", "Spine", [0.25, 1.45, 0]],
  ["LeftForeArm", "LeftArm", [0.25, 1.17, 0]],
  ["RightArm", "Spine", [-0.25, 1.45, 0]],
  ["RightForeArm", "RightArm", [-0.25, 1.17, 0]],
  ["LeftUpLeg", "Hips", [0.1, 0.95, 0]],
  ["LeftLeg", "LeftUpLeg", [0.1, 0.5, 0]],
  ["RightUpLeg", "Hips", [-0.1, 0.95, 0]],
  ["RightLeg", "RightUpLeg", [-0.1, 0.5, 0]],
];
const BOXES = [
  // centre, size, bone, which material (0 body, 1 face)
  [[0, 1.25, 0], [0.36, 0.5, 0.2], "Spine", 0],
  [[0, 1.65, 0], [0.22, 0.24, 0.22], "Head", 0],
  [[0, 1.65, 0.13], [0.06, 0.06, 0.06], "Head", 1],
  [[0.25, 1.31, 0], [0.08, 0.28, 0.08], "LeftArm", 0],
  [[0.25, 1.03, 0], [0.07, 0.28, 0.07], "LeftForeArm", 0],
  [[-0.25, 1.31, 0], [0.08, 0.28, 0.08], "RightArm", 0],
  [[-0.25, 1.03, 0], [0.07, 0.28, 0.07], "RightForeArm", 0],
  [[0.1, 0.725, 0], [0.12, 0.45, 0.12], "LeftUpLeg", 0],
  [[0.1, 0.275, 0], [0.1, 0.45, 0.1], "LeftLeg", 0],
  [[-0.1, 0.725, 0], [0.12, 0.45, 0.12], "RightUpLeg", 0],
  [[-0.1, 0.275, 0], [0.1, 0.45, 0.1], "RightLeg", 0],
];
const FACES = [
  [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
  [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [0, 0, -1], [1, 0, 0]],
  [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
];

const hexRgb = (h) => [1, 3, 5].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2);

/** @param {{ rig?: boolean, clips?: string[], color?: string, prefix?: string, bones?: string[] }} [o] */
export function makeGlb({ rig = true, clips = [], color = "#e85d2a", prefix = "mixamorig:", bones: only } = {}) {
  const bones = only ? BONES.filter(([n]) => only.includes(n)) : BONES;
  const boneIndex = new Map(bones.map(([n], i) => [n, i]));
  const prims = [[], []].map(() => ({ pos: [], nrm: [], jnt: [], wgt: [], idx: [] }));
  for (const [c, s, bone, mat] of BOXES) {
    const p = prims[mat], b = boneIndex.get(bone) ?? 0;
    for (const [n, u, v] of FACES) {
      const base = p.pos.length / 3;
      for (const [a, bb] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        for (let k = 0; k < 3; k++) p.pos.push(c[k] + (n[k] * s[k]) / 2 + (u[k] * a * s[k]) / 2 + (v[k] * bb * s[k]) / 2);
        p.nrm.push(...n); p.jnt.push(b, 0, 0, 0); p.wgt.push(1, 0, 0, 0);
      }
      // Wound so the face's outside is the front.
      const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const out = cross[0] * n[0] + cross[1] * n[1] + cross[2] * n[2] > 0;
      p.idx.push(...(out ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]).map((i) => base + i));
    }
  }
  const chunks = [], bufferViews = [], accessors = [];
  let offset = 0;
  const add = (typed, target) => {
    const bytes = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
    const pad = (4 - (bytes.length % 4)) % 4;
    chunks.push(bytes, Buffer.alloc(pad));
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, ...(target ? { target } : {}) });
    offset += bytes.length + pad;
    return bufferViews.length - 1;
  };
  const accessor = (a) => { accessors.push(a); return accessors.length - 1; };
  const primitives = prims.map((p, mat) => {
    const xs = [0, 1, 2].map((k) => p.pos.filter((_, i) => i % 3 === k));
    const attributes = {
      POSITION: accessor({ bufferView: add(new Float32Array(p.pos), 34962), componentType: 5126, count: p.pos.length / 3, type: "VEC3", min: xs.map((x) => Math.min(...x)), max: xs.map((x) => Math.max(...x)) }),
      NORMAL: accessor({ bufferView: add(new Float32Array(p.nrm), 34962), componentType: 5126, count: p.nrm.length / 3, type: "VEC3" }),
    };
    if (rig) {
      attributes.JOINTS_0 = accessor({ bufferView: add(new Uint8Array(p.jnt), 34962), componentType: 5121, count: p.jnt.length / 4, type: "VEC4" });
      attributes.WEIGHTS_0 = accessor({ bufferView: add(new Float32Array(p.wgt), 34962), componentType: 5126, count: p.wgt.length / 4, type: "VEC4" });
    }
    return { attributes, indices: accessor({ bufferView: add(new Uint16Array(p.idx), 34963), componentType: 5123, count: p.idx.length, type: "SCALAR" }), material: mat };
  });
  const world = new Map(bones.map(([n, , w]) => [n, w]));
  const nodes = [{ name: "Body", mesh: 0, ...(rig ? { skin: 0 } : {}) }];
  const first = nodes.length;
  for (const [n, parent, w] of bones) {
    const pw = parent && world.get(parent) ? world.get(parent) : [0, 0, 0];
    nodes.push({ name: `${prefix}${n}`, translation: w.map((x, k) => x - pw[k]) });
  }
  bones.forEach(([n, parent]) => {
    if (!parent || !boneIndex.has(parent)) return;
    const pn = nodes[first + boneIndex.get(parent)];
    (pn.children ??= []).push(first + boneIndex.get(n));
  });
  const json = {
    asset: { version: "2.0", generator: "knitted tests" },
    scene: 0,
    scenes: [{ nodes: rig ? [0, first] : [0] }],
    nodes: rig ? nodes : [nodes[0]],
    meshes: [{ name: "Figure", primitives }],
    materials: [
      { name: "Body", pbrMetallicRoughness: { baseColorFactor: [...hexRgb(color), 1], metallicFactor: 0, roughnessFactor: 0.7 } },
      { name: "Face", pbrMetallicRoughness: { baseColorFactor: [0.02, 0.02, 0.02, 1], metallicFactor: 0, roughnessFactor: 0.5 } },
    ],
    accessors, bufferViews, buffers: [],
  };
  if (rig) {
    const ibm = new Float32Array(bones.length * 16);
    bones.forEach(([, , w], i) => { ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -w[0], -w[1], -w[2], 1], i * 16); });
    json.skins = [{ joints: bones.map((_, i) => first + i), skeleton: first, inverseBindMatrices: accessor({ bufferView: add(ibm), componentType: 5126, count: bones.length, type: "MAT4" }) }];
    const arm = boneIndex.get("LeftArm");
    if (clips.length && arm !== undefined) {
      const times = accessor({ bufferView: add(new Float32Array([0, 1])), componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1] });
      const s = Math.sin(Math.PI / 4), c = Math.cos(Math.PI / 4);
      const rots = accessor({ bufferView: add(new Float32Array([0, 0, 0, 1, 0, 0, s, c])), componentType: 5126, count: 2, type: "VEC4" });
      json.animations = clips.map((name) => ({ name, samplers: [{ input: times, output: rots, interpolation: "LINEAR" }], channels: [{ sampler: 0, target: { node: first + arm, path: "rotation" } }] }));
    }
  }
  const bin = Buffer.concat(chunks);
  json.buffers = [{ byteLength: bin.length }];
  let text = Buffer.from(JSON.stringify(json), "utf8");
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + text.length + 8 + bin.length, 8);
  const ch = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
  return Buffer.concat([header, ch(0x4e4f534a, text), ch(0x004e4942, bin)]);
}

/** The same figure as a .gltf that loads its buffer from a file beside it: one knitted refuses. */
export function makeOutsideGltf() {
  return Buffer.from(JSON.stringify({ asset: { version: "2.0" }, buffers: [{ uri: "figure.bin", byteLength: 10 }], images: [{ uri: "skin.png" }] }));
}
