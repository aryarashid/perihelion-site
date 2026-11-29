import { cross, dot, norm, sub } from "./vec.js";

/** Meshes are flat triangle lists of position then normal, six floats a vertex. */

function icoFaces(subdiv) {
  const t = (1 + Math.sqrt(5)) / 2;
  const verts = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map((p) => norm(p));
  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  // Wind every face so its normal points away from the center.
  faces = faces.map(([a, b, c]) => {
    const n = cross(sub(verts[b], verts[a]), sub(verts[c], verts[a]));
    return dot(n, verts[a]) < 0 ? [a, c, b] : [a, b, c];
  });
  for (let s = 0; s < subdiv; s++) {
    const cache = new Map();
    const mid = (a, b) => {
      const key = a < b ? a * 100000 + b : b * 100000 + a;
      if (cache.has(key)) return cache.get(key);
      verts.push(norm([
        (verts[a][0] + verts[b][0]) / 2,
        (verts[a][1] + verts[b][1]) / 2,
        (verts[a][2] + verts[b][2]) / 2,
      ]));
      cache.set(key, verts.length - 1);
      return verts.length - 1;
    };
    const next = [];
    for (const [a, b, c] of faces) {
      const ab = mid(a, b);
      const bc = mid(b, c);
      const ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  return { verts, faces };
}

/** A unit sphere. Smooth normals are the positions themselves. */
export function sphereMesh(subdiv) {
  const { verts, faces } = icoFaces(subdiv);
  const out = new Float32Array(faces.length * 18);
  let o = 0;
  for (const face of faces) {
    for (const idx of face) {
      const p = verts[idx];
      out[o++] = p[0]; out[o++] = p[1]; out[o++] = p[2];
      out[o++] = p[0]; out[o++] = p[1]; out[o++] = p[2];
    }
  }
  return out;
}

/** A stretched icosahedron with one normal per face, so it reads as cut glass. */
export function shardMesh() {
  const { verts, faces } = icoFaces(0);
  const stretch = [0.78, 1.32, 0.86];
  const pts = verts.map((p) => [p[0] * stretch[0], p[1] * stretch[1], p[2] * stretch[2]]);
  const out = new Float32Array(faces.length * 18);
  let o = 0;
  for (const [a, b, c] of faces) {
    const n = norm(cross(sub(pts[b], pts[a]), sub(pts[c], pts[a])));
    for (const idx of [a, b, c]) {
      const p = pts[idx];
      out[o++] = p[0]; out[o++] = p[1]; out[o++] = p[2];
      out[o++] = n[0]; out[o++] = n[1]; out[o++] = n[2];
    }
  }
  return out;
}

/** A unit-radius torus in the xy plane. `tube` is the minor radius. */
export function torusMesh(majorSegments, minorSegments, tube) {
  const point = (i, j) => {
    const a = (i / majorSegments) * Math.PI * 2;
    const b = (j / minorSegments) * Math.PI * 2;
    const r = 1 + tube * Math.cos(b);
    return {
      p: [r * Math.cos(a), r * Math.sin(a), tube * Math.sin(b)],
      n: [Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), Math.sin(b)],
    };
  };
  const out = new Float32Array(majorSegments * minorSegments * 36);
  let o = 0;
  const put = (v) => {
    out[o++] = v.p[0]; out[o++] = v.p[1]; out[o++] = v.p[2];
    out[o++] = v.n[0]; out[o++] = v.n[1]; out[o++] = v.n[2];
  };
  for (let i = 0; i < majorSegments; i++) {
    for (let j = 0; j < minorSegments; j++) {
      const a = point(i, j);
      const b = point(i + 1, j);
      const c = point(i + 1, j + 1);
      const d = point(i, j + 1);
      const face = cross(sub(b.p, a.p), sub(c.p, a.p));
      const flip = dot(face, a.n) < 0;
      for (const v of flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) put(v);
    }
  }
  return out;
}

export function quatFromTo(a, b) {
  const d = Math.max(-1, Math.min(1, dot(a, b)));
  if (d > 0.9999) return [0, 0, 0, 1];
  if (d < -0.9999) {
    const o = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const axis = norm(cross(a, o));
    return [axis[0], axis[1], axis[2], 0];
  }
  const c = cross(a, b);
  const w = 1 + d;
  const l = Math.hypot(c[0], c[1], c[2], w);
  return [c[0] / l, c[1] / l, c[2] / l, w / l];
}

export function quatAxis(axis, angle) {
  const a = norm(axis);
  const s = Math.sin(angle / 2);
  return [a[0] * s, a[1] * s, a[2] * s, Math.cos(angle / 2)];
}

/** Column-major model matrix from a position, a uniform scale, and a rotation. */
export function modelOf(pos, scale, quat) {
  const [x, y, z, w] = quat || [0, 0, 0, 1];
  const m = new Float32Array(16);
  m[0] = (1 - 2 * (y * y + z * z)) * scale;
  m[1] = 2 * (x * y + z * w) * scale;
  m[2] = 2 * (x * z - y * w) * scale;
  m[4] = 2 * (x * y - z * w) * scale;
  m[5] = (1 - 2 * (x * x + z * z)) * scale;
  m[6] = 2 * (y * z + x * w) * scale;
  m[8] = 2 * (x * z + y * w) * scale;
  m[9] = 2 * (y * z - x * w) * scale;
  m[10] = (1 - 2 * (x * x + y * y)) * scale;
  m[12] = pos[0];
  m[13] = pos[1];
  m[14] = pos[2];
  m[15] = 1;
  return m;
}

/** Two unit vectors that span the plane with this normal. */
export function planeAxes(normal) {
  const n = norm(normal);
  const helper = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const x = norm(cross(helper, n));
  return { x, y: cross(n, x) };
}

// Debris is usually a few pixels across. Cluster each baked model's vertices
// in object space, retaining its silhouette without instancing thousands of
// source triangles per pebble. Flat normals preserve lighting on the facets.
export function debrisMesh(parts) {
  const triangles = [];
  for (const { vertices, indices } of parts) {
    const cells = new Map(), corners = [];
    for (let i = 0; i < vertices.length; i += 8) {
      const x = vertices[i], y = vertices[i+1], z = vertices[i+2];
      const key = [x,y,z].map(n => Math.floor((n+1)*4)).join(",");
      if (!cells.has(key)) cells.set(key,[0,0,0,0]);
      const c = cells.get(key);
      c[0] += x; c[1] += y; c[2] += z; c[3]++;
      corners.push(c);
    }
    for (const p of cells.values()) for (let i = 0; i < 3; i++) p[i] /= p[3];
    for (let i = 0; i < indices.length; i += 3) {
      const a = corners[indices[i]], b = corners[indices[i+1]], c = corners[indices[i+2]];
      if (a === b || b === c || a === c) continue;
      const n = norm(cross(sub(b,a),sub(c,a)));
      for (const p of [a,b,c]) triangles.push(p[0],p[1],p[2],...n);
    }
  }
  return new Float32Array(triangles);
}
