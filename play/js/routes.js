import { cross, norm } from "./vec.js";

/**
 * Sixteen hand-placed routes. Positions are world units, y up.
 * A body with `orbit` ignores its authored position and rides a circle.
 * Rings are taken in array order. `parent` pins a ring to a body.
 * Ring centers are solved so a settled sling's spear stays inside the hoop
 * for at least a third of a second. See test/sim.test.js.
 *
 * `doors` are paired mouths (Act Four). `sky` and `props` are the picture
 * only. `line` is the route's one sentence of the story; `blurb` is how to
 * fly it. The save keeps cleared routes as bits, so a route never moves.
 */

function orbitFrame(axis) {
  const a = norm(axis);
  const helper = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const t1 = norm(cross(helper, a));
  const t2 = cross(a, t1);
  return { axis: a, t1, t2 };
}

function body(partial) {
  const b = {
    kind: "planet",
    mu: 40,
    graze: 2.2,
    vel: [0, 0, 0],
    ...partial,
    pos: partial.pos.slice(),
  };
  if (partial.orbit) {
    const frame = orbitFrame(partial.orbit.axis);
    b.orbit = {
      center: partial.orbit.center.slice(),
      radius: partial.orbit.radius,
      omega: partial.orbit.omega,
      phase: partial.orbit.phase || 0,
      ...frame,
    };
  }
  return b;
}

function ring(partial) {
  return {
    ...partial,
    pos: partial.pos.slice(),
    normal: norm(partial.normal),
    local: partial.local ? partial.local.slice() : null,
  };
}

/** A door is one mouth of a pair. `axis` is the way out of it. */
function door(partial) {
  return { ...partial, pos: partial.pos.slice(), axis: norm(partial.axis) };
}

const star = [1, 0.42, 0.16];
const coal = [0.55, 0.32, 0.22];
const bone = [0.78, 0.72, 0.62];
const ice = [0.75, 0.88, 0.95];
const tide = [0.35, 0.5, 0.48];

const RAW = [
  {
    id: "cinder",
    name: "Cinder",
    index: 0,
    blurb: "One sun. Bend, then leave through the ring.",
    line: "The old sun hands you a parcel. It is warm.",
    hints: { free: "Hold a star to bend around it.", held: "Release when the spear crosses the ring." },
    drift: 130,
    spawn: { pos: [7, 1.2, 54], vel: [-1.6, 0, -15] },
    bodies: [
      body({ id: "sun", kind: "star", pos: [0, 0, 12], radius: 4.3, mu: 3400, graze: 4, color: star }),
      body({ id: "coal", kind: "planet", pos: [-22, 2, -10], radius: 2.2, mu: 180, graze: 2, color: coal }),
    ],
    rings: [
      ring({ id: "gate", pos: [21.4, 10.4, 8.2], normal: [0.2, 0.14, -0.97], radius: 6.4 }),
    ],
  },
  {
    id: "twins",
    name: "Twins",
    index: 1,
    blurb: "Two suns. The second ring is the delivery.",
    line: "Two lamps see you off.",
    drift: 160,
    spawn: { pos: [4, 2, 64], vel: [-0.6, 0, -15] },
    bodies: [
      body({ id: "left", kind: "star", pos: [-6, 0, 18], radius: 3.7, mu: 2600, graze: 3.4, color: [1, 0.55, 0.2] }),
      body({ id: "right", kind: "star", pos: [35, 6.8, -22.2], radius: 3.7, mu: 2600, graze: 3.4, color: [1, 0.32, 0.18] }),
    ],
    rings: [
      ring({ id: "a", pos: [13.7, 4.8, 7], normal: [0.09, 0.02, -1], radius: 7.8 }),
      ring({ id: "b", pos: [18.9, 8.3, -37.1], normal: [0.25, 0.04, -0.97], radius: 6.8 }),
    ],
  },
  {
    id: "beads",
    name: "Beads",
    index: 2,
    blurb: "A chain of moons. Skim them. Don't land.",
    line: "A string of small lights. Then fewer.",
    drift: 180,
    spawn: { pos: [2, 3, 70], vel: [0, 0, -14] },
    bodies: [
      body({ id: "m1", kind: "moon", pos: [0, 0, 24], radius: 2, mu: 980, graze: 2.4, color: bone }),
      body({ id: "m2", kind: "moon", pos: [8, 2, -22], radius: 2, mu: 980, graze: 2.4, color: [0.7, 0.62, 0.5] }),
      body({ id: "m3", kind: "planet", pos: [-4, 1, -70], radius: 2.5, mu: 1200, graze: 2.6, color: tide }),
    ],
    rings: [
      ring({ id: "r1", pos: [-0.9, -1.4, 9.9], normal: [-0.42, -0.64, -0.64], radius: 10.2 }),
      ring({ id: "r2", pos: [8.6, -0.3, -35.9], normal: [0.61, 0.29, -0.74], radius: 10.1 }),
      ring({ id: "r3", pos: [2.5, 1.1, -84.7], normal: [-0.42, 0.21, -0.88], radius: 9.2 }),
    ],
  },
  {
    id: "clock",
    name: "Clock",
    index: 3,
    blurb: "The pulsar blinks. Bend while it burns.",
    line: "Something out here still keeps time.",
    drift: 160,
    spawn: { pos: [6, 2, 62], vel: [-0.4, 0, -14] },
    bodies: [
      body({
        id: "pulse",
        kind: "pulsar",
        pos: [0, 0, 16],
        radius: 3.3,
        mu: 3000,
        graze: 3.6,
        period: 3.4,
        duty: 0.68,
        color: [0.65, 0.85, 1],
      }),
      body({ id: "weight", kind: "planet", pos: [10, -1, -32], radius: 2.5, mu: 1100, graze: 2.3, color: [0.4, 0.45, 0.55] }),
    ],
    rings: [
      ring({ id: "tick", pos: [5.5, 2.5, -2.8], normal: [-0.56, -0.24, -0.8], radius: 7.2 }),
      ring({ id: "tock", pos: [9.4, -4, -50.4], normal: [0.64, 0.01, -0.77], radius: 9 }),
    ],
  },
  {
    id: "glass",
    name: "Glass",
    index: 4,
    blurb: "The shards break. The planet does not.",
    line: "Someone broke up here, long ago. Mind the pieces.",
    drift: 150,
    spawn: { pos: [0, 4, 64], vel: [0.4, 0, -16] },
    bodies: [
      body({ id: "keep", kind: "planet", pos: [0, 0, 14], radius: 3.5, mu: 2400, graze: 3, color: [0.85, 0.55, 0.28] }),
      body({ id: "s1", kind: "shard", pos: [9, 1, 46], radius: 1.15, mu: 20, graze: 1.2, color: ice }),
      body({ id: "s2", kind: "shard", pos: [-8, 2, 40], radius: 1.05, mu: 20, graze: 1.2, color: [0.75, 0.88, 0.9] }),
      body({ id: "s3", kind: "shard", pos: [7, -1, 32], radius: 1.2, mu: 20, graze: 1.2, color: [0.9, 0.85, 0.75] }),
      body({ id: "s4", kind: "shard", pos: [-6, 1, 26], radius: 1.1, mu: 20, graze: 1.2, color: [0.7, 0.85, 0.8] }),
      body({ id: "s5", kind: "shard", pos: [11, 2, 18], radius: 1.2, mu: 20, graze: 1.2, color: [0.85, 0.8, 0.95] }),
      body({ id: "s6", kind: "shard", pos: [-11, 0, 12], radius: 1.15, mu: 20, graze: 1.2, color: [0.78, 0.9, 0.82] }),
    ],
    rings: [
      ring({ id: "out", pos: [6.3, 18.6, 4.9], normal: [0.06, 0.09, -0.99], radius: 7.2 }),
    ],
  },
  {
    id: "maw",
    name: "Maw",
    index: 5,
    blurb: "The hole sits beside the exit. Don't donate the parcel.",
    line: "The dark has a mouth. It is patient.",
    drift: 170,
    spawn: { pos: [14, 4, 58], vel: [-2, -0.4, -14] },
    bodies: [
      body({ id: "hole", kind: "hole", pos: [34, 3, -48], radius: 4.2, mu: 3600, graze: 5.4, color: [1, 0.35, 0.12] }),
      body({ id: "flare", kind: "star", pos: [6, 1, -16], radius: 3.2, mu: 2600, graze: 2.8, color: [1, 0.5, 0.2] }),
    ],
    rings: [
      ring({ id: "photon", pos: [19, -8.6, -26.7], normal: [0.87, -0.41, 0.29], radius: 6.2 }),
    ],
  },
  {
    id: "procession",
    name: "Procession",
    index: 6,
    blurb: "They cross the lane. Thread the gap.",
    line: "Worlds in a row, going nowhere.",
    drift: 170,
    spawn: { pos: [0, 6, 66], vel: [0, -0.3, -13] },
    bodies: [
      body({ id: "heart", kind: "star", pos: [0, 0, 14], radius: 3.5, mu: 2800, graze: 3.2, color: [1, 0.62, 0.3] }),
      body({
        id: "a",
        kind: "planet",
        pos: [18, 0, 14],
        radius: 1.8,
        mu: 220,
        graze: 2,
        color: coal,
        orbit: { center: [0, 0, 14], axis: [0, 1, 0], radius: 32, omega: 0.22, phase: 2.4 },
      }),
      body({
        id: "b",
        kind: "moon",
        pos: [-22, 1, -10],
        radius: 1.5,
        mu: 160,
        graze: 1.8,
        color: bone,
        orbit: { center: [0, 1, -20], axis: [0.15, 1, 0], radius: 36, omega: -0.16, phase: 0.4 },
      }),
    ],
    rings: [
      ring({ id: "lane", pos: [0.4, 18.1, 4.1], normal: [0, -0.07, -1], radius: 6.2 }),
    ],
  },
  {
    id: "last",
    name: "Last light",
    index: 7,
    blurb: "Everything left, in one pass.",
    line: "The last lamp on the charts. Past it, guesswork.",
    drift: 190,
    spawn: { pos: [8, 4, 68], vel: [-1, -0.2, -15] },
    bodies: [
      body({ id: "last-sun", kind: "star", pos: [2, 0, 20], radius: 3.3, mu: 2800, graze: 3.2, color: star }),
      body({
        id: "last-pulse",
        kind: "pulsar",
        pos: [-4, 2, -24],
        radius: 2.8,
        mu: 2600,
        graze: 3,
        period: 3.1,
        duty: 0.66,
        color: [0.6, 0.82, 1],
      }),
      body({ id: "last-hole", kind: "hole", pos: [3, 0, -70], radius: 3.5, mu: 4200, graze: 4.2, color: [1, 0.3, 0.1] }),
    ],
    rings: [
      ring({ id: "l1", pos: [-4.1, -6, 2.6], normal: [-0.65, -0.74, -0.2], radius: 5.8 }),
      ring({ id: "l2", pos: [-6.3, 4.2, -44.1], normal: [0.38, 0.56, -0.74], radius: 7.9 }),
    ],
  },
  {
    id: "carousel",
    name: "Carousel",
    index: 8,
    blurb: "The rings ride the moon. Lead them.",
    line: "The road bends back the way you came.",
    drift: 170,
    spawn: { pos: [6, 0, 62], vel: [-0.5, 0, -14] },
    bodies: [
      body({ id: "hub", kind: "star", pos: [0, 0, 16], radius: 3.6, mu: 2800, graze: 3.2, color: [1, 0.6, 0.26] }),
      body({
        id: "horse",
        kind: "moon",
        pos: [27, 0, 16],
        radius: 2.4,
        mu: 600,
        graze: 2,
        color: [0.62, 0.74, 0.7],
        orbit: { center: [0, 0, 16], axis: [0, 1, 0], radius: 29, omega: 0.3, phase: 2.56 },
      }),
    ],
    rings: [
      ring({ id: "near", parent: "horse", pos: [0, 0, 0], local: [4.3, 0, 8.6], normal: [-0.84, 0, -0.55], radius: 5.6 }),
      ring({ id: "far", parent: "horse", pos: [0, 0, 0], local: [-15.1, 0, 2.5], normal: [-0.89, 0, -0.46], radius: 8.6 }),
    ],
  },
  {
    id: "lighthouse",
    name: "Lighthouse",
    index: 9,
    blurb: "Two lamps, out of step. Leave on the bright beat.",
    line: "A light nobody tends. It still turns.",
    drift: 180,
    // The old light. Nobody has climbed it in a long time.
    props: [
      { model: "lighthouse", pos: [-46, -16, -52], scale: 15, quat: [0, 0, 0.149, 0.989], tint: [0.62, 0.6, 0.58] },
    ],
    spawn: { pos: [5, 3, 66], vel: [-0.4, -0.1, -14] },
    bodies: [
      body({ id: "lamp", kind: "pulsar", pos: [0, 0, 18], radius: 3.2, mu: 3000, graze: 3.4, period: 3.2, duty: 0.62, color: [0.65, 0.85, 1] }),
      body({ id: "lens", kind: "pulsar", pos: [15, 4, -28], radius: 3, mu: 2800, graze: 3.2, period: 2.6, duty: 0.6, color: [0.8, 0.9, 1] }),
      body({ id: "rock", kind: "planet", pos: [-14, -3, -68], radius: 2.6, mu: 1300, graze: 2.4, color: [0.42, 0.5, 0.6] }),
    ],
    rings: [
      ring({ id: "first", pos: [5, 3.7, -1.8], normal: [-0.38, -0.29, -0.88], radius: 7 }),
      ring({ id: "second", pos: [9.7, -0.7, -46.6], normal: [0.46, 0.06, -0.89], radius: 6.6 }),
      ring({ id: "shore", pos: [-23.9, -3.7, -83.7], normal: [-0.98, -0.07, -0.2], radius: 7.4 }),
    ],
  },
  {
    id: "strait",
    name: "Strait",
    index: 10,
    blurb: "Two holes. Swing one, then the other. Do not linger.",
    line: "Narrow water. The parcel is hotter now.",
    drift: 180,
    spawn: { pos: [10, 3, 66], vel: [-0.8, -0.2, -15] },
    bodies: [
      body({ id: "pilot", kind: "star", pos: [4, 0, 24], radius: 3.3, mu: 2700, graze: 3.2, color: [1, 0.5, 0.2] }),
      body({ id: "scylla", kind: "hole", pos: [9, 0, -14], radius: 3.4, mu: 1700, graze: 4.4, color: [1, 0.34, 0.12] }),
      body({ id: "charyb", kind: "hole", pos: [-5, 2, -50], radius: 3.4, mu: 1700, graze: 4.4, color: [1, 0.28, 0.1] }),
    ],
    rings: [
      ring({ id: "mouth", pos: [11, 4.8, 6.1], normal: [-0.44, -0.28, -0.86], radius: 7 }),
      ring({ id: "lane", pos: [1, -3.7, -27.2], normal: [0.37, -0.22, -0.9], radius: 6 }),
      ring({ id: "open", pos: [-6.3, 4.7, -64.6], normal: [-0.6, 0.72, -0.35], radius: 6.4 }),
    ],
  },
  {
    id: "home",
    name: "Home",
    index: 11,
    blurb: "Every trick once more, and then the light you left from.",
    line: "The light you left from. The address is further on.",
    drift: 200,
    // The toll station at the edge of the home light. The booth is still lit.
    props: [
      { model: "toll", pos: [46, -10, -30], scale: 9, tint: [0.92, 0.82, 0.68], glow: 0.5 },
    ],
    spawn: { pos: [6, 4, 70], vel: [-0.6, -0.2, -15] },
    bodies: [
      body({ id: "ember", kind: "star", pos: [0, 0, 24], radius: 3.3, mu: 2700, graze: 3.2, color: star }),
      body({ id: "beacon", kind: "pulsar", pos: [12, 3, -18], radius: 3, mu: 2200, graze: 3, period: 3, duty: 0.64, color: [0.62, 0.84, 1] }),
      body({ id: "toll", kind: "hole", pos: [10.4, -10.1, -66.1], radius: 3.3, mu: 1700, graze: 4.2, color: [1, 0.3, 0.1] }),
      body({ id: "hearth", kind: "star", pos: [40, 8, -98], radius: 4.2, mu: 2600, graze: 4, color: [1, 0.74, 0.42] }),
      body({ id: "g1", kind: "shard", pos: [9, 6, 2], radius: 1.1, mu: 20, graze: 1.2, color: ice }),
      body({ id: "g2", kind: "shard", pos: [-2, 4, -38], radius: 1.15, mu: 20, graze: 1.2, color: [0.9, 0.85, 0.75] }),
      body({ id: "g3", kind: "shard", pos: [2, 0, -80], radius: 1.1, mu: 20, graze: 1.2, color: [0.78, 0.9, 0.82] }),
    ],
    rings: [
      ring({ id: "out", pos: [6.5, 5.4, 5.9], normal: [-0.39, -0.33, -0.86], radius: 6.8 }),
      ring({ id: "beat", pos: [4.4, -2.8, -33.6], normal: [0.5, -0.02, -0.87], radius: 5.8 }),
      ring({ id: "edge", pos: [12.4, -13.9, -80.9], normal: [-0.6, -0.54, -0.59], radius: 6 }),
      ring({ id: "door", pos: [40.4, 6.1, -120.5], normal: [0.67, 0.55, -0.49], radius: 6 }),
    ],
  },
  {
    id: "threshold",
    name: "Threshold",
    index: 12,
    blurb: "A door has two mouths. In one, out the other.",
    line: "No lamps past here. Only doors.",
    hints: { free: "Hold the sun.", held: "Send the spear through the door.", through: "" },
    drift: 220,
    sky: { seed: 21, a: [0.16, 0.4, 0.42], b: [0.5, 0.36, 0.24], band: [0.5, 0.7, -0.5] },
    // The last toll, unmanned, and the rubble nobody cleared from the far side.
    props: [
      { model: "toll", pos: [36, -8, 26], scale: 8, tint: [0.7, 0.66, 0.6], glow: 0.15 },
      { model: "rock", pos: [-62, 18, -74], scale: 6, quat: [0.2, 0.3, 0.1, 0.93], tint: [0.5, 0.5, 0.52] },
      { model: "rock", pos: [-28, -10, -60], scale: 3.4, quat: [0.5, 0.1, 0.3, 0.8], tint: [0.5, 0.5, 0.52] },
    ],
    spawn: { pos: [8, 1.2, 60], vel: [-0.6, 0, -15] },
    bodies: [
      body({ id: "porch", kind: "star", pos: [0, 0, 16], radius: 3.5, mu: 2800, graze: 3.2, color: [1, 0.56, 0.24] }),
      body({ id: "stoop", kind: "planet", pos: [-64, 2, -40], radius: 2.6, mu: 900, graze: 2.4, color: [0.36, 0.44, 0.5] }),
    ],
    doors: [
      door({ id: "near", pair: "far", pos: [14.8, 2.9, 10.2], axis: [0.12, 0.02, 0.99], radius: 7 }),
      door({ id: "far", pair: "near", pos: [-40, 8, -44], axis: [-0.5, 0.12, -0.86], radius: 7 }),
    ],
    rings: [
      ring({ id: "through", pos: [-42.1, 8.5, -47.6], normal: [-0.52, 0.12, -0.85], radius: 7 }),
    ],
  },
  {
    id: "echo",
    name: "Echo",
    index: 13,
    blurb: "Out by one door, back by the other. End where you began.",
    line: "You call into the dark. It answers.",
    drift: 220,
    sky: { seed: 22, a: [0.22, 0.32, 0.5], b: [0.14, 0.44, 0.42], band: [-0.3, 0.8, 0.5] },
    // A light somebody built out here once, and a splinter of whatever it warned about.
    props: [
      { model: "lighthouse", pos: [78, -12, -24], scale: 13, quat: [0.1, 0, -0.2, 0.975], tint: [0.5, 0.5, 0.52] },
      { model: "shard", pos: [-52, 16, 10], scale: 4.2, quat: [0.3, 0.2, 0.1, 0.93], tint: [0.7, 0.86, 0.9], glow: 0.4 },
    ],
    spawn: { pos: [9, 1.5, 62], vel: [-0.4, 0, -15] },
    bodies: [
      body({ id: "call", kind: "star", pos: [0, 0, 18], radius: 3.4, mu: 2700, graze: 3.2, color: [1, 0.5, 0.2] }),
      body({ id: "answer", kind: "star", pos: [48.4, 8, -89.2], radius: 3.2, mu: 2500, graze: 3, color: [1, 0.66, 0.34] }),
    ],
    doors: [
      door({ id: "out-a", pair: "out-b", pos: [14, 2.7, 11.2], axis: [0.18, 0.03, 0.98], radius: 7 }),
      door({ id: "out-b", pair: "out-a", pos: [48, 6, -58], axis: [0.3, 0, -0.95], radius: 7 }),
      door({ id: "back-a", pair: "back-b", pos: [61.3, 8.7, -96.4], axis: [0.24, -0.03, 0.97], radius: 7, tone: 1 }),
      door({ id: "back-b", pair: "back-a", pos: [-41, 1.6, 31.5], axis: [0.6, -0.1, -0.79], radius: 7, tone: 1 }),
    ],
    rings: [
      ring({ id: "out", pos: [49.3, 6, -62.1], normal: [0.28, 0, -0.96], radius: 7 }),
      ring({ id: "back", pos: [-38.3, 1.2, 28.2], normal: [0.61, -0.1, -0.79], radius: 7 }),
      ring({ id: "again", pos: [8.4, -2.4, 0.5], normal: [1, 0.01, -0.06], radius: 6.6 }),
    ],
  },
  {
    id: "undertow",
    name: "Undertow",
    index: 14,
    blurb: "The far door opens over a hole. Swing it. Do not linger.",
    line: "The parcel leans toward the cold. Let it.",
    drift: 220,
    sky: { seed: 23, a: [0.5, 0.18, 0.1], b: [0.14, 0.3, 0.4], band: [0.7, 0.4, 0.6] },
    // Another courier came this way. The hole has been turning it over ever since.
    props: [
      {
        model: "courier",
        pos: [-58, -9, -94],
        scale: 2.6,
        quat: [0.42, 0.2, 0.6, 0.65],
        tint: [0.58, 0.54, 0.5],
        glow: 0.25,
        orbit: { center: [-44, -3, -101], axis: [0.15, 0.98, 0.1], radius: 17, omega: 0.24, phase: 2.3 },
        tumble: 0.45,
      },
      { model: "rock", pos: [-20, 12, -112], scale: 4.4, quat: [0.1, 0.5, 0.2, 0.84], tint: [0.46, 0.42, 0.42] },
      { model: "rock", pos: [26, -12, -6], scale: 3, quat: [0.6, 0.1, 0.1, 0.78], tint: [0.5, 0.5, 0.54] },
    ],
    spawn: { pos: [5, 2, 64], vel: [-0.5, 0, -15] },
    bodies: [
      body({ id: "bell", kind: "pulsar", pos: [0, 0, 18], radius: 3.2, mu: 3000, graze: 3.4, period: 3.2, duty: 0.62, color: [0.65, 0.85, 1] }),
      body({ id: "sill", kind: "star", pos: [14, 3, -26], radius: 3.2, mu: 2600, graze: 3, color: [1, 0.48, 0.2] }),
      body({ id: "drain", kind: "hole", pos: [-44, -3, -101], radius: 3.4, mu: 1700, graze: 4.4, color: [1, 0.32, 0.12] }),
    ],
    doors: [
      door({ id: "lip", pair: "throat", pos: [2.1, -1.6, -33.2], axis: [-0.3, 0.03, 0.95], radius: 7 }),
      door({ id: "throat", pair: "lip", pos: [-30, 0, -78], axis: [-0.2, -0.1, -0.97], radius: 7 }),
    ],
    rings: [
      ring({ id: "toll", pos: [4.7, 2.9, -1.8], normal: [-0.44, -0.26, -0.86], radius: 7 }),
      ring({ id: "under", pos: [-32.1, -1, -86.3], normal: [-0.23, -0.11, -0.97], radius: 7 }),
      ring({ id: "up", pos: [-48.7, -5.1, -115.6], normal: [-0.94, 0.1, -0.33], radius: 6.6 }),
    ],
  },
  {
    id: "kindling",
    name: "Kindling",
    index: 15,
    blurb: "Every trick once, and then the sun that never lit.",
    line: "There it is. The sun that never lit.",
    drift: 240,
    sky: { seed: 24, a: [0.11, 0.15, 0.22], b: [0.2, 0.15, 0.11], band: [0.1, 0.9, 0.4] },
    // The sky this route gets once the cold sun takes.
    dawn: { seed: 25, a: [1, 0.76, 0.46], b: [0.95, 0.52, 0.28], band: [0.1, 0.95, -0.3] },
    // Somebody built a machine around the cold sun and waited. It has never turned.
    machine: { model: "orrery", pos: [-162, 9, -171], scale: 44, axis: [-0.05, 0.93, 0.36], turn: 0.012 },
    props: [
      { model: "lighthouse", pos: [-96, -16, -92], scale: 12, quat: [-0.1, 0, 0.16, 0.98], tint: [0.46, 0.46, 0.5] },
      { model: "rock", pos: [44, 14, -92], scale: 5, quat: [0.3, 0.3, 0.1, 0.9], tint: [0.5, 0.48, 0.48] },
    ],
    spawn: { pos: [7, 2, 72], vel: [-0.5, -0.1, -15] },
    bodies: [
      body({ id: "wick", kind: "star", pos: [0, 0, 26], radius: 3.3, mu: 2700, graze: 3.2, color: star }),
      body({ id: "watch", kind: "pulsar", pos: [13, 3, -16], radius: 3, mu: 2400, graze: 3, period: 3, duty: 0.64, color: [0.62, 0.84, 1] }),
      body({ id: "jamb", kind: "star", pos: [11.6, 2.9, -65], radius: 3.2, mu: 2600, graze: 3, color: [1, 0.5, 0.2] }),
      body({ id: "well", kind: "hole", pos: [-71, 9, -131], radius: 3.4, mu: 1700, graze: 4.4, color: [1, 0.3, 0.1] }),
      body({ id: "k1", kind: "shard", pos: [5.5, 3, 2.5], radius: 1.1, mu: 20, graze: 1.2, color: ice }),
      body({ id: "k2", kind: "shard", pos: [-59.7, 9, -126], radius: 1.15, mu: 20, graze: 1.2, color: [0.9, 0.85, 0.75] }),
      body({ id: "k3", kind: "shard", pos: [-88, 9.4, -145.3], radius: 1.1, mu: 20, graze: 1.2, color: [0.78, 0.9, 0.82] }),
      // The one thing out here that moves: a moon going round the cold sun. The last ring rides it.
      body({
        id: "governor",
        kind: "moon",
        pos: [-109, 9, -155],
        radius: 3.2,
        mu: 600,
        graze: 2.6,
        color: [0.7, 0.62, 0.48],
        orbit: { center: [-162, 9, -171], axis: [0, 1, 0], radius: 55.6, omega: 0.03, phase: 1.143 },
      }),
      // The address. It has never burned. `wake` is the colour it takes when the coal lands.
      body({ id: "cold", kind: "planet", pos: [-162, 9, -171], radius: 4.6, mu: 2600, graze: 4, color: [0.2, 0.15, 0.12], wake: { color: [1, 0.8, 0.5] } }),
    ],
    doors: [
      door({ id: "sill", pair: "lintel", pos: [26.2, 4, -66.5], axis: [-0.13, -0.07, 0.99], radius: 7 }),
      door({ id: "lintel", pair: "sill", pos: [-52, 8, -110], axis: [-0.4, 0.05, -0.92], radius: 7 }),
    ],
    rings: [
      ring({ id: "strike", pos: [8, 2.5, 7.8], normal: [-0.49, -0.15, -0.86], radius: 6.8 }),
      ring({ id: "beat", pos: [5, 0.6, -31.9], normal: [0.52, 0.1, -0.85], radius: 6 }),
      ring({ id: "through", pos: [-55.5, 8.5, -117.9], normal: [-0.43, 0.05, -0.9], radius: 7 }),
      ring({ id: "rim", pos: [-82.8, 9.4, -141.7], normal: [-0.99, -0.05, 0.16], radius: 6.4 }),
      ring({ id: "hearth", parent: "governor", pos: [0, 0, 0], local: [-18.2, -0.9, 7.8], normal: [-0.94, -0.03, -0.34], radius: 8.2 }),
    ],
  },
];

export const ROUTES = RAW;

/**
 * The heist in four legs. `from` and `to` are route indices, both included.
 * `line` is what the act's card says when the heist reaches it.
 */
export const ACTS = [
  { name: "Outbound", from: 0, to: 3, line: "The parcel is warm. The road is long." },
  { name: "The deep", from: 4, to: 7, line: "The lamps thin out. Keep the parcel close." },
  { name: "Homeward", from: 8, to: 11, line: "The road bends back past your own door. Do not stop." },
  { name: "The unlit", from: 12, to: 15, line: "Home was not the address. Past here nothing has ever burned." },
];

/**
 * The story is told in the corner, a line at a time. `open` plays once before
 * the title. `end` plays when the parcel lands on the last route.
 */
export const STORY = {
  open: [
    "A sun is going out.",
    "Before it does, it sends one parcel.",
    "The address is past the last lamp.",
    "You carry it. One life.",
  ],
  end: [
    "It took.",
    "The parcel was a coal from the old sun.",
    "That sun is out by now. This one is not.",
  ],
};

/** The act a route belongs to, as an index into ACTS. */
export function actOf(index) {
  const at = ACTS.findIndex((act) => index >= act.from && index <= act.to);
  return at < 0 ? 0 : at;
}

export const COMBO_NAMES = ["", "Kiss", "Skim", "Whip", "Sling", "Perihelion", "Horizon"];

export function comboName(combo) {
  if (combo <= 0) return "";
  return COMBO_NAMES[Math.min(combo, COMBO_NAMES.length - 1)];
}

/** A stable orbit for the title, so the menu is already the game. */
export function titleScene(time) {
  const route = ROUTES[0];
  const ang = time * 0.32;
  const radius = 18;
  const pos = [Math.cos(ang) * radius, 2.4, Math.sin(ang) * radius + 12];
  const vel = [-Math.sin(ang) * radius * 0.32, 0, Math.cos(ang) * radius * 0.32];
  const trail = [];
  for (let i = 28; i >= 0; i--) {
    const a = ang - i * 0.045;
    trail.push([Math.cos(a) * radius, 2.4, Math.sin(a) * radius + 12]);
  }
  return {
    bodies: route.bodies.map((b) => ({ ...b, pos: b.pos.slice(), alive: true, pulseOn: true })),
    rings: route.rings.map((r) => ({ ...r, pos: r.pos.slice(), taken: false, next: true })),
    comet: pos,
    vel,
    trail,
  };
}
