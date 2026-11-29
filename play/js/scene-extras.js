import { planeAxes, quatAxis, quatFromTo } from "./mesh.js";
import { add, clamp, cross, dot, mul, norm, sub } from "./vec.js";

/**
 * Route-specific additions to the draw list. Return an object whose keys are
 * draw-list fields (`flares`, `beams`, `props`, `disks`, `sparks`...); arrays
 * are appended to what `scene.js` built, anything else replaces it.
 * Nothing here may change the sim.
 *
 * Two things live here: the doors of the last act, and the cold sun at the
 * end of it.
 */

/** A pair of doors shares a tone, so two pairs on one route read as two. */
const TONES = [
  { rim: [0.95, 0.92, 0.86], pool: [0.62, 0.78, 0.84] },
  { rim: [0.95, 0.74, 0.46], pool: [0.92, 0.6, 0.3] },
];
const SPEAR = [0.3, 0.9, 0.78];
const SPEAR_LINED = [0.62, 1, 0.9];

function seedOf(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

/**
 * A mouth is a brass hoop with a slow pool turning in it. It brightens when
 * the spear reaches into it, and so does its twin, so the eye finds the way out.
 */
function doorPictures(state, fx, out) {
  const doors = state.doors || [];
  if (!doors.length) return;
  const guide = fx.guide;
  const reached = new Set();
  for (const id of guide?.doors || []) {
    reached.add(id);
    const twin = doors.find((d) => d.id === id)?.pair;
    if (twin) reached.add(twin);
  }
  const next = state.rings.find((r) => !r.taken);
  const lined = Boolean(next && guide?.taken?.includes(next.id));
  for (const door of doors) {
    const tone = TONES[door.tone || 0] || TONES[0];
    const flash = clamp(fx.doorFlash?.[door.id] || 0, 0, 1);
    const open = clamp(fx.doorOpen?.[door.id] || 0, 0, 1);
    const fade = 1 - open * open * (3 - 2 * open);
    if (fade < 0.001) continue;
    const on = reached.has(door.id);
    const color = on && lined ? SPEAR_LINED : tone.pool;
    const radius = door.radius * (1 + 2.4 * open);
    const exit = doors.find((d) => d.id === door.pair);
    const index = guide?.doors?.indexOf(door.id) ?? -1;
    const leg = guide?.beyond?.[index];
    let needle = [0, 0];
    if (exit && index >= 0) {
      const axes = planeAxes(door.axis);
      const direction = lined && next ? sub(next.pos, exit.pos)
        : leg?.length > 1 ? sub(leg[1], leg[0]) : exit.axis;
      // Undo the same shortest turn used to transport a flight through the pair.
      const q = quatFromTo(exit.axis, mul(door.axis, -1));
      const axis = q.slice(0,3);
      const twist = mul(cross(axis,direction),2);
      const near = add(direction,add(mul(twist,q[3]),cross(axis,twist)));
      const x = dot(near, axes.x), y = dot(near, axes.y);
      const span = Math.hypot(x, y);
      // Dead ahead reads as the twelve-o'clock index on the near instrument.
      needle = span > 0.01 ? [x / span, y / span] : [0, 1];
    }
    out.doors.push({ pos: door.pos, normal: door.axis, radius, fade, color, rim: tone.rim,
      gain: 0.62 + (on ? 0.7 : 0) + (on && lined ? 0.7 : 0) + 2 * flash,
      needle, seed: seedOf(door.id) });
    out.flares.push({ pos: door.pos, size: radius * (1.45 + flash), color,
      gain: fade * (0.035 + (on ? 0.06 : 0) + 0.34 * flash * flash) });
  }
  for (const [i, leg] of (guide?.beyond || []).entries()) {
    const far = doors.find(d => d.id === guide.doors?.[i])?.pair;
    const fade = 1 - clamp(fx.doorOpen?.[far] || 0, 0, 1);
    if (leg.length) out.flares.push({ pos: leg[0], size: 1.4, color: lined ? SPEAR_LINED : SPEAR,
      gain: fade * (lined ? 0.5 : 0.22) });
  }
}

/**
 * The cold sun and the machine around it. A route names the machine as
 * `machine: { model, pos, scale, axis, turn }`. `fx.wake` runs from 0 to 1
 * after the coal lands: the brass lights, the sun flares, and the sky is
 * baked again as a morning.
 */
function hearthPictures(state, fx, out) {
  const machine = state.route.machine;
  if (!machine) return;
  const wake = clamp(fx.wake || 0, 0, 1);
  const cold = state.bodies.find((b) => b.wake);
  const axis = norm(machine.axis || [0, 1, 0]);
  const spin = wake * (fx.reduced ? 0.12 : 0.45 + (fx.time || 0) * (machine.turn || 0.02) * 5);
  const tilt = quatFromTo([0, 1, 0], axis);
  const about = quatAxis(axis, spin);
  out.props.push({
    model: machine.model,
    // The armillary spans roughly -0.44..0.80 in the normalized casting, above its pedestal.
    pos: sub(machine.pos, mul(axis, 0.18 * machine.scale)),
    scale: machine.scale,
    quat: mulQuat(about, tilt),
    tint: mix([0.5, 0.46, 0.42], [1, 0.9, 0.74], wake),
    glow: 0.20 * wake,
    hearth: cold ? [...cold.pos, wake] : null,
  });
  if (state.route.dawn) {
    const night = state.route.sky;
    out.dawn = { ...night, ...state.route.dawn, key: state.route.id + "-dawn",
      void: [0.078, 0.055, 0.039], seed: night?.seed ?? state.route.dawn.seed,
      band: night?.band ?? state.route.dawn.band };
  }
  if (!cold) return;
  if (wake <= 0) {
    // Before it lights there is only a faint rim, so it can be found in the dark.
    out.flares.push({ pos: cold.pos, size: cold.radius * 2.6, color: [0.5, 0.42, 0.36], gain: 0.05 });
    return;
  }
  // The first breath is white and wide, then it settles into a sun.
  const burst = Math.sin(Math.PI * Math.min(1, wake * 2)) ** 2;
  const color = cold.wake.color;
  out.flares.push({ pos: cold.pos, size: cold.radius * (3 + 4 * wake), color, gain: 0.13 * wake + 0.14 * burst });
  out.flares.push({ pos: cold.pos, size: cold.radius * (2 + 2 * burst), color: [1, 0.96, 0.88], gain: 0.24 * burst });
  if (!fx.reduced) {
    const axes = planeAxes(axis);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + fx.time * 0.07;
      const dir = norm(add(mul(axes.x, Math.cos(a)), mul(axes.y, Math.sin(a))));
      out.beams.push({ pos: add(cold.pos, mul(dir, cold.radius)), dir, length: 16 + 22 * wake, color, gain: 0.20 * wake * (0.6 + 0.4 * Math.sin(fx.time * 0.9 + i)) });
    }
  }
}

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function mulQuat(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function routeExtras(state, fx) {
  const out = { props: [], doors: [], flares: [], beams: [] };
  doorPictures(state, fx, out);
  hearthPictures(state, fx, out);
  for (const key of Object.keys(out)) {
    if (Array.isArray(out[key]) && !out[key].length) delete out[key];
  }
  return out;
}
