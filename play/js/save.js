/**
 * What the browser remembers. Storage can be denied (opaque-origin sandboxes,
 * private mode), so every read and write is guarded and the game plays on a
 * session copy.
 */

/** Marks are bits in `trophies`. The first eight keep their original values. */
export const MARKS = [
  { bit: 1, name: "First kiss", line: "Graze a body.", earned: "Close enough to feel the heat." },
  { bit: 256, name: "Seared", line: "Graze the inner third.", earned: "Right against the iron." },
  { bit: 2, name: "Five in a breath", line: "Reach a chain of five.", earned: "Five lights, one breath." },
  { bit: 512, name: "Horizon", line: "Reach a chain of six.", earned: "Past the edge of the chart." },
  { bit: 4, name: "Hot delivery", line: "Take a ring at full speed.", earned: "Carried in hot." },
  { bit: 128, name: "Glazier", line: "Break four shards in one flight.", earned: "Left the glass behind." },
  { bit: 32, name: "Delivered", line: "Clear a route.", earned: "First parcel home." },
  { bit: 8, name: "Left the light", line: "Drift out past the last body.", earned: "The lamps fell behind." },
  { bit: 16, name: "Donation", line: "Give the parcel to a hole.", earned: "It kept what you brought." },
  { bit: 1024, name: "Both mouths", line: "Fly in one door and out the other.", earned: "In by one sky, out by another." },
  { bit: 2048, name: "Kindled", line: "Light the sun that never lit.", earned: "A new sun on the charts." },
  { bit: 64, name: "The whole heist", line: "Fly every route on one life.", earned: "Sixteen skies, one coal." },
];

export const MARK = Object.fromEntries([
  ["graze", 1], ["chain", 2], ["fast", 4], ["cold", 8], ["hole", 16],
  ["clear", 32], ["heist", 64], ["glass", 128], ["sear", 256], ["horizon", 512],
  ["door", 1024], ["kindle", 2048],
]);

/** Story beats already told are bits in `story`, so each plays once. */
export const TOLD = { open: 1, end: 2 };

const QUALITY_CHOICES = ["auto", "full", "light"];
const SAVE_KEYS = [
  "best", "bestTime", "cleared", "trophies", "story",
  "volume", "music", "shake", "haptics", "hints", "quality", "routes",
];
const SAVE_KEY_SET = new Set(SAVE_KEYS);
const ROUTE_KEY_SET = new Set(["score", "time"]);

function clamp01(n, fallback) {
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback;
}

function nonNegFinite(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

/** Non-negative 31-bit mask that bitwise `|` in `mergeSave` preserves without sign flip. */
function bitmask31(v) {
  return Number.isInteger(v) && v >= 0 && v <= 0x7fffffff;
}

function sanitizeNonNeg(n) {
  const v = Number(n);
  return Number.isFinite(v) && v >= 0 ? v : 0;
}

function sanitizeMask(n) {
  const v = Number(n);
  return Number.isInteger(v) && v >= 0 && v <= 0x7fffffff ? v : 0;
}

/**
 * True when `parsed` is a plain save object with at least one recognized save
 * field, no unrecognized fields at top or route level, and all present fields
 * matching the save schema. Older saves may omit known fields; malformed,
 * unrecognized, or out-of-range fields return false so callers never overwrite
 * an unread or corrupted cloud slot.
 */
export function isValidSave(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const keys = Object.keys(parsed);
  if (!keys.length || keys.some((key) => !SAVE_KEY_SET.has(key))) return false;
  if (!keys.some((key) => parsed[key] !== undefined)) return false;
  if (parsed.best !== undefined && !nonNegFinite(parsed.best)) return false;
  if (parsed.bestTime !== undefined && !nonNegFinite(parsed.bestTime)) return false;
  if (parsed.cleared !== undefined && !bitmask31(parsed.cleared)) return false;
  if (parsed.trophies !== undefined && !bitmask31(parsed.trophies)) return false;
  if (parsed.story !== undefined && !bitmask31(parsed.story)) return false;
  if (parsed.volume !== undefined && !(typeof parsed.volume === "number" && Number.isFinite(parsed.volume) && parsed.volume >= 0 && parsed.volume <= 1)) return false;
  if (parsed.music !== undefined && !(typeof parsed.music === "number" && Number.isFinite(parsed.music) && parsed.music >= 0 && parsed.music <= 1)) return false;
  if (parsed.shake !== undefined && typeof parsed.shake !== "boolean") return false;
  if (parsed.haptics !== undefined && typeof parsed.haptics !== "boolean") return false;
  if (parsed.hints !== undefined && typeof parsed.hints !== "boolean") return false;
  if (parsed.quality !== undefined && !QUALITY_CHOICES.includes(parsed.quality)) return false;
  if (parsed.routes !== undefined) {
    if (!parsed.routes || typeof parsed.routes !== "object" || Array.isArray(parsed.routes)) return false;
    for (const rec of Object.values(parsed.routes)) {
      if (!rec || typeof rec !== "object" || Array.isArray(rec)) return false;
      const rKeys = Object.keys(rec);
      if (!rKeys.length || rKeys.some((key) => !ROUTE_KEY_SET.has(key))) return false;
      if (rec.score === undefined && rec.time === undefined) return false;
      if (rec.score !== undefined && !nonNegFinite(rec.score)) return false;
      if (rec.time !== undefined && !nonNegFinite(rec.time)) return false;
    }
  }
  return true;
}

/** Accepts anything `JSON.parse` can return, including an older save. */
export function normalize(parsed) {
  const p = parsed && typeof parsed === "object" ? parsed : {};
  const routes = {};
  if (p.routes && typeof p.routes === "object" && !Array.isArray(p.routes)) {
    for (const [id, rec] of Object.entries(p.routes)) {
      if (!rec || typeof rec !== "object" || Array.isArray(rec)) continue;
      routes[id] = { score: sanitizeNonNeg(rec.score), time: sanitizeNonNeg(rec.time) };
    }
  }
  return {
    best: sanitizeNonNeg(p.best),
    bestTime: sanitizeNonNeg(p.bestTime),
    cleared: sanitizeMask(p.cleared),
    trophies: sanitizeMask(p.trophies),
    story: sanitizeMask(p.story),
    volume: clamp01(p.volume, 0.8),
    music: clamp01(p.music, 0.7),
    shake: p.shake !== false,
    haptics: p.haptics !== false,
    hints: p.hints !== false,
    quality: QUALITY_CHOICES.includes(p.quality) ? p.quality : "auto",
    routes,
  };
}

/**
 * Combine local and cloud progress without losing any cleared route, mark, or
 * personal best. Keeps the local machine's audio, shake, and picture choices.
 */
export function mergeSave(local, remote) {
  const a = normalize(local);
  const b = normalize(remote);
  const routes = { ...a.routes };
  for (const [id, rec] of Object.entries(b.routes)) {
    const prev = routes[id];
    if (!prev) {
      routes[id] = { score: rec.score, time: rec.time };
    } else {
      routes[id] = {
        score: Math.max(prev.score, rec.score),
        time: prev.time && rec.time ? Math.min(prev.time, rec.time) : (prev.time || rec.time),
      };
    }
  }
  const bestTime = a.bestTime && b.bestTime ? Math.min(a.bestTime, b.bestTime) : (a.bestTime || b.bestTime);
  return {
    ...a,
    best: Math.max(a.best, b.best),
    bestTime,
    cleared: a.cleared | b.cleared,
    trophies: a.trophies | b.trophies,
    story: a.story | b.story,
    routes,
  };
}

/** Returns which of score and time are new bests for the route, and stores them. */
export function recordRoute(data, id, score, time) {
  const old = data.routes[id];
  const result = { score: !old || score > old.score, time: !old || !old.time || time < old.time, first: !old };
  data.routes[id] = {
    score: result.score ? score : old.score,
    time: result.time ? time : old.time,
  };
  return result;
}

export function createSave(key, storage) {
  let data;
  try {
    data = normalize(JSON.parse(storage.getItem(key) || "{}"));
  } catch {
    data = normalize(null);
  }
  return {
    data,
    persist() {
      // Another tab may have saved since this one loaded. Fold its progress in
      // so this write never rolls back a cleared route, mark, or best.
      try {
        const stored = JSON.parse(storage.getItem(key) || "null");
        if (stored && typeof stored === "object") Object.assign(data, mergeSave(data, stored));
      } catch {
        /* unreadable or corrupt: write this session's copy as before */
      }
      try {
        storage.setItem(key, JSON.stringify(data));
      } catch {
        /* playable without durable saves */
      }
    },
    /** True when the mark is new. */
    grant(bit) {
      if (data.trophies & bit) return false;
      data.trophies |= bit;
      this.persist();
      return true;
    },
  };
}

export function nextQuality(current) {
  return QUALITY_CHOICES[(QUALITY_CHOICES.indexOf(current) + 1) % QUALITY_CHOICES.length];
}
