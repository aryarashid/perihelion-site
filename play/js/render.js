import { loadModels } from "./assets.js";
import { perspective, viewFov, viewMatrix } from "./camera.js";
import { debrisMesh, modelOf, planeAxes, quatFromTo, shardMesh, sphereMesh, torusMesh } from "./mesh.js";
import {
  BAKE_FRAG, BRIGHT_FRAG, DEBRIS_VERT, DEBRIS_FRAG, COMPOSITE_FRAG, DOWN_FRAG, DUST_FRAG, DUST_VERT, GLOW_FRAG, GLOW_VERT,
  MESH_FRAG, MESH_VERT, MODEL_FRAG, MODEL_VERT, OPTICS_FRAG, POINT_FRAG, POINT_VERT, RIBBON_FRAG, RIBBON_VERT, SCREEN_VERT, SKY_FRAG, UP_FRAG,
} from "./shaders.js";
import { add, cross, dot, len, mul, norm, sub } from "./vec.js";

/**
 * The picture. One HDR scene target, a bloom chain, and a composite that
 * lenses, tonemaps, and grades. `draw(scene, ...)` takes plain data and keeps
 * no game state, so the title, a run, and a paused frame are the same call.
 *
 * Scene colours are authored in sRGB. They are linearised here, once.
 */

export const QUALITY = [
  { name: "full", scale: 1, msaa: 4, bloom: 6, sky: 1024, dust: 420 },
  { name: "fair", scale: 0.85, msaa: 0, bloom: 5, sky: 512, dust: 280 },
  { name: "light", scale: 0.66, msaa: 0, bloom: 4, sky: 512, dust: 160 },
];

const CUBE_FACES = [
  { z: [1, 0, 0], x: [0, 0, -1], y: [0, -1, 0] },
  { z: [-1, 0, 0], x: [0, 0, 1], y: [0, -1, 0] },
  { z: [0, 1, 0], x: [1, 0, 0], y: [0, 0, 1] },
  { z: [0, -1, 0], x: [1, 0, 0], y: [0, 0, -1] },
  { z: [0, 0, 1], x: [1, 0, 0], y: [0, -1, 0] },
  { z: [0, 0, -1], x: [-1, 0, 0], y: [0, -1, 0] },
];

const DUST_BOX = 150;
const BLOOM_WEIGHTS = [1, 0.80, 0.62, 0.46, 0.32, 0.22];
const WHITE = [1, 1, 1];

function lin(c) {
  return [Math.pow(c[0], 2.2), Math.pow(c[1], 2.2), Math.pow(c[2], 2.2)];
}

function compile(gl, type, source, name) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`${name}: ${log || "shader failed to compile"}`);
  }
  return shader;
}

function program(gl, vs, fs, name) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs, `${name} vertex`));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs, `${name} fragment`));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(`${name}: ${gl.getProgramInfoLog(p) || "program failed to link"}`);
  }
  const uniforms = {};
  const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(p, i);
    const base = info.name.replace(/\[0\]$/, "");
    uniforms[base] = gl.getUniformLocation(p, base);
  }
  return { p, u: uniforms };
}

function meshBuffer(gl, data) {
  const vao = gl.createVertexArray();
  const buf = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
  gl.bindVertexArray(null);
  return { vao, count: data.length / 6 };
}

/** One interleaved dynamic buffer. `sizes` are the float counts per attribute. */
function streamBuffer(gl, sizes) {
  const vao = gl.createVertexArray();
  const buf = gl.createBuffer();
  const stride = sizes.reduce((a, b) => a + b, 0);
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  let offset = 0;
  sizes.forEach((size, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride * 4, offset * 4);
    offset += size;
  });
  gl.bindVertexArray(null);
  return { vao, buf, stride };
}

// Decode in glTF's UV convention. Hardware converts only the colour maps to linear.
async function decodeMap(image) {
  if (!image) return null;
  try {
    return await createImageBitmap(new Blob([image.bytes], { type: image.mime }), { colorSpaceConversion: "none" });
  } catch {
    // A map that will not decode falls back to its flat default. The mesh still draws.
    return null;
  }
}

function materialTexture(gl, pixels, srgb, fallback) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  const format = srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
  if (pixels) {
    gl.texImage2D(gl.TEXTURE_2D, 0, format, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    pixels.close();
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, format, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(fallback));
  }
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return tex;
}

async function uploadPart(gl, part, gate, isAlive) {
  const m = part.material;
  const maps = await Promise.all([m.baseColorImage, m.metalRoughImage, m.normalImage, m.emissiveImage].map(decodeMap));
  if (isAlive && !isAlive()) {
    for (const image of maps) image?.close();
    return null;
  }
  const textures = maps.map((image, i) => materialTexture(gl, image, i === 0 || i === 3,
    i === 2 ? [128, 128, 255, 255] : [255, 255, 255, 255]));
  const mesh = streamBuffer(gl, [3, 3, 2]);
  const vertices = part.vertices;
  if (gate) {
    // Fit the casting around the flight aperture. The baked inner lip is at 0.566.
    // Move its cross section radially, keeping rivets, bevels and axial depth in proportion.
    for (let i = 0; i < vertices.length; i += 8) {
      const r = Math.hypot(vertices[i + 1], vertices[i + 2]);
      const y = vertices[i + 1] / r, z = vertices[i + 2] / r;
      const fitted = 0.70 + 0.61 * r;
      vertices[i] *= 0.61;
      vertices[i + 1] = y * fitted;
      vertices[i + 2] = z * fitted;
      const tangent = (-z * vertices[i + 4] + y * vertices[i + 5]) * (0.61 * r / fitted - 1);
      vertices[i + 4] -= z * tangent;
      vertices[i + 5] += y * tangent;
    }
  }
  gl.bindVertexArray(mesh.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, part.indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return { vao: mesh.vao, count: part.indices.length, textures, base: m.baseColor.slice(0, 3),
    factors: [m.metallic, m.roughness], emissive: m.emissive, doubleSided: Boolean(m.doubleSided) };
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function starField(count) {
  const rand = seeded(1789);
  const data = new Float32Array(count * 7);
  for (let i = 0; i < count; i++) {
    const z = rand() * 2 - 1;
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    const o = i * 7;
    data[o] = Math.cos(a) * r * 100;
    data[o + 1] = z * 100;
    data[o + 2] = Math.sin(a) * r * 100;
    const big = rand();
    data[o + 3] = 1.3 + big * big * big * 3.4;
    const warm = rand();
    const power = 0.35 + rand() * 0.9;
    data[o + 4] = (0.72 + warm * 0.28) * power;
    data[o + 5] = (0.66 + warm * 0.12) * power;
    data[o + 6] = (0.5 + (1 - warm) * 0.5) * power;
  }
  return data;
}

function dustField(count) {
  const rand = seeded(4177);
  const data = new Float32Array(count * 8);
  for (let i = 0; i < count; i++) {
    const p = [rand() * DUST_BOX, rand() * DUST_BOX, rand() * DUST_BOX];
    for (let end = 0; end < 2; end++) {
      const o = i * 8 + end * 4;
      data[o] = p[0];
      data[o + 1] = p[1];
      data[o + 2] = p[2];
      data[o + 3] = end;
    }
  }
  return data;
}

function mul4(a, b) {
  const m = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      m[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return m;
}

function rotY(angle) {
  const m = new Float32Array(16);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  m[0] = c; m[2] = -s; m[5] = 1; m[8] = s; m[10] = c; m[15] = 1;
  return m;
}

function turnY(v, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]];
}

function sideOf(tangent, eye, point, previous) {
  let side = cross(tangent, norm(sub(eye, point)));
  if (len(side) < 0.15 && previous) {
    side = sub(previous, mul(tangent, dot(previous, tangent)));
  }
  if (len(side) < 0.05) side = cross(tangent, [0, 1, 0]);
  if (len(side) < 0.05) side = cross(tangent, [1, 0, 0]);
  if (previous && dot(side, previous) < 0) side = mul(side,-1);
  return norm(side);
}

/** A camera-facing strip. `shape(u)` returns [half width, alpha] along its length. */
function ribbon(points, eye, shape, phase = 0, fromHead = false) {
  const data = new Float32Array(points.length * 12);
  let o = 0;
  let previous = null;
  let travelled = 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) total += len(sub(points[i],points[i-1]));
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    if (i > 0) travelled += len(sub(p, prev));
    let t = sub(next, prev);
    if (len(t) < 1e-5 && i > 1) t = sub(p, points[i - 2]);
    if (len(t) < 1e-5) t = [0, 0, 1];
    const side = sideOf(norm(t), eye, p, previous);
    previous = side;
    const u = total > 0 ? travelled / total : 1;
    const [w, a] = shape(u, total - travelled);
    for (const s of [1, -1]) {
      data[o++] = p[0] + side[0] * w * s;
      data[o++] = p[1] + side[1] * w * s;
      data[o++] = p[2] + side[2] * w * s;
      data[o++] = a;
      data[o++] = s;
      data[o++] = phase + (fromHead ? total - travelled : travelled);
    }
  }
  return data;
}

// Keep the terminal point at the predicted position. Interpolate the head's
// shoulder and neck on the polyline, independent of predictor sample spacing.
function spearTip(leg) {
  const out = [leg[leg.length-1]];
  let distance = 0;
  for (let i = leg.length-2; i >= 0; i--) {
    const delta = sub(leg[i],leg[i+1]), segment = len(delta);
    for (const mark of [1.0,1.61]) {
      if (distance < mark && mark < distance+segment) out.push(add(leg[i+1],mul(delta,(mark-distance)/segment)));
    }
    out.push(leg[i]);
    distance += segment;
  }
  return out.reverse();
}

export function createRenderer(canvas, { loadModels: fetchModels = loadModels } = {}) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "high-performance",
  });
  if (!gl || gl.isContextLost()) return { ok: false, reason: "webgl2", draw() {}, setQuality() {}, dispose() {} };

  const floatOk = Boolean(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
  let prog;
  try {
    prog = {
      debris: program(gl, DEBRIS_VERT, DEBRIS_FRAG, "debris"),
      model: program(gl, MODEL_VERT, MODEL_FRAG, "baked model"),
      mesh: program(gl, MESH_VERT, MESH_FRAG, "mesh"),
      glow: program(gl, GLOW_VERT, GLOW_FRAG, "glow"),
      ribbon: program(gl, RIBBON_VERT, RIBBON_FRAG, "ribbon"),
      point: program(gl, POINT_VERT, POINT_FRAG, "point"),
      dust: program(gl, DUST_VERT, DUST_FRAG, "dust"),
      bake: program(gl, SCREEN_VERT, BAKE_FRAG, "bake"),
      sky: program(gl, SCREEN_VERT, SKY_FRAG, "sky"),
      bright: program(gl, SCREEN_VERT, BRIGHT_FRAG, "bright"),
      down: program(gl, SCREEN_VERT, DOWN_FRAG, "down"),
      up: program(gl, SCREEN_VERT, UP_FRAG, "up"),
      optics: program(gl, SCREEN_VERT, OPTICS_FRAG, "optical scatter"),
      composite: program(gl, SCREEN_VERT, COMPOSITE_FRAG, "composite"),
    };
  } catch (error) {
    // A GLSL mistake must not read as a browser without WebGL2.
    console.error("Perihelion shader error.", error);
    return { ok: false, reason: "shader", error, draw() {}, setQuality() {}, dispose() {} };
  }

  let alive = true;
  const isAlive = () => alive && !gl.isContextLost();
  const models = new Map();
  const debrisModels = new Map();
  let loadingModels = false;
  function startModels() {
    if (loadingModels || !isAlive()) return;
    loadingModels = true;
    fetchModels((name, parsed) => {
      if (!isAlive()) return;
      if (name === "rock" || name === "shard") {
        const mesh = meshBuffer(gl,debrisMesh(parsed.parts));
        mesh.instances = gl.createBuffer();
        gl.bindVertexArray(mesh.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER,mesh.instances);
        for (let i=0; i<2; i++) {
          gl.enableVertexAttribArray(2+i);
          gl.vertexAttribPointer(2+i,4,gl.FLOAT,false,32,i*16);
          gl.vertexAttribDivisor(2+i,1);
        }
        gl.bindVertexArray(null);
        debrisModels.set(name,mesh);
      }
      Promise.all(parsed.parts.map((part) => uploadPart(gl, part, name === "gate", isAlive)))
        .then((parts) => {
          if (isAlive() && parts.every(Boolean)) models.set(name, parts);
        })
        .catch((error) => console.info(`Perihelion: skipping ${name}: ${error.message}`));
    });
  }

  const sphere = meshBuffer(gl, sphereMesh(4));
  const shard = meshBuffer(gl, shardMesh());
  const hoop = meshBuffer(gl, torusMesh(96, 10, 0.026));
  const wire = meshBuffer(gl, torusMesh(128, 6, 0.006));

  const STAR_COUNT = 1500;
  const stars = streamBuffer(gl, [3, 1, 3]);
  gl.bindBuffer(gl.ARRAY_BUFFER, stars.buf);
  gl.bufferData(gl.ARRAY_BUFFER, starField(STAR_COUNT), gl.STATIC_DRAW);

  const dust = streamBuffer(gl, [3, 1]);
  let dustCount = 0;

  const sparks = streamBuffer(gl, [3, 1, 3]);
  const strip = streamBuffer(gl, [3, 1, 1, 1]);

  const quad = streamBuffer(gl, [2]);
  gl.bindBuffer(gl.ARRAY_BUFFER, quad.buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const tri = streamBuffer(gl, [2]);
  gl.bindBuffer(gl.ARRAY_BUFFER, tri.buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

  let quality = QUALITY[0];
  let hdr = floatOk;
  let samples = 0;
  // The largest picture this GPU can draw. A canvas past it builds no scene
  // target, and the sky stays black while the game runs on.
  const limit = (v) => (Number(v) > 0 ? Number(v) : Infinity);
  const viewMax = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
  const sideMax = Math.min(limit(gl.getParameter(gl.MAX_TEXTURE_SIZE)), limit(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)));
  const maxW = Math.min(sideMax, limit(viewMax?.[0]));
  const maxH = Math.min(sideMax, limit(viewMax?.[1]));
  let target = null;
  let mips = [];
  let optics = null;
  let targetKey = "";

  const sky = {
    tex: [null, null],
    size: 0,
    fbo: gl.createFramebuffer(),
    shown: 0,
    from: 0,
    fade: 1,
    key: null,
    baking: null,
  };

  function colorTexture(w, h, float) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  function colorTarget(w, h, float) {
    const tex = colorTexture(w, h, float);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w, h };
  }

  function complete() {
    return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  }

  function freeTarget() {
    if (!target) return;
    for (const tex of [target.tex]) gl.deleteTexture(tex);
    for (const rb of target.buffers) gl.deleteRenderbuffer(rb);
    for (const fbo of target.fbos) gl.deleteFramebuffer(fbo);
    for (const mip of optics ? [...mips, optics] : mips) {
      gl.deleteTexture(mip.tex);
      gl.deleteFramebuffer(mip.fbo);
    }
    target = null;
    optics = null;
    mips = [];
  }

  /** Build the scene target at this size. Returns false if the driver refuses the format. */
  function buildTarget(w, h, float, msaa) {
    const tex = colorTexture(w, h, float);
    const resolve = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, resolve);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const depth = gl.createRenderbuffer();
    const buffers = [depth];
    const fbos = [resolve];
    let drawFbo = resolve;
    let ok = true;
    if (msaa > 0) {
      const color = gl.createRenderbuffer();
      buffers.push(color);
      drawFbo = gl.createFramebuffer();
      fbos.push(drawFbo);
      ok = complete();
      gl.bindFramebuffer(gl.FRAMEBUFFER, drawFbo);
      gl.bindRenderbuffer(gl.RENDERBUFFER, color);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, msaa, float ? gl.RGBA16F : gl.RGBA8, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, msaa, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    } else {
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    }
    ok = ok && complete();
    const built = { tex, buffers, fbos, drawFbo, resolve, w, h, msaa };
    if (!ok) {
      target = built;
      freeTarget();
      return false;
    }
    target = built;
    mips = [];
    let mw = Math.max(2, w >> 1);
    let mh = Math.max(2, h >> 1);
    for (let i = 0; i < quality.bloom; i++) {
      mips.push(colorTarget(mw,mh,float));
      if (Math.min(mw, mh) < 12) break;
      mw = Math.max(2, mw >> 1);
      mh = Math.max(2, mh >> 1);
    }
    if (quality.name === "full") optics = colorTarget(Math.max(2,w >> 2), Math.max(2,h >> 2),float);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return true;
  }

  function ensureTarget(w, h) {
    const key = `${w}x${h}:${quality.name}`;
    if (key === targetKey && target) return;
    targetKey = key;
    freeTarget();
    const wanted = Math.min(quality.msaa, gl.getParameter(gl.MAX_SAMPLES) || 0);
    // Best first: HDR with MSAA, then each without the other, then plain.
    const tries = [[hdr, wanted], [hdr, 0], [false, wanted], [false, 0]];
    for (const [float, msaa] of tries) {
      if (buildTarget(w, h, float, msaa)) {
        hdr = float;
        samples = msaa;
        return;
      }
    }
  }

  function ensureDust() {
    if (dustCount === quality.dust) return;
    dustCount = quality.dust;
    gl.bindBuffer(gl.ARRAY_BUFFER, dust.buf);
    gl.bufferData(gl.ARRAY_BUFFER, dustField(dustCount), gl.STATIC_DRAW);
  }

  function ensureSky() {
    if (sky.size === quality.sky && sky.tex[0]) return;
    sky.size = quality.sky;
    sky.shown = sky.from = 0;
    sky.fade = 1;
    sky.key = null;
    sky.dawnFor = null;
    sky.baking = null;
    for (let i = 0; i < 2; i++) {
      if (sky.tex[i]) gl.deleteTexture(sky.tex[i]);
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex);
      for (let face = 0; face < 6; face++) {
        gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, gl.RGBA8, sky.size, sky.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      sky.tex[i] = tex;
    }
  }

  function bakeFace(index, face, look) {
    const u = prog.bake.u;
    gl.bindFramebuffer(gl.FRAMEBUFFER, sky.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, sky.tex[index], 0);
    gl.viewport(0, 0, sky.size, sky.size);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(prog.bake.p);
    gl.uniform3fv(u.uFaceX, CUBE_FACES[face].x);
    gl.uniform3fv(u.uFaceY, CUBE_FACES[face].y);
    gl.uniform3fv(u.uFaceZ, CUBE_FACES[face].z);
    gl.uniform3fv(u.uVoid, lin(look.void));
    gl.uniform3fv(u.uNebA, lin(look.a));
    gl.uniform3fv(u.uNebB, lin(look.b));
    gl.uniform3fv(u.uBand, norm(look.band));
    gl.uniform1f(u.uSeed, look.seed);
    gl.bindVertexArray(tri.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function finishSky(index) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, sky.tex[index]);
    gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  }

  /** Bake offscreen one face per draw, including the first sky on startup. */
  function updateSky(look, dt, dawn, wake) {
    ensureSky();
    if (sky.dawnFor) {
      if (sky.dawnFor === look.key && dawn) {
        sky.fade = Math.min(wake, sky.fade + dt * 1.5);
        return;
      }
      if (sky.fade < 0.5) sky.shown = sky.from;
      sky.from = sky.shown;
      sky.fade = 1;
      sky.dawnFor = null;
      sky.key = null;
    }
    if (sky.baking && sky.baking.base !== look.key) sky.baking = null;
    if (!sky.baking && sky.fade >= 1) {
      const next = look.key !== sky.key ? look : dawn;
      if (next) sky.baking = { index: 1 - sky.shown, face: 0, look: next, base: look.key };
    }
    if (sky.baking) {
      bakeFace(sky.baking.index, sky.baking.face, sky.baking.look);
      sky.baking.face += 1;
      if (sky.baking.face >= 6) {
        finishSky(sky.baking.index);
        sky.from = sky.shown;
        sky.shown = sky.baking.index;
        sky.key = look.key;
        sky.dawnFor = sky.baking.look.key !== look.key ? look.key : null;
        sky.fade = 0;
        sky.baking = null;
      }
      return;
    }
    if (sky.fade < 1) {
      sky.fade = Math.min(1, sky.fade + dt / 0.9);
      return;
    }
  }

  function drawStrip(data, color, hot, gain, dash, time, profile = 0) {
    if (!data.length) return;
    const u = prog.ribbon.u;
    gl.bindVertexArray(strip.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, strip.buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.uniform3fv(u.uColor, color);
    gl.uniform3fv(u.uHot, hot);
    gl.uniform1f(u.uGain, gain);
    gl.uniform1f(u.uDash, dash);
    gl.uniform1i(u.uProfile, profile);
    gl.uniform1f(u.uTime, time);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, data.length / 6);
  }

  let lastTime = 0;
  let lastFlightTime = null;
  let flightRate = 1;

  function draw(scene, cssW, cssH, dpr) {
    if (!isAlive()) return;
    let w = Math.max(2, Math.floor(cssW * dpr * quality.scale));
    let h = Math.max(2, Math.floor(cssH * dpr * quality.scale));
    // Past the GPU's limits, draw fewer pixels at the same shape. The page scales them up.
    const fit = Math.min(1, maxW / w, maxH / h);
    if (fit < 1) {
      w = Math.max(2, Math.floor(w * fit));
      h = Math.max(2, Math.floor(h * fit));
    }
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const time = scene.time || 0;
    const dt = Math.min(0.1, Math.max(0, time - lastTime));
    lastTime = time;
    // Integrator time advances more slowly than presentation time during a graze.
    // Smooth over fixed-step quantisation before changing the coma.
    if (scene.flightTime != null && lastFlightTime != null && scene.flightTime >= lastFlightTime && dt > 0) {
      const rate = Math.min(1.4,(scene.flightTime-lastFlightTime)/dt);
      flightRate += (rate-flightRate)*(1-Math.exp(-dt*12));
    } else {
      flightRate = 1;
    }
    lastFlightTime = scene.flightTime;
    const parcel = scene.parcel || scene.comet;
    let reveal = 0;
    if (parcel) {
      const speed = scene.comet ? len(parcel.vel)*flightRate : 0;
      const close = Math.max(0,1-len(sub(scene.eye,parcel.pos))/30);
      reveal = Math.min(1,Math.max(0,(24-speed)/16+close*0.39));
      reveal *= reveal*(3-2*reveal);
    }
    ensureTarget(w, h);
    ensureDust();
    updateSky(scene.sky, dt, scene.dawn, scene.wake || 0);
    if (!target) return;

    const aspect = w / h;
    const fov = viewFov(h > w, scene.heat);
    const proj = perspective(fov, aspect, 0.08, 600);
    const view = viewMatrix(scene.eye, scene.target, scene.up);
    const fwd = norm(sub(scene.target, scene.eye));
    const right = norm(cross(fwd, scene.up));
    const up = cross(right, fwd);
    const tanY = Math.tan(fov / 2);
    const turn = scene.reduced ? 0 : time * 0.004;
    const calm = scene.reduced ? 0 : 1;
    const motionTime = calm ? time : 0;
    const lenses = new Float32Array(8);
    (scene.holes || []).slice(0, 2).forEach((hole, i) => {
      const delta = sub(hole.pos, scene.eye), distance = len(delta);
      if (distance <= hole.radius) return;
      lenses.set(turnY(norm(delta), -turn), i * 4);
      lenses[i * 4 + 3] = hole.radius / distance;
    });

    gl.bindFramebuffer(gl.FRAMEBUFFER, target.drawFbo);
    gl.viewport(0, 0, w, h);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // Sky: the baked nebula, then the bright stars at infinity.
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.depthMask(false);
    gl.useProgram(prog.sky.p);
    gl.uniform3fv(prog.sky.u.uFwd, turnY(fwd, -turn));
    gl.uniform3fv(prog.sky.u.uRt, turnY(mul(right, tanY * aspect), -turn));
    gl.uniform3fv(prog.sky.u.uUp, turnY(mul(up, tanY), -turn));
    gl.uniform1f(prog.sky.u.uMix, sky.fade);
    gl.uniform4fv(prog.sky.u.uLens, lenses);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, sky.tex[sky.from]);
    gl.uniform1i(prog.sky.u.uSkyA, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, sky.tex[sky.shown]);
    gl.uniform1i(prog.sky.u.uSkyB, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(tri.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
    const skyView = mul4(viewMatrix([0, 0, 0], fwd, scene.up), rotY(turn));
    gl.useProgram(prog.point.p);
    gl.uniformMatrix4fv(prog.point.u.uView, false, skyView);
    gl.uniformMatrix4fv(prog.point.u.uProj, false, proj);
    gl.uniform1f(prog.point.u.uTime, time);
    gl.uniform1f(prog.point.u.uTwinkle, calm);
    gl.uniform4fv(prog.point.u.uLens, lenses);
    gl.uniform1f(prog.point.u.uScale, h / 900);
    gl.uniform1f(prog.point.u.uGain, 1.5);
    gl.bindVertexArray(stars.vao);
    gl.drawArrays(gl.POINTS, 0, STAR_COUNT);

    // Solid bodies.
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    const mu = prog.mesh.u;
    gl.useProgram(prog.mesh.p);
    gl.uniformMatrix4fv(mu.uView, false, view);
    gl.uniformMatrix4fv(mu.uProj, false, proj);
    gl.uniform3fv(mu.uEye, scene.eye);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP,sky.tex[sky.shown]);
    gl.uniform1i(mu.uAerialSky,4);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP,sky.tex[sky.from]);
    gl.uniform1i(mu.uPreviousAerial,5);
    gl.uniform1f(mu.uSkyMix,sky.fade);
    gl.uniform1f(mu.uSkyTurn,turn);
    gl.uniform1f(mu.uTime, motionTime);
    const lights = (scene.lights || []).slice(0, 4);
    const lightPos = new Float32Array(12);
    const lightCol = new Float32Array(12);
    lights.forEach((light, i) => {
      lightPos.set(light.pos, i * 3);
      lightCol.set(mul(lin(light.color), light.power), i * 3);
    });
    // Use the same incident light for the surface terminator, atmosphere and ring shadow.
    const sunDirs = new Map();
    for (const body of scene.bodies) {
      let best = 0, direction = [-0.78,0.32,0.45];
      lights.forEach((light, i) => {
        const delta = sub(light.pos, body.pos);
        const d2 = dot(delta,delta);
        const j = 3*i;
        const irradiance = (0.2126*lightCol[j]+0.7152*lightCol[j+1]+0.0722*lightCol[j+2])/(1+0.0007*d2);
        if (d2 > 1e-8 && irradiance > best) { best = irradiance; direction = delta; }
      });
      sunDirs.set(body, norm(direction));
    }
    gl.uniform3fv(mu.uLightPos, lightPos);
    gl.uniform3fv(mu.uLightCol, lightCol);
    gl.uniform1i(mu.uLightN, lights.length);
    gl.uniform3fv(mu.uAmbient, scene.ambient || [0.02, 0.016, 0.014]);

    const drawMesh = (mesh, model, color, kind, seed, pulse) => {
      gl.uniformMatrix4fv(mu.uModel, false, model);
      gl.uniform3fv(mu.uColor, color);
      gl.uniform1f(mu.uKind, kind);
      gl.uniform1f(mu.uSeed, seed);
      gl.uniform1f(mu.uPulse, pulse);
      gl.bindVertexArray(mesh.vao);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    };

    for (const body of scene.bodies) {
      if (models.has(body.model || (body.kind === 3 ? "shard" : null))) continue;
      gl.uniform1f(mu.uWake, body.wake || 0);
      gl.uniform3fv(mu.uMagneticAxis, body.magneticAxis || [0,1,0]);
      gl.uniform3fv(mu.uSunDir, sunDirs.get(body));
      gl.uniform1i(mu.uGas, Boolean(body.gas));
      gl.uniform3fv(mu.uRingAxis, body.ringAxis || [0,0,0]);
      const mesh = body.kind === 3 ? shard : sphere;
      drawMesh(mesh, modelOf(body.pos, body.radius, body.quat), lin(body.color), body.kind, body.seed || 0, body.pulse ?? 1);
    }
    for (const ring of scene.rings) {
      const q = quatFromTo([0, 0, 1], ring.normal);
      drawMesh(hoop, modelOf(ring.pos, ring.radius, q), lin(ring.color), 6, 0, ring.glow);
    }
    if (scene.comet && !models.has("courier")) {
      drawMesh(sphere, modelOf(scene.comet.pos, scene.comet.radius, null), lin([1, 0.93, 0.82]), 5, 0, 1);
    }

    const vp = mul4(proj,view);
    if (scene.debris) {
      const du = prog.debris.u;
      gl.useProgram(prog.debris.p);
      gl.uniformMatrix4fv(du.uVP,false,vp);
      gl.uniform1f(du.uTime,motionTime);
      gl.uniform1i(du.uLocalSun,lights.length>0);
      gl.uniform3fv(du.uSun,lights[0]?.pos || norm([-0.78,0.32,0.45]));
      gl.uniform3fv(du.uSkyTint,lin(scene.sky.b));
      for (const [name,mesh] of debrisModels) {
        const field = scene.debris[name];
        if (!field?.length) continue;
        gl.bindVertexArray(mesh.vao);
        if (mesh.field !== field) {
          gl.bindBuffer(gl.ARRAY_BUFFER,mesh.instances);
          gl.bufferData(gl.ARRAY_BUFFER,field,gl.STATIC_DRAW);
          mesh.field = field;
        }
        gl.uniform3fv(du.uStone,name === "shard" ? [0.24,0.27,0.26] : [0.20,0.153,0.113]);
        const count = field.length/8;
        gl.drawArraysInstanced(gl.TRIANGLES,0,mesh.count,quality.name === "light" ? Math.floor(count/4) : count);
      }
    }

    const pu = prog.model.u;
    gl.useProgram(prog.model.p);
    gl.uniformMatrix4fv(pu.uVP, false, vp);
    gl.uniform3fv(pu.uEye, scene.eye);
    gl.uniform3fv(pu.uLightPos, lightPos);
    gl.uniform3fv(pu.uLightCol, lightCol);
    gl.uniform1i(pu.uLightN, lights.length);
    gl.uniform1i(pu.uLightTier, quality.name === "light");
    gl.uniform1f(pu.uSkyTurn, turn);
    gl.uniform1f(pu.uSkyMip, Math.log2(sky.size));
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, sky.tex[sky.shown]);
    gl.uniform1i(pu.uEnvironment, 4);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP,sky.tex[sky.from]);
    gl.uniform1i(pu.uPreviousSky,5);
    gl.uniform1f(pu.uSkyMix,sky.fade);
    gl.uniform1i(pu.uBase, 0);
    gl.uniform1i(pu.uMR, 1);
    gl.uniform1i(pu.uNormal, 2);
    gl.uniform1i(pu.uEmit, 3);
    // A route can also place an ordinary gate as set dressing.
    const bareGates = [];
    const drawModel = (name, pos, scale, quat, tint, material = {}) => {
      const { glow = 0, dim = 1, prop = false, opacity = 0, hearth } = material;
      const parts = models.get(name);
      if (!parts) {
        if (prop && name === "gate") bareGates.push({ pos, scale, quat, tint });
        return;
      }
      gl.uniformMatrix4fv(pu.uModel, false, modelOf(pos, scale, quat));
      gl.uniform3fv(pu.uTint, lin(tint));
      gl.uniform4fv(pu.uHearth, hearth || [0,0,0,0]);
      gl.uniform1f(pu.uCastingRadius,scale);
      gl.uniform1f(pu.uGlow, glow);
      gl.uniform1f(pu.uOpacity,opacity);
      gl.uniform1i(pu.uMapNormal,quality.name !== "light" || len(sub(pos,scene.eye)) < Math.max(32,scale*15));
      gl.uniform1f(pu.uParcel, name === "courier" ? reveal : 0);
      gl.uniform1i(pu.uGate, name === "gate");
      gl.uniform1i(pu.uGlass, name === "shard");
      gl.uniform1f(pu.uDim, dim);
      for (const part of parts) {
        if (part.doubleSided) gl.disable(gl.CULL_FACE);
        else gl.enable(gl.CULL_FACE);
        gl.uniform3fv(pu.uBaseFactor, part.base);
        gl.uniform2fv(pu.uFactors, part.factors);
        gl.uniform3fv(pu.uEmissive, part.emissive);
        part.textures.forEach((tex, unit) => {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, tex);
        });
        gl.bindVertexArray(part.vao);
        gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_INT, 0);
      }
    };
    for (const ring of scene.rings) {
      drawModel("gate", ring.pos, ring.radius, quatFromTo([1,0,0], ring.normal), WHITE,
        { glow: ring.taken ? 0 : ring.glow * 0.75, dim: ring.taken ? 0.34 : ring.next ? 1 : 0.78 });
    }
    for (const body of scene.bodies) {
      drawModel(body.model || (body.kind === 3 ? "shard" : null), body.pos, body.radius, body.quat, body.color);
    }
    for (const p of scene.props || []) {
      drawModel(p.model, p.pos, p.scale, p.quat, p.tint || WHITE, { glow: p.glow, hearth: p.hearth, prop: true });
    }
    if (parcel) {
      const scale = parcel.radius*(0.86 + 0.65*reveal);
      drawModel("courier", parcel.pos, scale, quatFromTo([0,1,0], norm(parcel.vel)), WHITE);
    }
    const doors = [...(scene.doors || [])].sort((a,b) =>
      dot(sub(b.pos,a.pos),fwd));
    for (const door of doors) {
      if (door.fade < 0.999) {
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ZERO,gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
      } else {
        gl.disable(gl.BLEND);
        gl.depthMask(true);
      }
      // Opaque castings write zero into the stellar-source mask. A fading
      // casting uses its alpha to attenuate the mask already behind it.
      drawModel("gate",door.pos,door.radius,quatFromTo([1,0,0],door.normal),door.rim,
        { opacity: door.fade < 0.999 ? door.fade : 0 });
    }
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.useProgram(prog.mesh.p);
    for (const g of bareGates) {
      const [x, y, z, w] = g.quat || [0, 0, 0, 1];
      // The casting's axis is +X; the hoop's is +Z. Turn +X by the prop's rotation.
      const axis = [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)];
      drawMesh(hoop, modelOf(g.pos, g.scale, quatFromTo([0, 0, 1], axis)), lin(g.tint), 6, 0, 1.2);
    }

    // Translucent surfaces and light overlays depth-test against the solid scene.
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);

    if (scene.orbit) {
      const q = quatFromTo([0, 0, 1], scene.orbit.normal);
      drawMesh(wire, modelOf(scene.orbit.pos, scene.orbit.radius, q), lin([0.88, 0.63, 0.32]), 10, 0, 0.86);
    }

    const gu = prog.glow.u;
    gl.useProgram(prog.glow.p);
    gl.uniformMatrix4fv(gu.uView, false, view);
    gl.uniformMatrix4fv(gu.uProj, false, proj);
    gl.uniform1f(gu.uTime, motionTime);
    gl.bindVertexArray(quad.vao);
    const glow = (center, axisX, axisY, color, kind, inner, gain, seed) => {
      gl.uniform3fv(gu.uCenter, center);
      gl.uniform3fv(gu.uAxisX, axisX);
      gl.uniform3fv(gu.uAxisY, axisY);
      gl.uniform3fv(gu.uColor, color);
      gl.uniform1f(gu.uKind, kind);
      gl.uniform1f(gu.uInner, inner);
      gl.uniform1f(gu.uGain, gain);
      gl.uniform1f(gu.uSeed, seed);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    const facing = (pos, size, color, kind, inner, gain, seed) => {
      glow(pos, mul(right, size), mul(up, size), color, kind, inner, gain, seed || 0);
    };

    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    for (const body of scene.bodies) {
      if (!body.ringAxis) continue;
      const sun = sunDirs.get(body);
      const axes = planeAxes(body.ringAxis);
      const radius = 2.18*body.radius;
      gl.uniform2f(gu.uDirection, dot(sun,axes.x), dot(sun,axes.y));
      gl.uniform1f(gu.uIncidence, Math.abs(dot(sun,body.ringAxis)));
      glow(body.pos,mul(axes.x,radius),mul(axes.y,radius),lin(body.color),7,1.32/2.18,1,body.seed);
    }
    gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);

    for (const body of scene.bodies) {
      const color = lin(body.color);
      const seed = body.seed || 0;
      const pulse = body.pulse ?? 1;
      if (body.kind === 1 || body.kind === 9) {
        const output = body.kind === 9 ? body.wake : 1;
        if (!output) continue;
        facing(body.pos, body.radius * 3.6, color, 0, 1 / 3.6, 0.95 * output, seed);
        facing(body.pos, body.radius * 10, color, 1, 0, 0.05 * output, seed);
      } else if (body.kind === 4) {
        facing(body.pos, body.radius * (2.6 + 1.6 * pulse), color, 0, 1 / (2.6 + 1.6 * pulse), 0.25 + 0.9 * pulse, seed);
        facing(body.pos, body.radius * 8, color, 1, 0, 0.02 + 0.05 * pulse, seed);
      } else if (body.kind === 0) {
        const sun = sunDirs.get(body);
        gl.uniform2f(gu.uDirection, dot(sun,right), dot(sun,up));
        facing(body.pos, body.radius * 1.14, color, 3, 1 / 1.14, 0.8, seed);
      } else if (body.kind === 2) {
        facing(body.pos, body.radius * 7, color, 1, 0, 0.05, seed);
      } else if (body.kind === 3) {
        facing(body.pos, body.radius * 3.2, color, 1, 0, 0.1 + 0.25 * pulse, seed);
      }
    }
    for (const disk of scene.disks || []) {
      const axes = planeAxes(disk.normal);
      const sight = norm(sub(scene.eye, disk.pos));
      gl.uniform2f(gu.uDirection, dot(sight,axes.x), dot(sight,axes.y));
      glow(disk.pos, mul(axes.x, disk.radius), mul(axes.y, disk.radius), lin(disk.color), 5, disk.inner, 1.05, disk.seed || 0);
      const tangent = cross(disk.normal, sight);
      if (len(tangent) > 0.12) {
        const x = norm(tangent), y = cross(sight,x);
        // In this basis the approaching material is at -x (normal cross radial points at the eye).
        gl.uniform1f(gu.uIncidence,dot(cross(disk.normal,x),sight));
        const size = disk.radius * disk.inner * 1.74;
        glow(disk.pos, mul(x,size), mul(y,size), lin(disk.color), 6, 0,
          1.1 * len(tangent), disk.seed || 0);
      }
    }
    for (const hole of scene.holes || []) {
      const delta = sub(scene.eye,hole.pos), distance = len(delta);
      if (distance <= hole.radius) continue;
      const toward = norm(delta), axes = planeAxes(toward);
      // Tangency circle of a sphere seen in perspective, drawn just ahead of the core.
      const ratio = hole.radius / distance;
      const center = add(hole.pos,mul(toward,hole.radius*ratio));
      const radius = hole.radius*Math.sqrt(1-ratio*ratio)*1.025;
      const pad = Math.max(radius*0.12, 2*distance*tanY/h*2);
      const size = radius+pad;
      glow(center,mul(axes.x,size),mul(axes.y,size),[2.2,0.95,0.36],10,radius/size,1,0);
    }
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ZERO,gl.ONE_MINUS_SRC_ALPHA);
    for (const door of doors) {
      const {x,y} = planeAxes(door.normal);
      const radius = door.radius * 1.04;
      gl.uniform2fv(gu.uDirection,door.needle);
      gl.uniform1f(gu.uOpacity,door.fade);
      glow(door.pos,mul(x,radius),mul(y,radius),lin(door.color),8,0,door.gain,door.seed);
    }
    gl.blendFuncSeparate(gl.ONE,gl.ONE,gl.ZERO,gl.ONE);
    for (const ring of scene.rings) {
      if (!ring.film) continue;
      const axes = planeAxes(ring.normal);
      glow(ring.pos, mul(axes.x, ring.radius), mul(axes.y, ring.radius), lin(ring.color), 4, 0, ring.film, 0);
    }
    if (scene.comet) {
      // Let the solid depth mask the coma at low speed. At high speed the
      // incandescent core moves in front of the hull and takes over again.
      const c = scene.comet;
      const coma = add(c.pos, mul(norm(sub(scene.eye,c.pos)), c.radius*(1-reveal)));
      const ion = c.ionDir || [0,0,0];
      gl.uniform2f(gu.uDirection,dot(ion,right),dot(ion,up));
      const tension = scene.tightening ? 1.24 : 1;
      facing(coma,1.32-0.55*reveal,lin([1,0.79,0.52]),9,0,tension*(0.75+0.35*scene.heat)*(1-0.76*reveal),0);
      facing(c.pos,3.1-0.5*reveal,lin([1,0.72,0.42]),9,0,tension*(0.3+0.35*scene.heat)*(1-0.67*reveal),0);
    }
    for (const flare of scene.flares || []) {
      facing(flare.pos, flare.size, lin(flare.color), 1, 0, flare.gain, 0);
    }

    const ru = prog.ribbon.u;
    gl.useProgram(prog.ribbon.p);
    gl.uniformMatrix4fv(ru.uView, false, view);
    gl.uniformMatrix4fv(ru.uProj, false, proj);
    if (scene.trail && scene.trail.length > 2) {
      const heat = 0.75 + scene.heat * 0.9 + (scene.tightening ? 0.35 : 0);
      drawStrip(
        ribbon(scene.trail, scene.eye, (u) => {
          const width = 0.22 + 0.94 * Math.sin(Math.PI * u) ** 0.75;
          return [width, u ** 1.35];
        }, 0, true),
        lin([1, 0.45, 0.2]), lin([1, 0.83, 0.56]), heat, 0, motionTime, 3,
      );
    }
    if (scene.comet?.ionDir) {
      const c = scene.comet, heat = scene.heat || 0;
      const reach = 8.0 + heat * 12.0;
      const points = [0, 0.12, 0.42, 1].map((u) => add(c.pos, mul(c.ionDir, u * reach)));
      const flicker = calm ? 0.94 + 0.06 * Math.sin(time * 8.4) : 1;
      drawStrip(ribbon(points, scene.eye, (u) => [0.26 + u * 0.45, (1-u)**1.4]),
        lin([0.40,0.66,0.79]), lin([0.80,0.91,0.96]), flicker * (0.65 + heat), 0, motionTime, 2);
    }
    for (const beam of scene.beams || []) {
      const pts = [];
      for (let i = 0; i <= 6; i++) pts.push(add(beam.pos, mul(beam.dir, (i / 6) * beam.length)));
      drawStrip(
        ribbon(pts, scene.eye, (u) => [0.60 + beam.length * 0.068 * u, (1 - u) ** 1.4]),
        lin(beam.color), lin([0.85, 0.94, 1]), beam.gain * 1.25, 0, motionTime, 1,
      );
    }
    if (scene.tether) {
      const heat = scene.tether.heat || 0;
      const wire = [0.66 + 0.34*heat, 0.57 - 0.17*heat, 0.35 - 0.19*heat];
      drawStrip(ribbon([scene.tether.from, scene.tether.to],scene.eye,() => [0.11,1]),
        lin(wire),lin([1,0.77-0.23*heat,0.48-0.20*heat]),0.56+heat*0.53,0.36,motionTime);
    }
    const legs = [scene.arc,...(scene.beyond || [])].filter(leg => leg?.length > 1);
    if (legs.length) {
      gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ZERO,gl.ONE_MINUS_SRC_ALPHA);
      const lined = scene.arcLined;
      let phase = 0;
      for (const [i, leg] of legs.entries()) {
        const terminal = i === legs.length-1;
        // Insert the two shoulders explicitly, even if the final sampled segment is long.
        const points = terminal ? spearTip(leg) : leg;
        const data = ribbon(points,scene.eye,(u,remaining) => {
          const width = (i ? 0.23 : 0.29)*(1-0.19*u);
          const head = terminal && remaining < 1.6 ? Math.min(1.9,remaining*1.9) : 1;
          return [width*head,lined ? 0.95 : 0.81];
        },phase);
        drawStrip(data,lin([0.13,0.73,0.62]),lin(lined ? [0.66,1,0.87] : [0.35,0.87,0.73]),
          lined ? 1.6 : 1.12,0,motionTime,lined ? 5 : 4);
        phase = data[data.length-1];
      }
      gl.blendFuncSeparate(gl.ONE,gl.ONE,gl.ZERO,gl.ONE);
    }

    if (dustCount) {
      const du = prog.dust.u;
      gl.useProgram(prog.dust.p);
      gl.uniformMatrix4fv(du.uView, false, view);
      gl.uniformMatrix4fv(du.uProj, false, proj);
      gl.uniform3fv(du.uOrigin, scene.dust ? scene.dust.origin : scene.target);
      gl.uniform3fv(du.uStreak, scene.dust && calm ? scene.dust.streak : [0, 0, 0]);
      gl.uniform1f(du.uBox, DUST_BOX);
      gl.uniform3fv(du.uColor, lin([1, 0.82, 0.62]));
      gl.uniform1f(du.uGain, 0.2 + scene.heat * 0.35);
      gl.bindVertexArray(dust.vao);
      gl.drawArrays(gl.LINES, 0, dustCount * 2);
    }

    if (scene.sparks && scene.sparks.length) {
      const packed = new Float32Array(scene.sparks.length * 7);
      scene.sparks.forEach((s, i) => {
        const o = i * 7;
        const c = lin(s.color);
        const fade = Math.max(0, s.life);
        packed[o] = s.pos[0];
        packed[o + 1] = s.pos[1];
        packed[o + 2] = s.pos[2];
        packed[o + 3] = (s.size || 3) * (0.5 + fade);
        packed[o + 4] = c[0] * fade;
        packed[o + 5] = c[1] * fade;
        packed[o + 6] = c[2] * fade;
      });
      gl.useProgram(prog.point.p);
      gl.uniformMatrix4fv(prog.point.u.uView, false, view);
      gl.uniformMatrix4fv(prog.point.u.uProj, false, proj);
      gl.uniform1f(prog.point.u.uTwinkle, 0);
      gl.uniform4fv(prog.point.u.uLens, new Float32Array(8));
      gl.uniform1f(prog.point.u.uScale, h / 900);
      gl.uniform1f(prog.point.u.uGain, 3.2);
      gl.bindVertexArray(sparks.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, sparks.buf);
      gl.bufferData(gl.ARRAY_BUFFER, packed, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.POINTS, 0, scene.sparks.length);
    }

    if (scene.reticle) {
      // The mark for the body you would grab. It is never hidden by depth.
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(prog.glow.p);
      gl.bindVertexArray(quad.vao);
      facing(scene.reticle.pos, scene.reticle.radius, lin(scene.reticle.color || WHITE), 2, scene.reticle.locked ? 1 : 0, scene.reticle.gain, scene.reticle.turn || 0);
    }

    // Resolve, bloom, composite.
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    if (target.msaa) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.drawFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.resolve);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }
    gl.bindVertexArray(tri.vao);
    gl.activeTexture(gl.TEXTURE0);
    mips.forEach((mip, i) => {
      const source = i === 0 ? target : mips[i - 1];
      const p = i === 0 ? prog.bright : prog.down;
      gl.bindFramebuffer(gl.FRAMEBUFFER, mip.fbo);
      gl.viewport(0, 0, mip.w, mip.h);
      gl.useProgram(p.p);
      gl.bindTexture(gl.TEXTURE_2D, source.tex);
      gl.uniform1i(p.u.uTex, 0);
      gl.uniform2f(p.u.uTexel, 1 / source.w, 1 / source.h);
      if (i === 0) gl.uniform1f(p.u.uThreshold, hdr ? 1.0 : 0.7);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
    if (optics) {
      const centers = new Float32Array(12), colors = new Float32Array(12);
      let count = 0;
      for (const body of scene.bodies) {
        if ((body.kind !== 1 && !(body.kind === 9 && body.wake > 0)) || count === 4) continue;
        const delta = sub(body.pos,scene.eye), depth = dot(delta,fwd);
        if (depth <= body.radius) continue;
        const radius = body.radius / (2 * tanY * depth);
        const x = 0.5 + dot(delta,right) / (2*tanY*aspect*depth);
        const y = 0.5 + dot(delta,up) / (2*tanY*depth);
        if (x < -radius/aspect || x > 1+radius/aspect || y < -radius || y > 1+radius) continue;
        centers.set([x,y,radius],count*3);
        colors.set(mul(lin(body.color),body.wake ?? 1),count*3);
        count++;
      }
      const ou = prog.optics.u;
      gl.bindFramebuffer(gl.FRAMEBUFFER,optics.fbo);
      gl.viewport(0,0,optics.w,optics.h);
      gl.useProgram(prog.optics.p);
      gl.uniform3fv(ou.uStars,centers);
      gl.uniform3fv(ou.uColors,colors);
      gl.uniform1i(ou.uCount,count);
      gl.uniform1f(ou.uAspect,aspect);
      gl.bindTexture(gl.TEXTURE_2D,target.tex);
      gl.uniform1i(ou.uSource,0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D,(mips[1] || mips[0]).tex);
      gl.uniform1i(ou.uBright,1);
      gl.drawArrays(gl.TRIANGLES,0,3);
      gl.activeTexture(gl.TEXTURE0);
    }
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
    gl.useProgram(prog.up.p);
    gl.uniform1i(prog.up.u.uTex, 0);

    for (let i = mips.length - 1; i > 0; i--) {
      const into = mips[i - 1];
      gl.uniform1f(prog.up.u.uGain,BLOOM_WEIGHTS[i]/BLOOM_WEIGHTS[i-1]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, into.fbo);
      gl.viewport(0, 0, into.w, into.h);
      gl.bindTexture(gl.TEXTURE_2D, mips[i].tex);
      gl.uniform2f(prog.up.u.uTexel, 1 / mips[i].w, 1 / mips[i].h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);

    const post = scene.post || {};
    const cu = prog.composite.u;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(prog.composite.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, target.tex);
    gl.uniform1i(cu.uScene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, mips[0].tex);
    gl.uniform1i(cu.uBloom, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D,optics ? optics.tex : mips[0].tex);
    gl.uniform1i(cu.uOptics,2);
    gl.uniform1i(cu.uUseOptics,Boolean(optics));
    gl.uniform2f(cu.uTexel,1/(cssW*dpr),1/(cssH*dpr));
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1f(cu.uHeat, calm ? scene.heat || 0 : 0);
    gl.uniform1f(cu.uTime, motionTime);
    gl.uniform1f(cu.uBloomGain, (post.bloom ?? 1) * (hdr ? 0.55 : 0.8) / Math.max(1, mips.length * 0.5));
    gl.uniform1f(cu.uExposure, post.exposure ?? 1);
    gl.uniform1f(cu.uFlash, calm ? post.flash || 0 : 0);
    gl.uniform1f(cu.uDanger, post.danger || 0);
    gl.uniform1f(cu.uGrey, post.grey || 0);
    gl.uniform1f(cu.uFade, post.fade || 0);
    gl.uniform1f(cu.uHdr, hdr ? 1 : 0.55);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    startModels();
  }

  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  return {
    ok: true,
    draw,
    dispose() {
      alive = false;
    },
    setQuality(next) {
      quality = next;
    },
    info() {
      return {
        hdr,
        msaa: samples,
        quality: quality.name,
        models: [...models.keys()].sort(),
        size: [canvas.width, canvas.height],
        gpu: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : "",
      };
    },
  };
}

/**
 * Handle WebGL2 context loss and restoration on a canvas by disposing the dead
 * renderer and installing a freshly created one when the context returns.
 */
export function attachContextRecovery(canvas, {
  create = createRenderer,
  getRenderer,
  setRenderer,
  onLost,
  onRestored,
  onFailed,
}) {
  const handleLost = (event) => {
    event.preventDefault();
    getRenderer()?.dispose?.();
    onLost?.();
  };
  const handleRestored = () => {
    getRenderer()?.dispose?.();
    const next = create(canvas);
    if (next.ok) {
      setRenderer(next);
      onRestored?.(next);
    } else {
      onFailed?.(next);
    }
  };
  canvas.addEventListener("webglcontextlost", handleLost);
  canvas.addEventListener("webglcontextrestored", handleRestored);
  return () => {
    canvas.removeEventListener("webglcontextlost", handleLost);
    canvas.removeEventListener("webglcontextrestored", handleRestored);
  };
}
