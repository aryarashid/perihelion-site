import { planeAxes, quatAxis } from "./mesh.js";
import { mulQuat, routeExtras } from "./scene-extras.js";
import { crashRadius, holdRadius } from "./sim.js";
import { add, clamp, dot, len, mul, norm, sub } from "./vec.js";

/**
 * Turns sim state into the plain picture `render.js` draws. Nothing here
 * changes the sim. The title screen goes through the same door as a run.
 */

const KIND = { planet: 0, star: 1, hole: 2, shard: 3, pulsar: 4, moon: 7 };
const VOID = [0.078, 0.055, 0.039];
const VERDIGRIS = [0.12, 0.66, 0.57];
const BRASS = [0.6, 0.42, 0.24];

/** One sky per route. Warm brass early, deep verdigris in the middle, pale dawn at the end. */
const SKIES = {
  cinder: { seed: 1, a: [0.88, 0.5, 0.25], b: [0.12, 0.6, 0.52], band: [0.3, 0.9, 0.2] },
  twins: { seed: 2, a: [0.9, 0.42, 0.2], b: [0.7, 0.5, 0.3], band: [-0.5, 0.8, 0.3] },
  beads: { seed: 3, a: [0.7, 0.58, 0.42], b: [0.16, 0.5, 0.5], band: [0.1, 0.7, -0.7] },
  clock: { seed: 4, a: [0.3, 0.46, 0.68], b: [0.82, 0.5, 0.3], band: [0.6, 0.6, 0.5] },
  glass: { seed: 5, a: [0.5, 0.68, 0.72], b: [0.85, 0.6, 0.35], band: [-0.2, 0.95, -0.2] },
  maw: { seed: 6, a: [0.86, 0.3, 0.14], b: [0.4, 0.2, 0.3], band: [0.7, 0.5, -0.5] },
  procession: { seed: 7, a: [0.82, 0.6, 0.34], b: [0.14, 0.56, 0.5], band: [0, 1, 0.1] },
  last: { seed: 8, a: [0.74, 0.3, 0.2], b: [0.2, 0.44, 0.62], band: [0.4, 0.7, 0.6] },
  carousel: { seed: 9, a: [0.24, 0.62, 0.56], b: [0.86, 0.6, 0.32], band: [-0.6, 0.7, 0.4] },
  lighthouse: { seed: 10, a: [0.36, 0.54, 0.8], b: [0.2, 0.62, 0.56], band: [0.2, 0.6, -0.8] },
  strait: { seed: 11, a: [0.8, 0.26, 0.14], b: [0.84, 0.56, 0.3], band: [0.8, 0.5, 0.3] },
  home: { seed: 12, a: [0.95, 0.74, 0.46], b: [0.9, 0.5, 0.3], band: [0.1, 0.95, -0.3] },
};

/** A route may carry its own `sky` ({ seed, a, b, band }); otherwise the table above. */
export function skyFor(routeId, own = null) {
  if (own) return { key: routeId, void: VOID, ...own };
  const look = SKIES[routeId] || { ...SKIES.cinder, seed: 13 + hashId(routeId) % 991 };
  return { key: routeId, void: VOID, ...look };
}

function hashId(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seedOf(id) {
  return (hashId(id) % 1000) / 1000;
}

function bodyView(b, time, pulse, wake = null) {
  const seed = seedOf(b.id);
  const view = {
    pos: b.pos,
    radius: b.kind === "hole" ? crashRadius(b) : (wake != null && b.wake ? b.radius * (1.28 + 0.18 * wake) : b.radius),
    color: wake == null ? b.color : (b.wake?.color || [1, 0.53, 0.24]),
    // `look` lets a new sim kind borrow an existing picture.
    kind: wake == null ? KIND[b.look || b.kind] ?? 0 : 9,
    wake,
    // `model` names a baked model in js/assets.js. The renderer falls back to the procedural body.
    model: wake == null ? b.model || null : null,
    seed,
    pulse,
    quat: null,
  };
  if (view.kind === 0) {
    view.gas = b.radius >= 2.5 && seed > 0.25;
    if (view.gas && seed < 0.62) {
      view.ringAxis = norm([0.22 + 0.38 * Math.cos(seed * 11), 1, 0.18 + 0.42 * Math.sin(seed * 5)]);
      view.quat = quatAxis(norm([view.ringAxis[2], 0, -view.ringAxis[0]]), Math.acos(view.ringAxis[1]));
    }
  }
  if (view.kind === 4) view.magneticAxis = magneticAxis(b, time);
  if (view.kind === 3) {
    const axis = norm([Math.sin(seed * 40), Math.cos(seed * 23), Math.sin(seed * 71 + 1)]);
    view.quat = quatAxis(axis, time * (0.35 + seed * 0.5) + seed * 6);
  }
  return view;
}

const sceneryCache = new WeakMap();

function distanceToOrbit(point, center, orbit) {
  const offset = sub(point, center);
  if (!orbit) return len(offset);
  const planar = Math.hypot(dot(offset, orbit.t1), dot(offset, orbit.t2));
  return Math.hypot(planar - orbit.radius, dot(offset, orbit.axis));
}

function sceneryFor(route) {
  if (sceneryCache.has(route)) return sceneryCache.get(route);
  let state = hashId(route.id);
  const random = () => {
    state = (Math.imul(state,1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const bodies = route.bodies || [];
  // A parented gate translates with its body. Its swept path is a
  // circle around the orbit centre offset by the gate's world-space local.
  const avoid = (route.rings || []).map(r => {
    const parent = bodies.find(b => b.id === r.parent);
    const center = parent && r.local ? add(parent.orbit?.center || parent.pos, r.local) : r.pos;
    return { center, orbit: parent?.orbit, radius: r.radius * 1.4 + 4 };
  });
  const start = route.spawn?.pos || [0,0,55];
  const end = bodies.at(-1)?.pos || [0,0,-80];
  const planets = bodies.filter(b => (b.look || b.kind) === "planet" || b.kind === "moon");
  const belts = planets.map(b => ({
    pos: b.pos,
    radius: 4*b.radius+6,
    axes: planeAxes(norm([random()-0.5,1,random()-0.5])),
    angle: random()*6.28,
  }));
  const debris = { rock: [], shard: [] };
  const place = (pos,scale,i) => {
    if (len(sub(pos,start)) < 25+scale) return;
    if (avoid.some(r => distanceToOrbit(pos, r.center, r.orbit) < scale + r.radius)) return;
    if (bodies.some(b => distanceToOrbit(pos, b.orbit?.center || b.pos, b.orbit) < scale + b.radius * 1.5)) return;
    const mineral = i%5 === 3 ? "shard" : "rock";
    debris[mineral].push(...pos,scale,random()*6.28,random()*6.28,(random()-0.5)*0.24,random());
  };
  for (let i=0; i<6; i++) {
    place([start[0]+(i%2 ? 1 : -1)*(48+random()*65), (random()-0.5)*71, end[2]-54-random()*99],
      2.8+random()*5.8,i);
  }
  for (let i=0; i<188; i++) {
    let pos;
    if (belts.length && i%3 !== 0) {
      const belt = belts[Math.floor(random()*belts.length)];
      const angle = belt.angle + (random()-0.5)*1.9 + (i%2)*Math.PI;
      const r = belt.radius*(0.85 + random()*0.35);
      pos = add(belt.pos,add(mul(belt.axes.x,r*Math.cos(angle)),mul(belt.axes.y,r*Math.sin(angle))));
      pos[1] += (random()-0.5)*2.8;
    } else {
      const along = random();
      pos = add(start,mul(sub(end,start),along));
      pos[0] += (i%2 ? 1 : -1)*(16+18*along+random()*14);
      pos[1] += 7*Math.sin(5*along) + (random()-0.5)*12;
      pos[2] += (random()-0.5)*25;
    }
    place(pos,0.08+0.71*random()**3,i);
  }
  debris.rock = new Float32Array(debris.rock);
  debris.shard = new Float32Array(debris.shard);
  // An outer world sits well beyond the playable lane. It only enters the
  // picture in some systems, so the horizon does not repeat every delivery.
  const outer = (hashId(route.id)%3 === 1 || route.id === "beads") ? bodyView({
    id: route.id+"-outer", kind: "planet", pos: [
      start[0] + (hashId(route.id)%2 ? -1 : 1)*(119+random()*36),
      23+random()*30, end[2]-137-random()*25,
    ],
    radius: 23, color: (route.sky || SKIES[route.id] || SKIES.cinder).a,
  },0,0) : null;
  if (outer) outer.gas = true;
  const result = { debris, outer };
  sceneryCache.set(route,result);
  return result;
}

function lightsFor(bodies, pulses, wake, ember) {
  const lights = [];
  for (const b of bodies) {
    if (b.wake || (ember && b.kind === "star")) {
      const heat = b.wake ? wake : 0.12;
      if (heat > 0) lights.push({ pos: b.pos, color: b.wake?.color || b.color, power: heat * (2.4 + b.radius * 0.28) });
    } else if (b.kind === "star") lights.push({ pos: b.pos, color: b.color, power: 2.4 + b.radius * 0.28 });
    else if (b.kind === "pulsar") lights.push({ pos: b.pos, color: b.color, power: 0.5 + 2.6 * (pulses[b.id] ?? 1) });
    else if (b.kind === "hole") lights.push({ pos: b.pos, color: b.color, power: 1.1 });
  }
  lights.sort((a, b) => b.power - a.power);
  return lights.slice(0, 4);
}

function ringView(ring, state) {
  if (ring.taken) {
    const flash = state.flash || 0;
    return { pos: ring.pos, normal: ring.normal, radius: ring.radius, color: BRASS, glow: 0.3 + flash * 6, film: flash * 1.5 };
  }
  if (state.lined) {
    return { pos: ring.pos, normal: ring.normal, radius: ring.radius, color: [0.62, 1, 0.9], glow: 4.6, film: 2.2 };
  }
  if (state.next) {
    return { pos: ring.pos, normal: ring.normal, radius: ring.radius, color: VERDIGRIS, glow: 2.1 + 0.5 * state.beat, film: 0.9 };
  }
  return { pos: ring.pos, normal: ring.normal, radius: ring.radius, color: VERDIGRIS, glow: 0.28, film: 0 };
}

function diskFor(b) {
  const radius = b.radius * 2.6;
  return {
    pos: b.pos,
    radius,
    normal: norm([0.2, 0.95, 0.15]),
    color: [1, 0.42, 0.16],
    inner: (crashRadius(b) * 1.12) / radius,
    seed: seedOf(b.id),
  };
}

function magneticAxis(b, time) {
  const spin = time * Math.PI / (b.period || 2) + seedOf(b.id) * 6;
  return norm([Math.sin(spin) * 0.42, 1, Math.cos(spin) * 0.42]);
}

function propView(p, time, wake) {
  let pos = p.pos, quat = p.quat || null;
  if (p.orbit) {
    const orbit = p.orbit;
    const axes = planeAxes(orbit.axis || [0, 1, 0]);
    const angle = (orbit.phase || 0) + time * (orbit.omega ?? 0.05);
    const radial = add(mul(axes.x, Math.cos(angle)), mul(axes.y, Math.sin(angle)));
    pos = add(orbit.center, mul(radial, orbit.radius));
    quat = mulQuat(quatAxis(norm([0.34, 0.81, 0.47]), time * (p.tumble ?? orbit.tumble ?? 0.09)), quat || [0, 0, 0, 1]);
  }
  return { ...p, pos, quat, tint: p.tint || [1, 1, 1],
    glow: (p.glow || 0) + (p.model === "lighthouse" ? wake * 1.1 : 0) };
}

function beamsFor(b, time, pulse) {
  if (pulse < 0.03) return [];
  const dir = magneticAxis(b, time);
  const beam = (d) => ({ pos: add(b.pos, mul(d, b.radius * 0.9)), dir: d, length: 44, color: b.color, gain: 1.5 * pulse });
  return [beam(dir), beam(mul(dir, -1))];
}

/**
 * @param state  a sim state, or the title's stand-in with the same shape
 * @param fx     what the shell knows and the sim does not: camera, pulses, flashes, sparks
 */
export function buildScene(state, fx) {
  const time = fx.time || 0;
  const wake = clamp(fx.wake || 0, 0, 1);
  const pulses = fx.pulses || {};
  const ember = Boolean(fx.afterKindling && !state.phase);
  const alive = state.bodies.filter((b) => b.alive);
  const next = state.rings.find((r) => !r.taken);
  const held = state.holding ? alive.find((b) => b.id === state.holding) : null;
  const guide = fx.guide;
  const lined = Boolean(guide && next && guide.taken?.includes(next.id));
  const comet = fx.hideComet ? null : { pos: state.comet.pos, vel: state.comet.vel, radius: 0.62 };

  // Radiation pressure follows the nearest stellar source even while the dust bends in orbit.
  if (comet) {
    let nearest = Infinity;
    for (const body of alive) {
      const kind = body.look || body.kind;
      if (kind !== "star" && kind !== "pulsar") continue;
      const away = sub(comet.pos, body.pos);
      const d = len(away);
      if (d > 0.001 && d < nearest) {
        comet.ionDir = mul(away, 1 / d);
        nearest = d;
      }
    }
  }
  const motionTime = fx.reduced ? 0 : time;
  const scenery = sceneryFor(state.route);
  const scene = {
    debris: scenery.debris,
    eye: fx.eye,
    target: fx.target,
    up: fx.up,
    heat: fx.heat,
    reduced: fx.reduced,
    time, wake, tightening: Boolean(state.tightening),
    sky: skyFor(state.route.id, state.route.sky),
    lights: lightsFor(alive, pulses, wake, ember),
    bodies: alive.map((b) => bodyView(b, motionTime, b.kind === "pulsar" ? pulses[b.id] ?? 1 : b.id === fx.targetId ? 1 : 0,
      b.wake ? wake : ember && b.kind === "star" ? 0.12 : null)),
    rings: state.rings.map((ring) => ({
      ...ringView(ring, {
        lined: lined && ring.id === next.id,
        next: ring.id === next?.id,
        flash: fx.ringFlash?.[ring.id] || 0,
        beat: 0.5 + 0.5 * Math.sin(motionTime * 3.1),
      }),
      next: ring.id === next?.id,
      taken: ring.taken,
    })),
    doors: [],
    disks: alive.filter((b) => b.kind === "hole").map(diskFor),
    holes: alive.filter((b) => b.kind === "hole").map((b) => ({ pos: b.pos, radius: crashRadius(b) })),
    beams: alive.filter((b) => b.kind === "pulsar").flatMap((b) => beamsFor(b, motionTime, pulses[b.id] ?? 1)),
    comet,
    // At rest the camera can orbit the surviving brass parcel after its coma burns out.
    parcel: fx.hideComet && state.phase === "dead" ? { pos: state.comet.pos, vel: state.comet.vel, radius: 0.62 } : comet,
    flightTime: state.phase === "play" ? state.time : null,
    trail: comet && state.trail.length ? [...state.trail, state.comet.pos] : state.trail,
    arc: guide ? guide.arc : null,
    beyond: guide?.beyond || [],
    arcLined: lined,
    tether: null,
    orbit: null,
    reticle: null,
    sparks: fx.sparks,
    dust: { origin: state.comet.pos, streak: mul(state.comet.vel, 0.055) },
    post: fx.post,
    // Set dressing: { model, pos, quat, scale, tint, glow }. Routes list theirs as `props`.
    props: (state.route.props || []).map(p => propView(p, fx.reduced ? 0 : state.time ?? time, wake)),
  };

  if (scenery.outer) scene.bodies.push(scenery.outer);

  if (held && comet) {
    const toComet = norm(sub(state.comet.pos, held.pos));
    scene.tether = { heat: state.tightening ? 1 : clamp(fx.holdFrac || 0, 0, 1), from: state.comet.pos, to: add(held.pos, mul(toComet, held.radius)) };
    scene.orbit = { pos: held.pos, normal: state.axis, radius: holdRadius(held) };
  }
  const target = held || (!fx.noTarget && alive.find((b) => b.id === fx.targetId));
  if (comet && target) {
    scene.reticle = {
      pos: target.pos, radius: Math.max(target.radius * (held ? 1.42 : 1.62), 2.6),
      color: [0.97, 0.94, 0.86], gain: held ? 1.6 : 0.59,
      locked: Boolean(held), turn: motionTime * 0.04,
    };
  }
  const extra = routeExtras(state, fx);
  for (const key of Object.keys(extra)) {
    scene[key] = Array.isArray(scene[key]) ? scene[key].concat(extra[key]) : extra[key];
  }
  return scene;
}
