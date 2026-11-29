import { add, cross, dot, len, mul, norm, sub } from "./vec.js";

/**
 * Chase camera. World is y-up, right-handed.
 * The eye sits behind velocity, so (eye - comet) · vel < 0.
 * Right is forward × up. For velocity (0,0,-1) that right is +x.
 */
export function chasePose(pos, vel, heading = [0, 0, -1], opts = null) {
  const speed = len(vel);
  const raw = speed > 0.4 ? norm(vel) : heading;
  // A comet flying straight up or down would put the eye on the up axis.
  // Keep the last level heading and cap the pitch the camera follows.
  const level = Math.hypot(raw[0], raw[2]);
  const flat = level > 0.2 ? [raw[0] / level, 0, raw[2] / level] : heading;
  const y = Math.max(-0.82, Math.min(0.82, raw[1]));
  const h = Math.sqrt(1 - y * y);
  const fwd = [flat[0] * h, y, flat[2] * h];
  const dist = 16 + Math.min(speed, 32) * 0.22;
  const height = 6.5 + Math.min(speed, 32) * 0.1;
  let eye = add(add(pos, mul(fwd, -dist)), [0, height, 0]);
  let target = add(pos, mul(fwd, 7));
  if (opts?.lookAt) {
    const w = opts.lookWeight ?? 0.28;
    const toward = sub(opts.lookAt, pos);
    const d = len(toward);
    if (d > 0.5) {
      const cap = Math.min(d, 26);
      const aim = add(pos, mul(toward, cap / d));
      target = add(mul(target, 1 - w), mul(aim, w));
    }
    if (opts.axis && opts.lift) {
      eye = add(eye, mul(norm(opts.axis), opts.lift));
    }
  }
  return { eye, target, up: [0, 1, 0], heading: flat };
}

/** Death and the title orbit the comet instead of chasing it. */
export function orbitPose(pos, angle, dist = 22) {
  const eye = [
    pos[0] + Math.cos(angle) * dist,
    pos[1] + dist * 0.38,
    pos[2] + Math.sin(angle) * dist,
  ];
  return { eye, target: pos.slice(), up: [0, 1, 0] };
}

/** Columns: right, up, forward. Forward is the direction the camera looks. */
export function basis(pose) {
  const f = norm(sub(pose.target, pose.eye));
  const r = norm(cross(f, pose.up));
  const u = cross(r, f);
  return { f, r, u };
}

/** Column-major view matrix. A point in front of the camera has view-space z < 0. */
export function viewMatrix(eye, target, up) {
  const f = norm(sub(target, eye));
  const s = norm(cross(f, up));
  const u = cross(s, f);
  const m = new Float32Array(16);
  m[0] = s[0];
  m[1] = u[0];
  m[2] = -f[0];
  m[3] = 0;
  m[4] = s[1];
  m[5] = u[1];
  m[6] = -f[1];
  m[7] = 0;
  m[8] = s[2];
  m[9] = u[2];
  m[10] = -f[2];
  m[11] = 0;
  m[12] = -dot(s, eye);
  m[13] = -dot(u, eye);
  m[14] = dot(f, eye);
  m[15] = 1;
  return m;
}

/** Vertical field of view in radians. Tall frames open wider and heat less. */
export function viewFov(tall, heat) {
  const h = Number.isFinite(heat) ? heat : 0;
  return ((tall ? 66 : 52) + h * (tall ? 8 : 14)) * Math.PI / 180;
}

export function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = 2 * far * near * nf;
  m[15] = 0;
  return m;
}

export function mulMatPoint(m, p) {
  const x = p[0];
  const y = p[1];
  const z = p[2];
  const w = p.length > 3 ? p[3] : 1;
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12] * w,
    m[1] * x + m[5] * y + m[9] * z + m[13] * w,
    m[2] * x + m[6] * y + m[10] * z + m[14] * w,
    m[3] * x + m[7] * y + m[11] * z + m[15] * w,
  ];
}

/**
 * Pick the body most aligned with a world-space aim direction.
 * `dir` does not need to be a unit vector. Below `minLen` or a weak
 * alignment, nothing is picked.
 */
export function pickByDir(origin, bodies, dir, minDot = 0.55, filter = null) {
  if (len(dir) < 0.25) return null;
  const d = norm(dir);
  let best = null;
  let bestDot = minDot;
  for (const b of bodies) {
    if (filter ? !filter(b) : !b.alive) continue;
    const to = norm(sub(b.pos, origin));
    const align = dot(to, d);
    if (align > bestDot) {
      bestDot = align;
      best = b.id;
    }
  }
  return best;
}
