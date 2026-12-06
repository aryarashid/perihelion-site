import { comboName } from "./routes.js";
import { add, clamp, cross, dot, len, mul, norm, sub } from "./vec.js";

export const STEP = 1 / 120;
export const HOLD_REACH = 46;
const MAX_SPEED = 48;
const HOLD_ACCEL = 12;
const HOLD_SPEED = 18;
const TIGHTEN_ACCEL = 26;
const TIGHTEN_SPEED = 32;
const TIGHTEN_SPRING = 3.5;
const TIGHTEN_BURN = 1.65;
const ACCEL_CAP = 72;
const HOLD_SPRING = 2.4;
const DRIFT_TIME = 3.5;
const COMBO_TIME = 2.8;
const RELEASE_COOLDOWN = 0.4;
const COMET = 0.45;
const TRAIL = 150;
/** The inner part of a graze shell. Passing through it is a sear. */
const SEAR = 0.36;

const SCORCH = { star: 12, pulsar: 12, hole: 7 };
/** How long the spear is, in seconds of flight. The courier reads the same length. */
export const SPEAR = 1.25;
/** Going through a door scores, and keeps a chain alive. */
const DOOR_POINTS = 150;

function cloneBody(b) {
  return {
    ...b,
    pos: b.pos.slice(),
    vel: b.vel ? b.vel.slice() : [0, 0, 0],
    alive: true,
    grazed: false,
    seared: false,
    pulseOn: true,
    color: b.color.slice(),
    orbit: b.orbit
      ? {
          ...b.orbit,
          center: b.orbit.center.slice(),
          axis: b.orbit.axis.slice(),
          t1: b.orbit.t1.slice(),
          t2: b.orbit.t2.slice(),
        }
      : null,
  };
}

/**
 * A door is a flat mouth in the sky, paired with one other. `axis` is the way
 * out of it. Doors are not bodies: they do not pull, and nothing holds them.
 */
function cloneDoor(d) {
  return { ...d, pos: d.pos.slice(), axis: norm(d.axis) };
}

export function makeState(route, mode = "heist") {
  const state = {
    route,
    mode,
    phase: "intro",
    phaseT: 0,
    bodies: route.bodies.map(cloneBody),
    doors: (route.doors || []).map(cloneDoor),
    rings: route.rings.map((r, i) => ({
      ...r,
      pos: r.pos.slice(),
      normal: r.normal.slice(),
      local: r.local ? r.local.slice() : null,
      // How far a ring pinned to a moving body went in the last step. See `crossRing`.
      moved: [0, 0, 0],
      taken: false,
      next: i === 0,
    })),
    comet: {
      pos: route.spawn.pos.slice(),
      vel: route.spawn.vel.slice(),
    },
    prevPos: route.spawn.pos.slice(),
    holding: null,
    tightening: false,
    // The last body held, and the one that was last when a ring was taken.
    slung: null,
    spent: null,
    releaseT: 0,
    axis: [0, 1, 0],
    holdTime: 0,
    score: 0,
    combo: 0,
    comboT: 0,
    comboName: "",
    time: 0,
    driftT: 0,
    death: null,
    trail: [],
    shards: 0,
    stats: { grazes: 0, sears: 0, rings: 0, fast: 0, chain: 0, holds: 0, doors: 0 },
    events: [],
    hint: "",
    trailTick: 0,
    // Set once the parcel has come to rest after the last ring. See `land`.
    landed: false,
  };
  placeBodies(state);
  syncRings(state);
  for (const ring of state.rings) ring.moved = [0, 0, 0];
  return state;
}

function bodyById(state, id) {
  return state.bodies.find((b) => b.id === id) || null;
}

function placeBodies(state) {
  for (const b of state.bodies) {
    if (!b.orbit) continue;
    const ang = b.orbit.phase + state.time * b.orbit.omega;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const radial = add(mul(b.orbit.t1, c), mul(b.orbit.t2, s));
    const tangential = add(mul(b.orbit.t1, -s), mul(b.orbit.t2, c));
    b.pos = add(b.orbit.center, mul(radial, b.orbit.radius));
    b.vel = mul(tangential, b.orbit.radius * b.orbit.omega);
  }
}

function syncRings(state) {
  for (const ring of state.rings) {
    if (!ring.parent) continue;
    const parent = bodyById(state, ring.parent);
    if (!parent) continue;
    const pos = add(parent.pos, ring.local);
    ring.moved = sub(pos, ring.pos);
    ring.pos = pos;
  }
}

function muOf(b) {
  if (b.kind === "pulsar") return b.pulseOn ? b.mu : b.mu * 0.55;
  return b.mu;
}

function pulseBodies(state) {
  for (const b of state.bodies) {
    if (b.kind !== "pulsar") continue;
    const period = b.period || 2;
    const duty = b.duty ?? 0.5;
    const p = (state.time % period) / period;
    b.pulseOn = p < duty;
  }
}

function crashRadius(b) {
  if (b.kind === "hole") return b.radius * 0.82;
  return b.radius;
}

function holdRadius(b) {
  if (b.kind === "hole") return b.radius * 2.7;
  if (b.kind === "shard") return b.radius * 3.4;
  return b.radius * 4.05;
}

export function holdable(b) {
  return Boolean(b && b.alive && b.kind !== "shard");
}

export function inHoldReach(state, b, slack = 0) {
  return holdable(b) && len(sub(b.pos, state.comet.pos)) <= HOLD_REACH + slack;
}

function tightenRadius(b) {
  return Math.max(crashRadius(b) + COMET + 0.35, b.radius + COMET + Math.max(0.35, (b.graze - COMET) * 0.62));
}

/**
 * Orbit axis is captured once, from offset × velocity, then flipped so
 * axis × radial agrees with the incoming swing. Later frames reuse it.
 */
function beginHold(state, id) {
  const b = bodyById(state, id);
  if (!inHoldReach(state, b, 2)) return;
  const offset = sub(state.comet.pos, b.pos);
  if (len(offset) < 0.05) return;
  let axis = cross(offset, state.comet.vel);
  if (len(axis) < 0.35) {
    const helper = Math.abs(offset[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    axis = cross(offset, helper);
  }
  axis = norm(axis);
  let tangent = cross(axis, offset);
  if (dot(tangent, state.comet.vel) < 0) axis = mul(axis, -1);
  state.holding = id;
  state.tightening = false;
  state.slung = id;
  state.axis = axis;
  state.holdTime = 0;
  state.stats.holds += 1;
  state.events.push({ type: "hold", id, kind: b.kind, pos: b.pos.slice() });
}

function scoreEvent(state, type, base, pos, extra = {}) {
  if (state.comboT > 0) state.combo += 1;
  else state.combo = 1;
  state.comboT = COMBO_TIME;
  state.comboName = comboName(state.combo);
  state.stats.chain = Math.max(state.stats.chain, state.combo);
  const points = base * state.combo;
  state.score += points;
  state.events.push({
    type,
    points,
    combo: state.combo,
    name: state.comboName,
    pos: pos.slice(),
    ...extra,
  });
}

function kill(state, death, pos) {
  state.phase = "dying";
  state.phaseT = 0;
  state.death = death;
  state.holding = null;
  state.tightening = false;
  state.events.push({ type: "death", death, pos: pos.slice() });
}

function integrateFree(state, dt, thrust) {
  let acc = [0, 0, 0];
  for (const b of state.bodies) {
    if (!b.alive) continue;
    const toward = sub(b.pos, state.comet.pos);
    const r = Math.max(len(toward), 0.001);
    const mag = Math.min(ACCEL_CAP, muOf(b) / Math.max(r * r, (b.radius * 0.45) ** 2));
    acc = add(acc, mul(norm(toward), mag));
  }
  let vel = add(state.comet.vel, mul(acc, dt));
  if (thrust) {
    const sp = len(vel);
    const dir = sp > 0.25 ? norm(vel) : [0, 0, -1];
    vel = add(vel, mul(dir, 12 * dt));
  }
  const sp = len(vel);
  if (sp > MAX_SPEED) vel = mul(vel, MAX_SPEED / sp);
  state.comet.vel = vel;
  state.comet.pos = add(state.comet.pos, mul(vel, dt));
}

function integrateHold(state, dt, tighten = false) {
  const b = bodyById(state, state.holding);
  if (!b || !b.alive) {
    state.holding = null;
    state.tightening = false;
    return;
  }
  const offset = sub(state.comet.pos, b.pos);
  let radial = sub(offset, mul(state.axis, dot(offset, state.axis)));
  let r = len(radial);
  if (r < 0.05) radial = norm(cross(state.axis, [1, 0, 0]));
  else radial = mul(radial, 1 / r);
  r = Math.max(r, 0.05);
  const target = tighten ? tightenRadius(b) : holdRadius(b);
  const spring = tighten ? TIGHTEN_SPRING : HOLD_SPRING;
  const newR = r + (target - r) * (1 - Math.exp(-dt * spring));
  const tangent = norm(cross(state.axis, radial));
  let speed = len(state.comet.vel);
  const accel = tighten ? TIGHTEN_ACCEL : HOLD_ACCEL;
  const top = tighten ? TIGHTEN_SPEED : HOLD_SPEED;
  speed = clamp(speed + accel * dt, 8, top);
  // Advance along the orbit. Position is rebuilt from the axis, so the
  // tangent has to rotate the radius or the comet sticks to one point.
  const angle = (speed / Math.max(newR, 0.5)) * dt;
  const dir = norm(add(mul(radial, Math.cos(angle)), mul(tangent, Math.sin(angle))));
  const leave = norm(cross(state.axis, dir));
  state.comet.pos = add(b.pos, mul(dir, newR));
  state.comet.vel = add(mul(leave, speed), b.vel);
  state.holdTime += tighten ? dt * TIGHTEN_BURN : dt;
  const limit = SCORCH[b.kind];
  if (limit && state.holdTime > limit) kill(state, "scorch", state.comet.pos);
}

function segmentHits(prev, next, center, radius) {
  const ab = sub(next, prev);
  const t = clamp(dot(sub(center, prev), ab) / Math.max(dot(ab, ab), 1e-8), 0, 1);
  const closest = add(prev, mul(ab, t));
  return len(sub(closest, center)) < radius;
}

function collide(state) {
  const prev = state.prevPos;
  const next = state.comet.pos;
  for (const b of state.bodies) {
    if (!b.alive) continue;
    const r = crashRadius(b) + COMET * 0.25;
    if (!segmentHits(prev, next, b.pos, r) && len(sub(next, b.pos)) > r) continue;
    if (b.kind === "shard") {
      b.alive = false;
      state.shards += 1;
      const away = norm(sub(next, b.pos));
      state.comet.vel = add(state.comet.vel, mul(away, 6));
      scoreEvent(state, "shard", 40, b.pos);
      continue;
    }
    if (state.holding === b.id) continue;
    const death = b.kind === "hole" ? "hole" : b.kind === "star" || b.kind === "pulsar" ? "sun" : "world";
    kill(state, death, next);
    return;
  }
}

function grazes(state) {
  if (state.phase !== "play") return;
  for (const b of state.bodies) {
    if (!b.alive) continue;
    const d = len(sub(state.comet.pos, b.pos));
    const inner = b.radius + COMET;
    const outer = b.radius + b.graze;
    if (d < outer && d > inner && (state.holding !== b.id || state.tightening)) {
      if (!b.grazed) {
        b.grazed = true;
        state.stats.grazes += 1;
        scoreEvent(state, "graze", 100, b.pos, { speed: len(state.comet.vel), id: b.id, at: state.comet.pos.slice() });
      }
      if (!b.seared && b.kind !== "shard" && d < searRadius(b)) {
        b.seared = true;
        state.stats.sears += 1;
        scoreEvent(state, "sear", 250, b.pos, { speed: len(state.comet.vel), id: b.id, at: state.comet.pos.slice() });
      }
    } else if (d > outer * 1.2) {
      b.grazed = false;
      b.seared = false;
    }
  }
}

/** Inside this distance a graze becomes a sear. Still outside the crash radius. */
function searRadius(b) {
  return b.radius + COMET + (b.graze - COMET) * SEAR;
}

/** Where the step from `prev` to `next` goes through a flat hoop, or null. */
function hoopPoint(prev, next, pos, n, radius) {
  const dp = dot(sub(prev, pos), n);
  const dn = dot(sub(next, pos), n);
  if (dp === 0 && dn === 0) return null;
  if (dp * dn > 0) return null;
  const t = dp / (dp - dn);
  if (t < 0 || t > 1) return null;
  const p = add(prev, mul(sub(next, prev), t));
  const lateral = sub(p, add(pos, mul(n, dot(sub(p, pos), n))));
  return len(lateral) <= radius ? p : null;
}

/**
 * Whether the step from `prev` to `next` goes through the ring. `moved` is how
 * far the ring itself went in that step. A ring that rides a moon is tested in
 * its own frame, so its motion cannot carry its plane past the comet between
 * two steps and let a pass through the hoop go uncounted.
 */
function crossRing(prev, next, ring, moved = null, from = 0, to = 1) {
  if (!moved) return hoopPoint(prev, next, ring.pos, ring.normal, ring.radius) !== null;
  // A door splits a step: `from` and `to` are how far through the step this piece runs.
  const at = sub(ring.pos, mul(moved, 1 - to));
  return hoopPoint(add(prev, mul(moved, to - from)), next, at, ring.normal, ring.radius) !== null;
}

/** Rotate `v` by the shortest turn that takes the unit vector `from` onto `to`. */
function turn(v, from, to) {
  const c = dot(from, to);
  const k = cross(from, to);
  const s = len(k);
  if (s < 1e-6) {
    if (c > 0) return v.slice();
    // Opposite ways: half a turn about an axis square to both, the same one every time.
    const helper = Math.abs(from[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const h = norm(cross(from, helper));
    return sub(mul(h, 2 * dot(h, v)), v);
  }
  const u = mul(k, 1 / s);
  return add(add(mul(v, c), mul(cross(u, v), s)), mul(u, dot(u, v) * (1 - c)));
}

/**
 * A comet that crosses a door's mouth leaves by its twin in the same step.
 * Speed is kept. Heading, and where in the mouth it crossed, turn by the
 * rotation that takes "into this door" onto "out of the other".
 *
 * A door only takes what has been let go. A held comet is on its tether and
 * swings through a mouth as if it were not there, so a door can sit right
 * beside an orbit and the spear is the only thing that reaches through it.
 */
function doors(state) {
  if (state.phase !== "play" || state.holding) return 0;
  // One step can reach a ring before a mouth, or a second mouth just past the first.
  // Take crossings in the order they are flown, and never re-enter the mouth just left.
  let left = null;
  // How far through the step the comet is: 0 at its start, the far mouth after a door.
  let at = 0;
  for (let hop = 0; hop < 4; hop++) {
    let best = null;
    for (const door of state.doors) {
      if (door.id === left) continue;
      const twin = state.doors.find((d) => d.id === door.pair);
      if (!twin) continue;
      const hit = hoopPoint(state.prevPos, state.comet.pos, door.pos, door.axis, door.radius);
      if (!hit) continue;
      const t = len(sub(hit, state.prevPos));
      if (!best || t < best.t) best = { door, twin, hit, t };
    }
    if (!best) return at;
    const { door, twin, hit } = best;
    const span = len(sub(state.comet.pos, state.prevPos));
    const hitAt = at + (1 - at) * (span > 0 ? best.t / span : 0);
    // What lies between here and the mouth happens first: a crash, or the next ring.
    const end = state.comet.pos;
    state.comet.pos = hit;
    collide(state);
    if (state.phase === "play") rings(state, at, hitAt);
    if (state.phase !== "play") return at;
    state.comet.pos = end;
    const into = mul(door.axis, -1);
    const vel = turn(state.comet.vel, into, twin.axis);
    const out = add(twin.pos, turn(sub(hit, door.pos), into, twin.axis));
    const rest = turn(sub(state.comet.pos, hit), into, twin.axis);
    // Always a little past the far mouth, so the next step cannot cross it again.
    const pos = add(add(out, rest), mul(norm(vel), 0.02));
    state.comet.vel = vel;
    state.comet.pos = pos;
    // Everything later this step looks only at the short way out of the far mouth.
    state.prevPos = out;
    // The ribbon starts again at the far mouth. A line across the jump was never flown.
    state.trail = [out.slice()];
    state.stats.doors += 1;
    scoreEvent(state, "door", DOOR_POINTS, hit, { from: door.id, to: twin.id, out, speed: len(vel) });
    left = twin.id;
    at = hitAt;
  }
  return at;
}

/** `from` and `to`: the part of this step the comet has just flown. A door splits a step in two. */
function rings(state, from = 0, to = 1) {
  if (state.phase !== "play") return;
  const nextRing = state.rings.find((r) => !r.taken);
  if (!nextRing) return;
  if (!crossRing(state.prevPos, state.comet.pos, nextRing, nextRing.moved, from, to)) return;
  nextRing.taken = true;
  state.spent = state.slung;
  const speed = len(state.comet.vel);
  state.stats.rings += 1;
  if (speed > 30) state.stats.fast += 1;
  const left = state.rings.filter((r) => !r.taken).length;
  scoreEvent(state, "ring", 400, nextRing.pos, { speed, fast: speed > 30, id: nextRing.id, left, normal: nextRing.normal.slice() });
  const upcoming = state.rings.find((r) => !r.taken);
  for (const ring of state.rings) ring.next = upcoming ? ring.id === upcoming.id : false;
  if (!upcoming) {
    state.score += 1500;
    state.events.push({ type: "clear", pos: state.comet.pos.slice(), route: state.route.id });
    state.phase = "banner";
    state.phaseT = 0;
    state.holding = null;
    state.tightening = false;
  }
}

function drift(state, dt) {
  if (state.phase !== "play") return;
  let nearest = Infinity;
  for (const b of state.bodies) {
    if (!b.alive) continue;
    nearest = Math.min(nearest, len(sub(state.comet.pos, b.pos)));
  }
  const limit = state.route.drift || 90;
  if (nearest > limit) state.driftT += dt;
  else state.driftT = 0;
  if (state.driftT > DRIFT_TIME) kill(state, "cold", state.comet.pos);
}

/** A route that teaches something carries `hints: { free, held }`. */
function hintFor(state) {
  const held = state.holding ? bodyById(state, state.holding) : null;
  const limit = held ? SCORCH[held.kind] : 0;
  if (limit && state.holdTime > limit - 3.2) {
    return held.kind === "hole" ? "Leave, or it keeps you." : "Leave, or it burns.";
  }
  const hints = state.route.hints;
  if (!hints) return "";
  // `through` takes over once the comet has been through a door.
  if (state.stats.doors && hints.through !== undefined) return hints.through;
  return (state.holding ? hints.held : hints.free) || "";
}

function rememberTrail(state) {
  state.trailTick += 1;
  if (state.trailTick % 2 !== 0) return;
  state.trail.push(state.comet.pos.slice());
  if (state.trail.length > TRAIL) state.trail.shift();
}

/**
 * One fixed step. Call only while phase === "play"; other phases are the shell's.
 * Input: `{ holding, targetId }`. The held body stays locked until release.
 */
export function step(state, input, dt = STEP) {
  state.events = [];
  if (state.phase !== "play") return state.events;
  state.time += dt;
  state.releaseT = Math.max(0, (state.releaseT || 0) - dt);
  state.comboT = Math.max(0, state.comboT - dt);
  if (state.comboT <= 0) {
    state.combo = 0;
    state.comboName = "";
  }
  pulseBodies(state);
  placeBodies(state);
  syncRings(state);

  const want = Boolean(input.holding);
  if (state.holding && !want) {
    state.events.push({ type: "release", pos: state.comet.pos.slice() });
    state.holding = null;
    state.tightening = false;
    state.holdTime = 0;
    state.releaseT = RELEASE_COOLDOWN;
  } else if (!state.holding && want && input.targetId) {
    beginHold(state, input.targetId);
  }

  state.tightening = Boolean(state.holding && input.tighten);
  state.prevPos = state.comet.pos.slice();
  if (state.phase !== "play") return state.events;
  if (state.holding) integrateHold(state, dt, state.tightening);
  else integrateFree(state, dt, want && !input.targetId);

  if (state.phase !== "play") return state.events;
  const through = doors(state);
  if (state.phase === "play") collide(state);
  if (state.phase === "play") grazes(state);
  if (state.phase === "play") rings(state, through);
  if (state.phase === "play") drift(state, dt);
  if (state.phase === "play") {
    state.hint = hintFor(state);
    rememberTrail(state);
  }
  return state.events;
}

/**
 * Where the comet would go if released this instant. The spear the player
 * sees is this path, so a crossing on screen is a crossing in the sim.
 *
 * A door cuts the path into legs: `legs[0]` runs from the comet to the first
 * mouth, and each later leg starts at the far mouth. `draw` is the first leg.
 * `breaks` lists the indices in `fine` where a leg starts, so nothing reads
 * the jump between two mouths as a line that was flown.
 */
export function flightPath(state, seconds = SPEAR) {
  // The ribbon and the last step's events are the shell's. The ghost flies without them.
  const ghost = structuredClone({ ...state, trail: [], events: [] });
  ghost.phase = "play";
  ghost.holding = null;
  ghost.tightening = false;
  ghost.holdTime = 0;
  ghost.releaseT = 0;
  const fine = [ghost.comet.pos.slice()];
  const legs = [[ghost.comet.pos.slice()]];
  const breaks = [];
  const taken = [];
  const through = [];
  const n = Math.max(1, Math.round(seconds / STEP));
  for (let i = 0; i < n; i++) {
    const events = step(ghost, { holding: false, targetId: null }, STEP);
    for (const e of events) {
      if (e.type !== "door") continue;
      through.push(e.from);
      fine.push(e.pos.slice());
      breaks.push(fine.length);
      fine.push(e.out.slice());
      legs[legs.length - 1].push(e.pos.slice());
      legs.push([e.out.slice()]);
    }
    for (const ring of ghost.rings) {
      if (ring.taken && !taken.includes(ring.id)) taken.push(ring.id);
    }
    fine.push(ghost.comet.pos.slice());
    if (i % 6 === 5) legs[legs.length - 1].push(ghost.comet.pos.slice());
    if (ghost.phase !== "play") break;
  }
  const last = fine[fine.length - 1];
  const leg = legs[legs.length - 1];
  if (len(sub(last, leg[leg.length - 1])) > 0.2) leg.push(last);
  return { fine, draw: legs[0], legs, breaks, taken, doors: through, death: ghost.death };
}

export function pathCrosses(path, ring) {
  const pts = path.fine || path;
  const breaks = path.breaks || [];
  for (let i = 1; i < pts.length; i++) {
    if (breaks.includes(i)) continue;
    if (crossRing(pts[i - 1], pts[i], ring)) return true;
  }
  return false;
}

/** The exit spear: the free path from a release right now. */
export function slingGuide(state) {
  if (!state.holding || state.phase !== "play") return null;
  const b = bodyById(state, state.holding);
  if (!b) return null;
  const path = flightPath(state, SPEAR);
  return {
    from: path.draw[0],
    to: path.draw[Math.min(4, path.draw.length - 1)],
    arc: path.draw,
    // The legs that come out of a far door, for the shell to draw as it likes.
    beyond: path.legs.slice(1),
    doors: path.doors,
    body: b.id,
    taken: path.taken,
    death: path.death,
  };
}

export function nearestBody(state, id) {
  return bodyById(state, id);
}

/** How many units of distance a body straight ahead is worth over one abeam. */
const AHEAD = 10;
/** How far back the body that slung the last ring is pushed. */
const SPENT = 30;

/**
 * The body a hold grabs when the player points at nothing: a near one, the
 * one the comet is flying toward over one behind it, and not the one that
 * already slung it through a ring. The reticle shows this pick, so `current`
 * gets a little stickiness to keep it steady.
 */
export function autoTarget(state, current = null) {
  const speed = len(state.comet.vel);
  const dir = speed > 0.5 ? mul(state.comet.vel, 1 / speed) : null;
  let best = null;
  let bestScore = -Infinity;
  for (const b of state.bodies) {
    if (!holdable(b)) continue;
    const to = sub(b.pos, state.comet.pos);
    const d = len(to);
    if (d > HOLD_REACH) continue;
    let score = -d;
    if (dir && d > 0.001) score += dot(to, dir) / d * AHEAD;
    if (b.id === current) score += 2;
    if (b.id === state.spent) score -= SPENT;
    else if (state.releaseT > 0 && b.id === state.slung) score -= 18;
    if (score > bestScore) {
      bestScore = score;
      best = b.id;
    }
  }
  return best;
}

/** Seconds left before a held star burns the comet, or Infinity for a cold body. */
export function scorchLeft(state) {
  const b = state.holding ? bodyById(state, state.holding) : null;
  const limit = b ? SCORCH[b.kind] : 0;
  return limit ? Math.max(0, limit - state.holdTime) : Infinity;
}

/** Progress (0..1) toward the scorch limit on the currently held body, or 0 for a cold body. */
export function holdFraction(state) {
  const b = state.holding ? bodyById(state, state.holding) : null;
  const limit = b ? SCORCH[b.kind] : 0;
  return limit ? clamp(state.holdTime / limit, 0, 1) : 0;
}

/**
 * After the last ring the route is over and the rules have stopped. The shell
 * may still let the parcel glide on, so the last ring is not a freeze frame.
 * Nothing here scores or kills.
 *
 * A route may end at a cold sun: a body with `wake: { color }`. There the
 * parcel turns onto it, falls in, and lights it. The body becomes a star.
 */
export function land(state, dt = STEP) {
  const events = [];
  if (state.phase !== "banner" || state.landed) return events;
  const c = state.comet;
  const hearth = state.bodies.find((b) => b.wake && b.alive);
  if (hearth) {
    const speed = clamp(len(c.vel), 14, 30);
    const want = mul(norm(sub(hearth.pos, c.pos)), speed);
    c.vel = add(c.vel, mul(sub(want, c.vel), 1 - Math.exp(-dt * 4)));
    c.pos = add(c.pos, mul(c.vel, dt));
    if (len(sub(hearth.pos, c.pos)) <= hearth.radius + COMET) {
      hearth.kind = "star";
      hearth.look = null;
      hearth.model = null;
      hearth.color = hearth.wake.color.slice();
      hearth.woke = true;
      state.landed = true;
      c.vel = [0, 0, 0];
      events.push({ type: "wake", id: hearth.id, pos: hearth.pos.slice() });
    }
  } else {
    const before = c.pos;
    const vel = c.vel;
    integrateFree(state, dt, false);
    const blocked = state.bodies.some((b) => b.alive && b.kind !== "shard" && len(sub(c.pos, b.pos)) < b.radius + 1.5);
    if (blocked) {
      c.pos = before;
      c.vel = vel;
      state.landed = true;
    }
  }
  if (!state.landed) rememberTrail(state);
  return events;
}

export { crashRadius, holdRadius, searRadius };
