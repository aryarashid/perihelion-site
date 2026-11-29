/**
 * A small GLB reader. It takes the binary glTF that `scripts/assets/bake.py`
 * writes and returns plain arrays the renderer can upload. It handles what
 * that exporter produces and nothing more: triangle primitives, float
 * positions, normals and texcoords, u16 or u32 indices, node transforms, and
 * one embedded base colour, normal, and metal-rough image per material.
 * No Draco, no KTX2, no skins, no animation.
 */

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readChunks(buffer) {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== GLB_MAGIC) throw new Error("not a GLB");
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset < buffer.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, start, length)));
    else if (type === CHUNK_BIN) bin = buffer.slice(start, start + length);
    offset = start + length;
  }
  if (!json || !bin) throw new Error("GLB is missing a chunk");
  return { json, bin };
}

function accessor(json, bin, index) {
  const acc = json.accessors[index];
  const viewInfo = json.bufferViews[acc.bufferView];
  const size = COMPONENTS[acc.type];
  const byteOffset = (viewInfo.byteOffset || 0) + (acc.byteOffset || 0);
  const Kind = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[acc.componentType];
  if (!Kind) throw new Error(`component type ${acc.componentType}`);
  const stride = viewInfo.byteStride || 0;
  const tight = size * Kind.BYTES_PER_ELEMENT;
  if (!stride || stride === tight) return new Kind(bin, byteOffset, acc.count * size).slice();
  const out = new Kind(acc.count * size);
  const step = stride / Kind.BYTES_PER_ELEMENT;
  const src = new Kind(bin, byteOffset, (acc.count - 1) * step + size);
  for (let i = 0; i < acc.count; i++) for (let c = 0; c < size; c++) out[i * size + c] = src[i * step + c];
  return out;
}

function matFromNode(node) {
  if (node.matrix) return Float32Array.from(node.matrix);
  const [tx, ty, tz] = node.translation || [0, 0, 0];
  const [x, y, z, w] = node.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale || [1, 1, 1];
  return new Float32Array([
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ]);
}

function mulMat(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = s;
    }
  }
  return out;
}

/** One embedded image, or null when any link in the chain is missing. A bad map never costs the mesh. */
function imageBlob(json, bin, texInfo) {
  const tex = texInfo && json.textures?.[texInfo.index];
  const source = tex && (tex.source ?? tex.extensions?.EXT_texture_webp?.source);
  const img = source !== undefined ? json.images?.[source] : null;
  const view = img && img.bufferView !== undefined ? json.bufferViews?.[img.bufferView] : null;
  if (!view || (view.byteOffset || 0) + view.byteLength > bin.byteLength) return null;
  const bytes = new Uint8Array(bin, view.byteOffset || 0, view.byteLength);
  return { bytes: bytes.slice(), mime: img.mimeType || "image/png" };
}

/**
 * @returns {{ parts: Array<{ vertices: Float32Array, indices: Uint32Array, material: object }>, min: number[], max: number[] }}
 *   `vertices` interleave position(3), normal(3), uv(2): eight floats a vertex, already in model space.
 */
export function parseGLB(buffer) {
  const { json, bin } = readChunks(buffer);
  const parts = [];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const materials = (json.materials || []).map((m) => {
    const pbr = m.pbrMetallicRoughness || {};
    return {
      name: m.name || "",
      baseColor: pbr.baseColorFactor || [1, 1, 1, 1],
      metallic: pbr.metallicFactor ?? 1,
      roughness: pbr.roughnessFactor ?? 1,
      emissive: m.emissiveFactor || [0, 0, 0],
      doubleSided: Boolean(m.doubleSided),
      baseColorImage: imageBlob(json, bin, pbr.baseColorTexture),
      metalRoughImage: imageBlob(json, bin, pbr.metallicRoughnessTexture),
      normalImage: imageBlob(json, bin, m.normalTexture),
      emissiveImage: imageBlob(json, bin, m.emissiveTexture),
    };
  });
  const fallback = { name: "", baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.6, emissive: [0, 0, 0], doubleSided: false };

  const visit = (nodeIndex, parent) => {
    const node = json.nodes[nodeIndex];
    const world = mulMat(parent, matFromNode(node));
    if (node.mesh !== undefined) {
      const normalMat = world;
      for (const prim of json.meshes[node.mesh].primitives) {
        if (prim.mode !== undefined && prim.mode !== 4) continue;
        const pos = accessor(json, bin, prim.attributes.POSITION);
        const nrm = prim.attributes.NORMAL !== undefined ? accessor(json, bin, prim.attributes.NORMAL) : null;
        const uv = prim.attributes.TEXCOORD_0 !== undefined ? accessor(json, bin, prim.attributes.TEXCOORD_0) : null;
        const count = pos.length / 3;
        const vertices = new Float32Array(count * 8);
        for (let i = 0; i < count; i++) {
          const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
          const wx = world[0] * x + world[4] * y + world[8] * z + world[12];
          const wy = world[1] * x + world[5] * y + world[9] * z + world[13];
          const wz = world[2] * x + world[6] * y + world[10] * z + world[14];
          vertices[i * 8] = wx; vertices[i * 8 + 1] = wy; vertices[i * 8 + 2] = wz;
          if (wx < min[0]) min[0] = wx; if (wy < min[1]) min[1] = wy; if (wz < min[2]) min[2] = wz;
          if (wx > max[0]) max[0] = wx; if (wy > max[1]) max[1] = wy; if (wz > max[2]) max[2] = wz;
          if (nrm) {
            const a = nrm[i * 3], b = nrm[i * 3 + 1], c = nrm[i * 3 + 2];
            let nx = normalMat[0] * a + normalMat[4] * b + normalMat[8] * c;
            let ny = normalMat[1] * a + normalMat[5] * b + normalMat[9] * c;
            let nz = normalMat[2] * a + normalMat[6] * b + normalMat[10] * c;
            const l = Math.hypot(nx, ny, nz) || 1;
            vertices[i * 8 + 3] = nx / l; vertices[i * 8 + 4] = ny / l; vertices[i * 8 + 5] = nz / l;
          }
          if (uv) {
            vertices[i * 8 + 6] = uv[i * 2];
            vertices[i * 8 + 7] = uv[i * 2 + 1];
          }
        }
        let indices;
        if (prim.indices !== undefined) indices = Uint32Array.from(accessor(json, bin, prim.indices));
        else indices = Uint32Array.from({ length: count }, (_, i) => i);
        parts.push({ vertices, indices, material: materials[prim.material] || fallback });
      }
    }
    for (const child of node.children || []) visit(child, world);
  };

  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const scene = json.scenes[json.scene || 0];
  for (const root of scene.nodes) visit(root, identity);
  return { parts, min, max };
}
