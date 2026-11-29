/**
 * Everything you hear is synthesised here. Nothing is fetched.
 *
 * One engine runs on any BaseAudioContext, so the same graph that plays live
 * can be rendered offline and measured (`audition`, `impact`). Buses: sound
 * effects and music meet at a limiter before the master gain, and both send to
 * one reverb. The room is damped, and each act sets how much of it you hear.
 *
 * The score follows the story. Each act has its own chords and its own band
 * (`SOUND`), each route its own key, and three moments have a stinger: an act
 * opening, the last route beginning, and the cold sun taking.
 *
 * The flight is heard too. The body you hold has a drone of its own (`BODY`),
 * tuned to the route's key, and every bell is drawn from the chord that is
 * sounding, so nothing the player does can play a note the act has not earned.
 */

const D2 = 73.416;
const hz = (semi) => D2 * Math.pow(2, semi / 12);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Each route sits in its own key so the heist travels. The last one comes home to D. */
const KEYS = [0, 0, 3, -2, 5, -4, 2, 0, 7, 3, -5, 0, -2, 5, -5, 0];
const BAR = 6.4;
const TICK = BAR / 16;
/** How likely a note is on each sixteenth of the bar. */
const PLUCK = [1, 0.15, 0.5, 0.2, 0.7, 0.15, 0.5, 0.3, 0.9, 0.15, 0.5, 0.2, 0.7, 0.2, 0.5, 0.35];
const SPARSE = [0.7, 0, 0, 0.1, 0, 0, 0.45, 0, 0, 0.1, 0.5, 0, 0, 0.2, 0, 0];
const WALK = [1, 0.1, 0.8, 0.1, 0.9, 0.1, 0.8, 0.25, 1, 0.1, 0.8, 0.1, 0.9, 0.2, 0.8, 0.4];
const FAR = [0.5, 0, 0, 0, 0, 0, 0.25, 0, 0, 0, 0, 0.3, 0, 0, 0, 0];
/** How much of the room each act lets in. The unlit is the largest, the first the closest. */
const WET = [0.36, 0.52, 0.44, 0.68, 0.56];
/** A chained bell climbs this many rungs before it stays at the top. */
const RUNGS = 8;

/**
 * Four acts, four bands, all on the same few oscillators. Each has its own
 * chords (semitones above D2) and its own way of playing them. The fifth is
 * the morning after the last route. `level` sets the arc: the unlit is the
 * quietest the score gets and the morning the fullest. The first act is set so
 * its band is as loud as it was before the room was damped.
 */
export const MORNING = 4;
const SOUND = [
  {
    // Outbound. Warm saws and a plucked triangle. Dm7, B flat major 7, F add 9, C add 9.
    chords: [
      { bass: 0, tones: [12, 19, 22, 27] },
      { bass: -4, tones: [20, 24, 27, 31] },
      { bass: 3, tones: [15, 22, 29, 31] },
      { bass: -2, tones: [10, 17, 24, 26] },
    ],
    pad: { type: "sawtooth", cents: [-7, 6], gain: 0.03, cutoff: 520 },
    pluck: { type: "triangle", odds: PLUCK, floor: 0.22, dur: 0.5, gain: 1, up: 0.35, echo: 0.55 },
    bass: { beats: [0], dur: BAR * 0.95, gain: 0.11, attack: 0.4 },
    hat: 0.02,
    level: 1.26,
  },
  {
    // The deep. A hollow pad, glass far apart, a slow pulse underneath.
    // Dm add 9, E flat major 7 sharp 11, Gm9, A sus 4.
    chords: [
      { bass: 0, tones: [12, 19, 26, 27] },
      { bass: 1, tones: [13, 20, 24, 31] },
      { bass: -7, tones: [17, 20, 27, 31] },
      { bass: -5, tones: [19, 24, 26, 29] },
    ],
    pad: { type: "triangle", cents: [-11, 9], gain: 0.032, cutoff: 420 },
    pluck: { bell: true, odds: SPARSE, floor: 0.3, dur: 1.6, gain: 0.8, up: 0.6, echo: 0.7 },
    bass: { beats: [0, 10], dur: 0.9, gain: 0.13, attack: 0.02, fall: 0.6 },
    hat: 0,
    level: 1.13,
  },
  {
    // Homeward. The third is raised, the notes climb, and the bass walks.
    // D add 9, G major 7, Bm7, A sus 4.
    chords: [
      { bass: 0, tones: [12, 19, 26, 28] },
      { bass: -7, tones: [17, 21, 24, 28] },
      { bass: -3, tones: [21, 24, 28, 31] },
      { bass: -5, tones: [19, 24, 26, 31] },
    ],
    pad: { type: "sawtooth", cents: [-6, 7], gain: 0.03, cutoff: 640 },
    pluck: { type: "triangle", odds: WALK, floor: 0.45, dur: 0.42, gain: 1, up: 0.2, echo: 0.5, climb: true },
    bass: { beats: [0, 4, 8, 12], dur: 1.1, gain: 0.1, attack: 0.03 },
    hat: 0.024,
    level: 1.58,
  },
  {
    // The unlit. No thirds at all: sines that beat against each other, air,
    // and one high glass note now and then. D sus 2, C in fourths, B flat sus 2, G sus 4.
    // `open` keeps every bell the player rings off the third of the chord as well.
    chords: [
      { bass: 0, tones: [12, 19, 26, 31] },
      { bass: -2, tones: [10, 15, 20, 25] },
      { bass: -4, tones: [20, 22, 27, 32] },
      { bass: -7, tones: [17, 22, 24, 29] },
    ],
    pad: { type: "sine", cents: [-16, 13], gain: 0.027, cutoff: 900, glass: 0.008 },
    pluck: { bell: true, odds: FAR, floor: 0.4, dur: 2.4, gain: 0.7, up: 1, echo: 0.8 },
    bass: { beats: [0], dur: BAR * 1.05, gain: 0.08, attack: 1.2 },
    hat: 0,
    air: 0.016,
    open: true,
    level: 0.89,
  },
  {
    // Morning. D major at last: D six nine, G add 9, D over A, Bm7.
    chords: [
      { bass: 0, tones: [12, 19, 28, 33] },
      { bass: -7, tones: [17, 24, 31, 33] },
      { bass: -5, tones: [19, 24, 28, 31] },
      { bass: -3, tones: [21, 24, 28, 33] },
    ],
    pad: { type: "sawtooth", cents: [-8, 7], gain: 0.034, cutoff: 760 },
    pluck: { type: "triangle", odds: WALK, floor: 0.6, dur: 0.6, gain: 1, up: 0.5, echo: 0.6, climb: true },
    bass: { beats: [0], dur: BAR * 0.95, gain: 0.13, attack: 0.5 },
    hat: 0,
    level: 1.51,
  },
];

/**
 * What a held body sounds like. The drone is a few oscillators that always
 * run; these are the amounts of each. `saw` is brass, `fifth` a triangle a
 * fifth up, `sub` a sine on the root, `glass` clean partials that skip the
 * filter. `cutoff` opens by `open` over the length of the hold and `wide` is
 * how far the two saws drift apart, in cents, by the end of it.
 */
const BODY = {
  // A sun: warm brass that opens and widens the longer you stay.
  star: { saw: 1, fifth: 0.8, sub: 0.2, glass: 0, cutoff: 280, open: 1500, q: 4, wide: 14, level: 0.06 },
  // A pulsar breathes with its beam. `gate` is how far the drone closes between beats.
  pulsar: { saw: 0.55, fifth: 0.9, sub: 0.2, glass: 0.22, cutoff: 620, open: 500, q: 7, wide: 4, level: 0.064, gate: 0.78 },
  // A hole is an octave down and growls. `shade` is where it closes the music to.
  hole: { saw: 0.9, fifth: 0.35, sub: 0.6, glass: 0, cutoff: 170, open: 240, q: 8, wide: 6, level: 0.05, octave: -12, growl: 0.3, shade: 950 },
  // Worlds are glass over stone: sines, and a soft triangle under them.
  planet: { saw: 0, fifth: 0.45, sub: 0.7, glass: 1, cutoff: 1100, open: 400, q: 0.8, wide: 2, level: 0.05 },
  moon: { saw: 0, fifth: 0.3, sub: 0.45, glass: 1, cutoff: 1500, open: 400, q: 0.8, wide: 2, level: 0.046, bright: 0.5 },
  // No kind given: the plain hum.
  plain: { saw: 1, fifth: 0.8, sub: 0.2, glass: 0, cutoff: 280, open: 600, q: 4, wide: 6, level: 0.06 },
};

/**
 * The chord tones a bell may use. An act with no thirds in it (`open`) drops
 * any tone a third above the chord's own root, so a stack of fourths is heard
 * as fourths. One note per pitch class, lowest first.
 */
function safeTones(chord, open) {
  const seen = new Set();
  const out = [];
  for (const semi of [...chord.tones].sort((a, b) => a - b)) {
    const pc = ((semi % 12) + 12) % 12;
    const above = (((semi - chord.bass) % 12) + 12) % 12;
    if (seen.has(pc) || (open && (above === 3 || above === 4))) continue;
    seen.add(pc);
    out.push(semi);
  }
  return out;
}

/** The chain's ladder for a chord: its tones in order, climbing from two octaves up. */
function ladder(chord, open) {
  const pcs = new Set(safeTones(chord, open).map((semi) => ((semi % 12) + 12) % 12));
  const out = [];
  for (let semi = 24; out.length < RUNGS + 2; semi++) if (pcs.has(semi % 12)) out.push(semi);
  return out;
}

/** The ladders of one act, a chord at a time, in semitones above the key. For tests. */
export function chainLadders(band) {
  const look = SOUND[band];
  return look.chords.map((chord) => ({ bass: chord.bass, notes: ladder(chord, look.open) }));
}

/**
 * The room. Noise that dies away, darker the longer it rings: a one-pole
 * lowpass on each channel closes along the tail, and the first 20 ms are
 * silent so a sound is heard before the walls answer. `trim` is how much
 * quieter the damping made it, so the wet level means what it meant before.
 */
function impulse(ctx, seconds) {
  const rate = ctx.sampleRate;
  const lead = Math.floor(rate * 0.02);
  const tail = Math.floor(rate * seconds);
  const buffer = ctx.createBuffer(2, lead + tail, rate);
  let seed = 9173;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let bright = 0;
  let damped = 0;
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let low = 0;
    for (let i = 0; i < tail; i++) {
      const u = i / tail;
      const env = Math.pow(1 - u, 2.6) * (i < 300 ? i / 300 : 1);
      const x = rand() * 2 - 1;
      const cutoff = 600 + 11000 * Math.pow(1 - u, 3);
      low += (1 - Math.exp((-2 * Math.PI * cutoff) / rate)) * (x - low);
      data[lead + i] = low * env;
      bright += x * env * (x * env);
      damped += low * env * (low * env);
    }
  }
  return { buffer, trim: Math.sqrt(damped / bright) };
}

function whiteNoise(ctx) {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 4421;
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = seed / 2147483648 - 1;
  }
  return buffer;
}

function buildEngine(ctx, levels) {
  const master = ctx.createGain();
  master.gain.value = levels.volume;
  master.connect(ctx.destination);
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -14;
  limiter.knee.value = 8;
  limiter.ratio.value = 18;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.22;
  limiter.connect(master);
  const pre = ctx.createGain();
  pre.gain.value = 0.7;
  pre.connect(limiter);

  // Music runs tone, then two gains that only ever duck it: `duck` for a hit
  // that should be felt, `hush` for the held breath before the last sun.
  const sfx = ctx.createGain();
  sfx.connect(pre);
  const musicGain = ctx.createGain();
  musicGain.gain.value = levels.music;
  musicGain.connect(pre);
  const hush = ctx.createGain();
  hush.connect(musicGain);
  const duck = ctx.createGain();
  duck.connect(hush);
  const musicTone = ctx.createBiquadFilter();
  musicTone.type = "lowpass";
  musicTone.frequency.value = 16000;
  musicTone.connect(duck);

  const room = impulse(ctx, 3.4);
  const reverb = ctx.createConvolver();
  reverb.buffer = room.buffer;
  const wet = ctx.createGain();
  wet.gain.value = WET[0] * room.trim;
  reverb.connect(wet);
  wet.connect(pre);
  const sfxSend = ctx.createGain();
  sfxSend.gain.value = 0.24;
  sfx.connect(sfxSend);
  sfxSend.connect(reverb);
  const musicSend = ctx.createGain();
  musicSend.gain.value = 0.5;
  musicGain.connect(musicSend);
  musicSend.connect(reverb);

  const echo = ctx.createDelay(2);
  echo.delayTime.value = TICK * 3;
  const echoBack = ctx.createGain();
  echoBack.gain.value = 0.34;
  echo.connect(echoBack);
  echoBack.connect(echo);
  echo.connect(musicTone);

  const noise = whiteNoise(ctx);

  /** `dest`, or a place to one side of it. Older browsers have no panner and stay in the middle. */
  function panned(dest, pan) {
    if (!Number.isFinite(pan) || Math.abs(pan) < 0.02 || !ctx.createStereoPanner) return dest;
    const node = ctx.createStereoPanner();
    node.pan.value = pan;
    node.connect(dest);
    return node;
  }

  /** `hold` keeps the note at full level for that long after the attack, before it dies away. */
  function tone(dest, t, { type = "sine", f, to, dur, gain, attack = 0.006, hold = 0 }) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f, t);
    if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    const stand = Math.min(hold, dur - attack - 0.05);
    if (stand > 0) g.gain.setValueAtTime(gain, t + attack + stand);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  /**
   * A low sine, and a triangle an octave over it at a third of the level. A
   * phone speaker cannot move the sine at all; the triangle is what it plays.
   */
  function low(dest, t, opts) {
    tone(dest, t, opts);
    tone(dest, t, { ...opts, type: "triangle", f: opts.f * 2, to: opts.to ? opts.to * 2 : 0, gain: opts.gain * 0.3 });
  }

  /** A saw through a filter that closes as it falls: brass, hit hard. */
  function brass(dest, t, { f, to, dur, gain }) {
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(f, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 3;
    lp.frequency.setValueAtTime(f * 9, t);
    lp.frequency.exponentialRampToValueAtTime(to * 3, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(lp);
    lp.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  function hiss(dest, t, { type = "bandpass", f, to, q = 0.8, dur, gain, attack = 0.008 }) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(f, t);
    if (to) filter.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(t, (t * 0.37) % 1.5);
    src.stop(t + dur + 0.05);
  }

  /** The upper partials go first, the way struck metal loses its edge. */
  function bell(dest, t, f, gain, dur) {
    tone(dest, t, { f, dur, gain });
    if (f * 2.76 < 15000) tone(dest, t, { f: f * 2.76, dur: dur * 0.4, gain: gain * 0.32 });
    if (f * 5.4 < 15000) tone(dest, t, { f: f * 5.4, dur: dur * 0.16, gain: gain * 0.1 });
  }

  /** Three milliseconds of nothing but edge: the moment something is struck. */
  function click(dest, t, gain) {
    hiss(dest, t, { type: "highpass", f: 4200, dur: 0.003, gain, attack: 0.0004 });
  }

  // Layers that run for the whole session and are only ever turned up or down.
  const wind = ctx.createBufferSource();
  wind.buffer = noise;
  wind.loop = true;
  const windBand = ctx.createBiquadFilter();
  windBand.type = "bandpass";
  windBand.frequency.value = 400;
  windBand.Q.value = 0.6;
  const windGain = ctx.createGain();
  windGain.gain.value = 0;
  wind.connect(windBand);
  windBand.connect(windGain);
  windGain.connect(sfx);
  wind.start();

  // The drone of the body being held. Every source runs all the time and
  // `BODY` says how much of each is heard. Saws, fifth and sub go through the
  // filter; the glass and the taut shimmer go round it.
  const always = (type, f) => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = f;
    osc.start();
    return osc;
  };
  const level = (value, dest) => {
    const g = ctx.createGain();
    g.gain.value = value;
    g.connect(dest);
    return g;
  };
  const humGain = level(0, sfx);
  const humGate = level(1, humGain);
  const humTone = ctx.createBiquadFilter();
  humTone.type = "lowpass";
  humTone.frequency.value = 300;
  humTone.Q.value = 4;
  humTone.connect(humGate);
  const hum = always("sawtooth", hz(0));
  const humWide = always("sawtooth", hz(0));
  const humFifth = always("triangle", hz(7));
  const humSub = always("sine", hz(0));
  const glassLow = always("sine", hz(12));
  const glassHigh = always("sine", hz(31));
  const tautLow = always("sine", hz(31));
  const tautHigh = always("sine", hz(31));
  tautLow.detune.value = -6;
  tautHigh.detune.value = 7;
  const sawGain = level(1, humTone);
  const wideGain = level(0.6, sawGain);
  const fifthGain = level(0.8, humTone);
  const subGain = level(0, humTone);
  const glassGain = level(0, humGate);
  const glassTop = level(0.22, glassGain);
  const tautGain = level(0, humGate);
  hum.connect(sawGain);
  humWide.connect(wideGain);
  humFifth.connect(fifthGain);
  humSub.connect(subGain);
  glassLow.connect(glassGain);
  glassHigh.connect(glassTop);
  tautLow.connect(tautGain);
  tautHigh.connect(tautGain);
  // The growl of a hole: the drone's level shaken a little, too fast to count.
  const growl = always("sine", 17);
  const growlDepth = level(0, humGate.gain);
  growl.connect(growlDepth);
  let body = BODY.plain;
  let pulseWas = 1;
  let pulseAt = -1;
  let tock = false;
  let ratchetAt = 0;
  let ratchetTock = false;

  const alarm = ctx.createOscillator();
  alarm.type = "triangle";
  alarm.frequency.value = hz(32);
  const alarmGate = ctx.createGain();
  alarmGate.gain.value = 0;
  const alarmGain = ctx.createGain();
  alarmGain.gain.value = 0;
  const wobble = ctx.createOscillator();
  wobble.frequency.value = 5;
  const wobbleDepth = ctx.createGain();
  wobbleDepth.gain.value = 0.5;
  wobble.connect(wobbleDepth);
  wobbleDepth.connect(alarmGate.gain);
  alarm.connect(alarmGate);
  alarmGate.connect(alarmGain);
  alarmGain.connect(sfx);
  alarm.start();
  wobble.start();

  // The riser. It is silent until the spear lines up with the ring, then it
  // climbs a fifth for as long as the line holds. Letting go cuts it off.
  const rise = ctx.createOscillator();
  rise.type = "triangle";
  rise.frequency.value = 293.7;
  const riseTop = ctx.createOscillator();
  riseTop.frequency.value = 587.3;
  const riseTopGain = ctx.createGain();
  riseTopGain.gain.value = 0.4;
  const riseAir = ctx.createBufferSource();
  riseAir.buffer = noise;
  riseAir.loop = true;
  const riseBand = ctx.createBiquadFilter();
  riseBand.type = "bandpass";
  riseBand.frequency.value = 1200;
  riseBand.Q.value = 2.2;
  const riseAirGain = ctx.createGain();
  riseAirGain.gain.value = 0.8;
  const riseGain = ctx.createGain();
  riseGain.gain.value = 0;
  rise.connect(riseGain);
  riseTop.connect(riseTopGain);
  riseTopGain.connect(riseGain);
  riseAir.connect(riseBand);
  riseBand.connect(riseAirGain);
  riseAirGain.connect(riseGain);
  riseGain.connect(sfx);
  rise.start();
  riseTop.start();
  riseAir.start();
  let linedAt = -1;

  // Pads and bass go through a bus of their own, so a change of key or act
  // can fade the old chord out instead of letting it ring across the new one.
  // The two detuned voices of each pad note sit on either side of it.
  const newBus = (gain) => {
    const out = level(gain, musicTone);
    return { out, sides: [panned(out, -0.45), panned(out, 0.45)] };
  };
  let chordBus = newBus(SOUND[0].level);
  // Plucked notes take turns, a little left and a little right.
  const pluckSides = [panned(musicTone, -0.3), panned(musicTone, 0.3)];
  let pluckSide = 0;
  // Two slow wavers, one for each side, so a held pad is never quite still.
  const waver = [4.3, 5.1].map((rate) => {
    const depth = ctx.createGain();
    depth.gain.value = 3.2;
    always("sine", rate).connect(depth);
    return depth;
  });

  let key = 0;
  let act = 0;
  let climbAt = 0;
  let rung = 0;
  let intensity = 0.15;
  let step = 0;
  let nextTime = 0.05;
  let rollSeed = 77;
  const roll = () => {
    rollSeed = (rollSeed * 1664525 + 1013904223) >>> 0;
    return rollSeed / 4294967296;
  };

  /** One swelling voice of a pad: an oscillator through its own filter. */
  function swell(dest, t, f, cents, look, gain, vibrato) {
    const cutoff = look.cutoff + intensity * 900;
    const osc = ctx.createOscillator();
    osc.type = look.type;
    osc.frequency.value = f;
    osc.detune.value = cents;
    if (vibrato) vibrato.connect(osc.detune);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(cutoff * 0.6, t);
    lp.frequency.linearRampToValueAtTime(cutoff, t + BAR * 0.5);
    lp.frequency.linearRampToValueAtTime(cutoff * 0.6, t + BAR * 1.3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 1.7);
    g.gain.setValueAtTime(gain, t + BAR * 0.8);
    g.gain.linearRampToValueAtTime(0.0001, t + BAR * 1.35);
    osc.connect(lp);
    lp.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + BAR * 1.4);
    // Let go of the waver when the note is over, or every old note would hang on it.
    if (vibrato) osc.onended = () => vibrato.disconnect(osc.detune);
  }

  function pad(chord, t, look) {
    for (const semi of chord.tones) {
      look.cents.forEach((cents, i) => swell(chordBus.sides[i % 2], t, hz(semi + key), cents, look, look.gain, waver[i % 2]));
    }
    // A thin high line over the top note, for the act with nothing warm in it.
    if (look.glass) swell(chordBus.out, t, hz(chord.tones[3] + 24 + key), 4, { type: "sine", cutoff: 9000 }, look.glass);
  }

  const chordNow = () => {
    const chords = SOUND[act].chords;
    return chords[Math.floor(step / 16) % chords.length];
  };

  function playStep(index, t) {
    const band = SOUND[act];
    const chord = band.chords[Math.floor(index / 16) % band.chords.length];
    const beat = index % 16;
    if (beat === 0) {
      pad(chord, t, band.pad);
      if (band.air) {
        hiss(chordBus.out, t, { f: 240, to: 900, q: 1.2, dur: BAR * 0.95, gain: band.air * (0.6 + intensity), attack: BAR * 0.45 });
      }
    }
    const bass = band.bass;
    if (intensity > 0.2 && bass.beats.includes(beat)) {
      const f = hz(chord.bass + key);
      low(chordBus.out, t, { f, to: bass.fall ? f * bass.fall : 0, dur: bass.dur, gain: bass.gain * Math.min(1, intensity * 1.6), attack: bass.attack });
    }
    const pluck = band.pluck;
    if (roll() < pluck.odds[beat] * (pluck.floor + intensity * (1 - pluck.floor))) {
      // A climbing act goes up the chord in order. The others pick a note.
      const pick = roll();
      const at = pluck.climb ? climbAt++ % chord.tones.length : Math.floor(pick * chord.tones.length);
      const f = hz(chord.tones[at] + (roll() < pluck.up ? 12 : 0) + key);
      const g = (0.05 + intensity * 0.05) * pluck.gain * band.level;
      const side = pluckSides[pluckSide++ % 2];
      if (pluck.bell) bell(side, t, f, g * 0.8, pluck.dur);
      else tone(side, t, { type: pluck.type, f, dur: pluck.dur, gain: g });
      tone(echo, t, { type: pluck.type || "sine", f, dur: pluck.dur * 0.6, gain: g * pluck.echo });
    }
    if (band.hat && intensity > 0.55 && beat % 4 === 2) {
      hiss(musicTone, t, { type: "highpass", f: 7000, dur: 0.05, gain: band.hat * intensity * band.level });
    }
  }

  /** The bell tones of the chord that is sounding, lowest first. */
  const bellTones = () => safeTones(chordNow(), SOUND[act].open);

  /**
   * A chained bell. The ladder is the chord that is sounding, so the chain
   * climbs in whatever the band is playing: a raised third going home, and no
   * third of any kind in the unlit.
   */
  function chainNote(combo) {
    const notes = ladder(chordNow(), SOUND[act].open);
    return hz(notes[Math.max(0, Math.min(combo, notes.length) - 1)] + key);
  }
  const chain = (combo) => chainNote(Math.min(combo || 1, RUNGS));
  /** Two rungs over the chained note: the next tone but one of the same chord. */
  const chainOver = (combo) => chainNote(Math.min(combo || 1, RUNGS) + 2);

  /** `count` voices of the chord, an octave up, with its lowest `turns` notes lifted over the top. */
  function voicing(count, turns) {
    const tones = bellTones();
    for (let i = 0; i < turns; i++) tones.push(tones.shift() + 12);
    tones.sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < count; i++) out.push(tones[i % tones.length] + 12 * Math.floor(i / tones.length) + 12 + key);
    return out;
  }

  /** The pulsar's beat while it holds you: tick on the root, tock on the fifth. */
  function clockwork(t) {
    tock = !tock;
    const side = panned(sfx, tock ? 0.22 : -0.22);
    click(side, t, 0.09);
    bell(side, t, hz((tock ? 43 : 36) + key), 0.062, 0.3);
  }

  /** One tooth of the orrery's escapement, as the woken sun turns it. */
  function ratchet(t) {
    ratchetTock = !ratchetTock;
    const side = panned(sfx, ratchetTock ? 0.3 : -0.3);
    hiss(side, t, { f: 3100, q: 5, dur: 0.014, gain: 0.05, attack: 0.001 });
    bell(side, t, hz((ratchetTock ? 48 : 55) + key), 0.018, 0.07);
  }

  const voices = {
    graze(t, e, out) {
      hiss(out, t, { type: "highpass", f: 3000, to: 6500, dur: 0.22, gain: 0.1 });
      bell(out, t, chain(e.combo), 0.11, 0.55);
    },
    sear(t, e, out) {
      // The band steps back for an instant so the hit lands in the gap.
      duck.gain.setTargetAtTime(0.4, t, 0.008);
      duck.gain.setTargetAtTime(1, t + 0.12, 0.07);
      hiss(out, t, { f: 1800, to: 5200, q: 0.7, dur: 0.42, gain: 0.17 });
      low(out, t, { f: 110, to: 45, dur: 0.5, gain: 0.22 });
      brass(out, t, { f: 220, to: 80, dur: 0.2, gain: 0.11 });
      bell(out, t, chain(e.combo), 0.12, 0.7);
      bell(out, t + 0.07, chainOver(e.combo), 0.08, 0.7);
    },
    ring(t, e, out) {
      // More of the chord the longer the chain, and each ring taken turns it over once.
      const notes = voicing(Math.min(2 + (e.combo || 1), 5), Math.min(rung, 3));
      notes.forEach((semi, i) => bell(out, t + i * 0.03, hz(semi), 0.13 - i * 0.02, 0.9 + i * 0.1));
      rung += 1;
      low(out, t, { f: 160, to: 58, dur: 0.36, gain: 0.18 });
      if (e.fast) hiss(out, t, { type: "highpass", f: 6000, dur: 0.32, gain: 0.05 });
    },
    shard(t, e, out) {
      // Struck, then it rings: the chord two octaves up, each note with a glass partial.
      const tones = bellTones();
      click(out, t, 0.2);
      for (let i = 0; i < 4; i++) {
        const f = hz(tones[Math.floor(roll() * tones.length)] + 24 + key);
        const dur = 0.12 + roll() * 0.22;
        tone(out, t + 0.003 + i * 0.018, { f, dur, gain: 0.05 - i * 0.006 });
        if (f * 2.76 < 15000) tone(out, t + 0.003 + i * 0.018, { f: f * 2.76, dur: dur * 0.4, gain: 0.014 });
      }
      hiss(out, t, { type: "highpass", f: 5000, dur: 0.1, gain: 0.045 });
    },
    hold(t, e, out) {
      // Caught. The note bends up to the drone that follows it, or down into a hole.
      hiss(out, t, { f: 300, to: 1400, dur: 0.26, gain: 0.08 });
      const down = e.kind === "hole";
      low(out, t, { f: hz(key), to: hz(key + (down ? -12 : 12)), dur: down ? 0.4 : 0.26, gain: 0.13 });
    },
    release(t, e, out) {
      hiss(out, t, { f: 2400, to: 500, dur: 0.3, gain: 0.09 });
      tone(out, t, { type: "triangle", f: 300, to: 900, dur: 0.12, gain: 0.05 });
      // Let go on the line and the top of the chord rings out after you.
      if (e.lined) {
        const top = Math.max(...bellTones());
        bell(out, t + 0.02, hz(top + 12 + key), 0.1, 1.8);
        tone(out, t + 0.02, { f: hz(top + 24 + key), dur: 0.9, gain: 0.022, attack: 0.03 });
      }
    },
    death(t, e, out) {
      rung = 0;
      low(out, t, { f: 95, to: 28, dur: 1.4, gain: 0.42 });
      hiss(out, t, { type: "lowpass", f: 1200, to: 120, q: 0.5, dur: 1.1, gain: 0.3 });
      // The knock itself and the tear after it, up where a small speaker can still give them.
      brass(out, t, { f: 190, to: 45, dur: 0.7, gain: 0.16 });
      tone(out, t, { type: "triangle", f: 380, to: 110, dur: 0.28, gain: 0.25 });
    },
    clear(t, e, out) {
      const notes = voicing(5, 0);
      notes.slice(0, 4).forEach((semi, i) => bell(out, t + 0.12 + i * 0.09, hz(semi), 0.1, 1.3));
      bell(out, t + 0.5, hz(notes[4]), 0.1, 1.6);
    },
    lined(t, e, out) {
      tone(out, t, { f: 1568, dur: 0.07, gain: 0.06 });
      tone(out, t + 0.02, { f: 2093, dur: 0.06, gain: 0.035 });
    },
    move(t, e, out) {
      tone(out, t, { f: 740, dur: 0.045, gain: 0.03 });
    },
    confirm(t, e, out) {
      tone(out, t, { f: 587, dur: 0.09, gain: 0.05 });
      tone(out, t + 0.06, { f: 880, dur: 0.14, gain: 0.05 });
    },
    back(t, e, out) {
      tone(out, t, { f: 440, to: 330, dur: 0.11, gain: 0.04 });
    },
    mark(t, e, out) {
      bell(out, t, 587.3, 0.08, 0.9);
      bell(out, t + 0.12, 880, 0.08, 1.2);
    },
    door(t, e, out) {
      // In at one mouth the air goes out of the room. Out at the other it comes back, higher.
      hiss(out, t, { f: 2600, to: 260, q: 1.4, dur: 0.16, gain: 0.13 });
      tone(out, t, { f: 520, to: 130, dur: 0.16, gain: 0.1 });
      hiss(out, t + 0.09, { f: 320, to: 3400, q: 1.2, dur: 0.36, gain: 0.12 });
      tone(out, t + 0.09, { type: "triangle", f: 98, to: 196, dur: 0.3, gain: 0.13 });
      bell(out, t + 0.09, chainOver(e.combo), 0.1, 1.0);
    },
    act(t, e, out) {
      // An act opens: one low note, then its first chord rung once from the bottom.
      const chord = SOUND[act].chords[0];
      low(out, t, { f: hz(chord.bass + key), dur: 3.2, gain: 0.2, attack: 0.5 });
      tone(out, t, { f: hz(chord.bass + key - 12), dur: 3.2, gain: 0.16, attack: 0.5 });
      hiss(out, t, { f: 260, to: 1800, q: 0.7, dur: 1.6, gain: 0.05, attack: 1.1 });
      chord.tones.forEach((semi, i) => bell(panned(out, (i - 1.5) * 0.2), t + 0.5 + i * 0.22, hz(semi + 12 + key), 0.085, 2.4));
    },
    finale(t, e, out) {
      // The last route: two knocks, then open fifths climbing out of the floor.
      for (const at of [0, 0.42]) {
        low(out, t + at, { f: 92, to: 38, dur: 0.5, gain: 0.3 });
        hiss(out, t + at, { type: "lowpass", f: 500, to: 90, q: 0.5, dur: 0.3, gain: 0.12 });
      }
      [0, 7, 12, 19, 24].forEach((semi, i) => {
        tone(out, t + 0.9 + i * 0.3, { type: "triangle", f: hz(semi + key), dur: 3.4 - i * 0.3, gain: 0.09, attack: 0.25 });
      });
      bell(out, t + 2.4, hz(31 + key), 0.08, 2.6);
      hiss(out, t + 0.9, { type: "highpass", f: 2000, to: 9000, dur: 2.2, gain: 0.03, attack: 1.9 });
    },
    wake(t, e, out) {
      // It took. The first major third since the act began. The chord comes in a
      // note at a time, spread across the room, then stands whole for six seconds.
      low(out, t, { f: hz(key), to: hz(key - 12), dur: 4.5, gain: 0.34, attack: 0.02 });
      hiss(out, t, { type: "lowpass", f: 180, to: 7000, q: 0.5, dur: 3.2, gain: 0.16, attack: 2.4 });
      const stand = t + 6.3;
      const end = t + 8.6;
      [12, 19, 28, 31, 36, 40].forEach((semi, i) => {
        const at = t + 0.15 + i * 0.3;
        const side = panned(out, (i % 2 ? 1 : -1) * (0.12 + i * 0.08));
        tone(side, at, { type: "triangle", f: hz(semi + key), dur: end - at, gain: 0.07, attack: 1.3, hold: stand - at - 1.3 });
        tone(side, at, { type: "sawtooth", f: hz(semi + key) * 1.003, dur: end - at - 0.5, gain: 0.012, attack: 2, hold: stand - at - 2.2 });
      });
      [36, 40, 43, 48].forEach((semi, i) => bell(panned(out, (i - 1.5) * 0.24), t + 2.6 + i * 0.2, hz(semi + key), 0.09, 2.8));
    },
  };

  return {
    setLevels(next) {
      levels = next;
      master.gain.setTargetAtTime(levels.volume, ctx.currentTime, 0.03);
      musicGain.gain.setTargetAtTime(levels.music, ctx.currentTime, 0.03);
    },
    /** The route sets the key. The act sets the band that plays in it, and the room it plays in. */
    setRoute(index, nextAct = 0, t = ctx.currentTime) {
      const nextKey = KEYS[((index % KEYS.length) + KEYS.length) % KEYS.length];
      const band = SOUND[nextAct] ? nextAct : 0;
      // A route begun again starts its rings again, whether or not the key moved.
      rung = 0;
      if (nextKey === key && band === act) return;
      key = nextKey;
      act = band;
      wet.gain.setTargetAtTime(WET[act] * room.trim, t, 0.6);
      // Let the old chord go and start the new one at the top of its first bar.
      chordBus.out.gain.setTargetAtTime(0, t, 0.45);
      chordBus = newBus(SOUND[act].level);
      step = Math.ceil(step / 64) * 64;
      climbAt = 0;
    },
    /** Schedule music up to `until` seconds on the context clock. */
    schedule(until) {
      if (nextTime < ctx.currentTime - 1) nextTime = ctx.currentTime + 0.05;
      while (nextTime < until) {
        playStep(step, nextTime);
        step += 1;
        nextTime += TICK;
      }
    },
    /** Follow the flight: how hard the music plays and what the continuous layers do. */
    follow(p, t = ctx.currentTime) {
      const flying = p.mode === "run";
      let wanted = p.mode === "title" ? 0.16 : p.mode === "dead" ? 0.1 : p.mode === "pause" ? 0.12
        : 0.34 + p.heat * 0.4 + Math.min(p.combo, 6) * 0.05;
      // Once the sun is lit the morning stays bright, however still the comet lies.
      if (p.woke && flying) wanted = 0.8;
      intensity += (wanted - intensity) * 0.05;

      const held = flying && Boolean(p.holding);
      // The last body keeps its voice while its drone fades.
      if (held) body = BODY[p.kind] || BODY.plain;
      const frac = held ? clamp01(p.holdFrac || 0) : 0;
      const tight = held && Boolean(p.tighten);
      const pulse = p.pulse == null ? 1 : clamp01(p.pulse);

      // Shut is the menu and the wreck. A hush is the breath before the last
      // sun. A hole only shades the band, for as long as it has you.
      const shut = p.mode === "dead" || p.mode === "pause";
      const shade = held && body.shade ? body.shade : 16000;
      musicTone.frequency.setTargetAtTime(shut ? 520 : p.hush ? 640 : shade, t, shut ? 0.25 : p.hush || shade < 16000 ? 0.6 : 0.3);
      hush.gain.setTargetAtTime(p.hush ? 0.32 : 1, t, p.hush ? 0.5 : 0.35);

      const speed = flying ? Math.min(p.speed, 48) / 48 : 0;
      windGain.gain.setTargetAtTime(speed * speed * 0.085, t, 0.12);
      windBand.frequency.setTargetAtTime(260 + speed * 1500, t, 0.12);

      // The drone sits on the route's root and fifth.
      const root = hz(key + (body.octave || 0));
      hum.frequency.setTargetAtTime(root, t, 0.08);
      humWide.frequency.setTargetAtTime(root, t, 0.08);
      humFifth.frequency.setTargetAtTime(hz(key + 7 + (body.octave || 0)), t, 0.08);
      humSub.frequency.setTargetAtTime(root, t, 0.08);
      glassLow.frequency.setTargetAtTime(hz(key + 12), t, 0.08);
      glassHigh.frequency.setTargetAtTime(hz(key + 31), t, 0.08);
      tautLow.frequency.setTargetAtTime(hz(key + 31), t, 0.08);
      tautHigh.frequency.setTargetAtTime(hz(key + 31), t, 0.08);
      hum.detune.setTargetAtTime(-body.wide * frac, t, 0.2);
      humWide.detune.setTargetAtTime(3 + body.wide * frac, t, 0.2);
      humFifth.detune.setTargetAtTime(body.wide * frac * 0.5, t, 0.2);
      sawGain.gain.setTargetAtTime(body.saw, t, 0.04);
      fifthGain.gain.setTargetAtTime(body.fifth, t, 0.04);
      subGain.gain.setTargetAtTime(body.sub, t, 0.04);
      glassGain.gain.setTargetAtTime(body.glass, t, 0.04);
      glassTop.gain.setTargetAtTime(0.22 + (body.bright || 0), t, 0.04);
      humTone.Q.setTargetAtTime(body.q, t, 0.05);
      humTone.frequency.setTargetAtTime(body.cutoff + body.open * frac + speed * 700 + p.danger * 900 + (tight ? 900 : 0), t, 0.1);
      // Skimming close pulls the string tight: brighter, with a shimmer over the top.
      tautGain.gain.setTargetAtTime(tight ? 0.2 : 0, t, tight ? 0.08 : 0.15);
      humGate.gain.setTargetAtTime(held && body.gate ? 1 - body.gate + body.gate * pulse : 1, t, 0.025);
      growlDepth.gain.setTargetAtTime(held ? body.growl || 0 : 0, t, 0.1);
      humGain.gain.setTargetAtTime(held ? body.level : 0, t, held ? 0.05 : 0.09);
      // A pulsar strikes its bell each time the beam comes round.
      if (held && body.gate && pulse >= 0.5 && pulseWas < 0.5 && t - pulseAt > 0.12) {
        pulseAt = t;
        clockwork(t);
      }
      pulseWas = pulse;

      alarm.frequency.setTargetAtTime(hz(32 + key), t, 0.05);
      alarmGain.gain.setTargetAtTime(flying ? p.danger * 0.07 : 0, t, 0.08);
      alarmGate.gain.setTargetAtTime(0.5, t, 0.05);
      wobble.frequency.setTargetAtTime(4 + p.danger * 9, t, 0.1);
      const lined = flying && Boolean(p.lined);
      if (!lined) linedAt = -1;
      else if (linedAt < 0) linedAt = t;
      const climb = lined ? Math.min(1, (t - linedAt) / 1.2) : 0;
      if (lined) {
        const f = hz(24 + key) * Math.pow(2, (climb * 7) / 12);
        const quick = climb === 0 ? 0.004 : 0.04;
        rise.frequency.setTargetAtTime(f, t, quick);
        riseTop.frequency.setTargetAtTime(f * 2, t, quick);
        riseBand.frequency.setTargetAtTime(1200 + climb * 4200, t, quick);
      }
      riseGain.gain.setTargetAtTime(lined ? 0.03 + 0.04 * climb : 0, t, lined ? 0.05 : 0.03);

      // The orrery turning as the sun comes up: a brass tooth at a time, a little faster as it goes.
      if (p.woke && p.wake > 0.05 && p.wake < 0.95 && t >= ratchetAt) {
        ratchet(t);
        ratchetAt = t + 0.25 - 0.09 * p.wake;
      }
    },
    /** `event.pan` places a one-off sound to one side, from -0.7 to 0.7. */
    fire(name, event, t = ctx.currentTime) {
      if (!voices[name]) return;
      const e = event || {};
      voices[name](t, e, panned(sfx, Math.max(-0.7, Math.min(0.7, Number(e.pan)))));
    },
  };
}

/**
 * Apple's guidance for a game: its sound is not essential, so it goes quiet
 * when the phone is on silent, and it mixes with music from another app
 * rather than stopping it. That is the "ambient" audio session.
 */
export function useAmbientSession(nav = globalThis.navigator) {
  try {
    if (nav?.audioSession && nav.audioSession.type !== "ambient") nav.audioSession.type = "ambient";
  } catch {
    // Older WebKit has no audioSession; the native app sets its own category.
  }
}

/** The levels the engine plays at: the soundtrack steps aside while the player's own music plays. */
export function heardLevels(levels, otherAudio) {
  return otherAudio ? { ...levels, music: 0 } : { ...levels };
}

export function createAudio() {
  const levels = { volume: 0.8, music: 0.7 };
  let ctx = null;
  let engine = null;
  let key = 0;
  let act = 0;
  let waking = null;
  let otherAudio = false;

  function ensure() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    useAmbientSession();
    try {
      ctx = new AC();
      engine = buildEngine(ctx, heardLevels(levels, otherAudio));
      engine.setRoute(key, act);
    } catch {
      ctx = null;
      engine = null;
    }
  }

  const audible = () => Boolean(engine) && ctx.state === "running" && levels.volume > 0.001;

  return {
    unlock() {
      ensure();
      if (ctx && (ctx.state === "suspended" || ctx.state === "interrupted")) waking = ctx.resume().catch(() => {});
    },
    /** A hidden tab makes no sound and schedules nothing. */
    sleep() {
      waking = null;
      if (ctx && ctx.state === "running") ctx.suspend();
    },
    setVolume(v) {
      levels.volume = v;
      if (engine) engine.setLevels(heardLevels(levels, otherAudio));
    },
    setMusic(v) {
      levels.music = v;
      if (engine) engine.setLevels(heardLevels(levels, otherAudio));
    },
    /** iOS says another app is playing music: let it stand in for the soundtrack. */
    setOtherAudio(playing) {
      otherAudio = Boolean(playing);
      if (engine) engine.setLevels(heardLevels(levels, otherAudio));
    },
    /** `band` is the act, or `MORNING` once the last sun is lit. */
    route(index, band = 0) {
      key = index;
      act = band;
      if (engine) engine.setRoute(index, band);
    },
    /**
     * Call once a frame with `mode`, `speed`, `holding`, `heat`, `combo`,
     * `danger` and `lined`. The rest is optional and shapes the flight's sound:
     *
     *   kind      what is held: "star", "pulsar", "hole", "planet", "moon" or null
     *   pulse     0..1, a pulsar's beam; the drone breathes with it
     *   holdFrac  0..1, how much of the hold is spent
     *   tighten   true while skimming close
     *   woke      true once the last sun is lit
     *   wake      0..1, how far the dawn has come
     *   hush      true in the glide before the last sun takes
     */
    frame(p) {
      if (!engine || ctx.state !== "running") return;
      engine.follow(p);
      engine.schedule(ctx.currentTime + 0.25);
    },
    /** An event may carry `pan`, from -0.7 (left) to 0.7 (right). */
    play(events) {
      if (!audible()) return;
      for (const e of events) engine.fire(e.type, e);
    },
    /**
     * A one-off sound. If the player has only just started the sound and it
     * is still coming up, the cue waits for it; it is never the thing that starts it.
     */
    cue(name) {
      if (audible()) engine.fire(name);
      else if (engine && waking) waking.then(() => audible() && engine.fire(name));
    },
  };
}

const KINDS = ["star", "pulsar", "hole", "planet", "moon", null];

/**
 * Render a flight offline and measure it. Nobody can listen to a test run, so
 * this is the check that the mix is neither silent nor clipping.
 *
 * The flight holds every kind of body in turn, three seconds each, with the
 * hold running out, the pulse beating and the skim tightening halfway through.
 * There is a hush in the middle and the sun wakes over the last six seconds.
 */
export async function audition(seconds = 22, band = 0, musicOnly = false) {
  const rate = 44100;
  const ctx = new OfflineAudioContext(2, rate * seconds, rate);
  const engine = buildEngine(ctx, { volume: 1, music: 1 });
  engine.setRoute(2, band, 0);
  const flight = (t) => {
    const leg = 3;
    const u = (t % leg) / leg;
    const dawn = seconds - 6;
    return {
      mode: "run",
      speed: 46,
      holding: u < 0.88,
      heat: 1,
      combo: 6,
      danger: 1,
      lined: u > 0.08,
      kind: KINDS[Math.floor(t / leg) % KINDS.length],
      pulse: (t * 2.3) % 1 < 0.45 ? 1 : 0,
      holdFrac: u,
      tighten: u > 0.5,
      woke: t > dawn,
      wake: clamp01((t - dawn) / 5),
      hush: t > 12 && t < 13,
    };
  };
  // `musicOnly` leaves the band on its own at a cruising level, to compare one act with another.
  const cruise = { mode: "run", speed: 0, holding: false, heat: 0.5, combo: 2, danger: 0, lined: false };
  for (let i = 0; i < 80; i++) engine.follow(musicOnly ? cruise : flight(0), 0);
  if (!musicOnly) for (let t = 1 / 30; t < seconds; t += 1 / 30) engine.follow(flight(t), t);
  engine.schedule(seconds);
  const names = ["hold", "lined", "release", "graze", "sear", "ring", "shard", "door", "clear", "death", "move", "confirm", "back", "mark", "act", "finale", "wake"];
  if (!musicOnly) {
    names.forEach((name, i) => {
      engine.fire(name, { combo: 1 + (i % 6), fast: true, lined: true, kind: KINDS[i % KINDS.length], pan: ((i % 5) - 2) * 0.4 }, 1 + i * 0.9);
    });
    // Everything at once: the worst case the limiter has to hold.
    for (const name of ["death", "ring", "sear", "clear", "shard", "door", "wake"]) engine.fire(name, { combo: 8, fast: true, lined: true }, seconds - 1.6);
  }
  const buffer = await ctx.startRendering();
  let peak = 0;
  let sum = 0;
  let bad = 0;
  const perSecond = new Array(seconds).fill(0);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      if (!Number.isFinite(v)) {
        bad += 1;
        continue;
      }
      peak = Math.max(peak, Math.abs(v));
      sum += v * v;
      perSecond[Math.min(seconds - 1, Math.floor(i / rate))] += v * v;
    }
  }
  const total = buffer.length * buffer.numberOfChannels;
  return {
    peak,
    rms: Math.sqrt(sum / total),
    quietest: Math.sqrt(Math.min(...perSecond) / (rate * buffer.numberOfChannels)),
    bad,
  };
}

/** A fourth-order Butterworth filter, run in place: two biquads. `pass` is "high" or "low". */
function butter(data, rate, cutoff, pass) {
  const w = (2 * Math.PI * cutoff) / rate;
  const cos = Math.cos(w);
  const sign = pass === "high" ? 1 : -1;
  for (const q of [0.5412, 1.3066]) {
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    const b0 = (1 + sign * cos) / 2 / a0;
    const b1 = (-sign * (1 + sign * cos)) / a0;
    const a1 = (-2 * cos) / a0;
    const a2 = (1 - alpha) / a0;
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < data.length; i++) {
      const x = data[i];
      const y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      data[i] = y;
    }
  }
  return data;
}

/**
 * Render one sound on its own and measure how much of it a small speaker can
 * play. `rms` is the whole hit over its first 300 ms, `high` only what is above
 * 200 Hz, and `mid` what is between 200 Hz and 1 kHz: the body of the hit, not its hiss.
 */
export async function impact(name, event = {}, band = 0) {
  const rate = 44100;
  const start = Math.floor(rate * 0.1);
  const ctx = new OfflineAudioContext(2, rate, rate);
  const engine = buildEngine(ctx, { volume: 1, music: 1 });
  engine.setRoute(2, band, 0);
  engine.fire(name, { combo: 1, ...event }, start / rate);
  const buffer = await ctx.startRendering();
  const span = Math.floor(rate * 0.3);
  const mono = new Float32Array(span);
  let bad = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < span; i++) {
      if (!Number.isFinite(data[start + i])) bad += 1;
      mono[i] += data[start + i] / buffer.numberOfChannels;
    }
  }
  const rms = (data) => Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length);
  const whole = rms(mono);
  const high = butter(mono, rate, 200, "high");
  const above = rms(high);
  return { rms: whole, high: above, mid: rms(butter(high, rate, 1000, "low")), bad };
}
