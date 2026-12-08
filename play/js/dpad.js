import { isValidSave, MARK } from "./save.js";

/**
 * Optional dpad SDK bridge (cloud saves, achievements, leaderboards, checkout).
 * Runs only when hosted on dpad (`window.dpad` or `window.Z2H`) and never on iOS.
 * Every call is guarded so signed-out, offline, or standalone play never stalls.
 */

export const LEADERBOARD_SCORE = "heist_score";
export const LEADERBOARD_TIME = "heist_time";
const SAVE_MIN_INTERVAL_MS = 2000;
/** A failed cloud write is tried again this long after, then twice, then three times as long. */
const SAVE_RETRY_MS = 5000;
const SAVE_RETRIES = 3;
/**
 * A cloud read that fails (offline, a host hiccup) is tried again on the same
 * schedule. After that, the next save or the page coming back tries again.
 */
const LOAD_RETRY_MS = 5000;
const LOAD_RETRIES = 3;
/** The page coming back reads the cloud again, at most this often. */
const RESYNC_MIN_MS = 10_000;
/** How long a read waits for writes already sent to be answered. */
const WRITE_WAIT_MS = 10_000;

export function markIdsFor(trophies) {
  const ids = [];
  for (const [id, bit] of Object.entries(MARK)) {
    if (trophies & bit) ids.push(id);
  }
  return ids;
}

export function createDpad(host = globalThis, opts = {}) {
  const native = Boolean(host?.perihelionNative);
  const sdk = !native ? (host?.dpad || null) : null;
  const legacy = !native ? (host?.Z2H || host?.dpad || null) : null;
  const active = Boolean(!native && (sdk || legacy));
  const minInterval = opts.minSaveIntervalMs ?? SAVE_MIN_INTERVAL_MS;

  let initialized = false;
  let signedIn = false;
  let cloudReady = false;
  let statsReady = false;
  let readyReported = false;
  let lastSavedAt = 0;
  let lastSavedJson = "";
  let pendingJson = null;
  let saveTimer = null;
  let retries = 0;
  let pendingTrophies = 0;
  /** Cloud writes sent and not yet answered. */
  const inFlight = new Set();
  /** A cloud read is under way. Writes wait for it and its merge. */
  let reading = false;
  /** The cloud slot held something this build cannot read. Never write over it. */
  let cloudBroken = false;
  let loadFailures = 0;
  let lastLoadAt = 0;
  let loadTimer = null;
  let mergeCloud = null;
  /** A write the last read stopped waiting for has since been answered: read again. */
  let rereadWanted = false;
  const lateWrites = new WeakSet();
  /** Writes are numbered as they are sent. `landedSeq` is the newest one the host has answered. */
  let sentSeq = 0;
  let landedSeq = 0;
  const leaderboards = new Map();

  async function ensureLeaderboard(id) {
    if (!sdk || !signedIn || typeof sdk.getLeaderboard !== "function") return null;
    if (leaderboards.has(id)) return leaderboards.get(id);
    try {
      const res = await sdk.getLeaderboard(id);
      const lbId = res?.success && res.data?.id ? res.data.id : null;
      leaderboards.set(id, lbId);
      return lbId;
    } catch {
      leaderboards.set(id, null);
      return null;
    }
  }

  function flushMarks(trophies) {
    if (!sdk || !statsReady || typeof sdk.setAchievement !== "function") return;
    let changed = false;
    for (const id of markIdsFor(trophies)) {
      try {
        if (sdk.getAchievement?.(id)) continue;
        if (sdk.setAchievement(id)) changed = true;
      } catch {
        /* ignore unknown or unavailable achievement IDs */
      }
    }
    if (changed) {
      try { sdk.storeStats?.(); } catch { /* ignore */ }
    }
  }

  function isValidSaveJson(json) {
    if (typeof json !== "string" || !json) return false;
    try {
      return isValidSave(JSON.parse(json));
    } catch {
      return false;
    }
  }

  async function writeCloudNow(json) {
    if (!sdk || !signedIn || cloudBroken || typeof sdk.saves?.save !== "function") return false;
    // A read is under way, or the last one failed. Hold the snapshot (a write
    // retry's too) until a read succeeds; its merge sends what is newest.
    if (reading || !cloudReady) {
      if (pendingJson === null) pendingJson = json;
      return false;
    }
    if (!isValidSaveJson(json) || json === lastSavedJson) return false;
    lastSavedAt = Date.now();
    lastSavedJson = json;
    const seq = ++sentSeq;
    const sent = (async () => sdk.saves.save(json))();
    inFlight.add(sent);
    try {
      await sent;
      retries = 0;
      // A newer write was answered first, so this older one may have landed over
      // it. Read the cloud again; the merge sends the newest progress back.
      if (seq < landedSeq) lateWriteSettled();
      else landedSeq = seq;
      return true;
    } catch {
      // A newer write may have gone out while this one was in flight.
      if (lastSavedJson !== json) return false;
      lastSavedJson = "";
      // Keep the snapshot so a dropped write still lands if the player saves
      // nothing else. A newer snapshot already queued replaces it.
      if (pendingJson === null && retries < SAVE_RETRIES) {
        retries += 1;
        pendingJson = json;
        armTimer(SAVE_RETRY_MS * retries);
      }
      return false;
    } finally {
      inFlight.delete(sent);
    }
  }

  function armTimer(wait) {
    if (saveTimer !== null) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      const next = pendingJson;
      pendingJson = null;
      if (next) void writeCloudNow(next);
    }, wait);
  }

  function scheduleSave(json) {
    if (!sdk || typeof sdk.saves?.save !== "function") return;
    if (!isValidSaveJson(json) || json === lastSavedJson) return;
    pendingJson = json;
    retries = 0;
    if (!signedIn || !cloudReady || reading) {
      // The first read failed. There is progress to keep, so try the read again.
      retryLoad();
      return;
    }
    const wait = Math.max(0, lastSavedAt + minInterval - Date.now());
    if (saveTimer !== null) return;
    if (wait === 0) {
      const next = pendingJson;
      pendingJson = null;
      void writeCloudNow(next);
      return;
    }
    armTimer(wait);
  }

  /** Send a snapshot held back during a read, on the usual write schedule. */
  function releaseHeld() {
    const next = pendingJson;
    pendingJson = null;
    if (next) scheduleSave(next);
  }

  /** The slot cannot be trusted: stop writing to it for the rest of the session. */
  function giveUpCloud() {
    reading = false;
    cloudReady = false;
    cloudBroken = true;
    pendingJson = null;
  }

  /** Try a failed first read again, unless one is already due. */
  function retryLoad() {
    if (!signedIn || cloudReady || cloudBroken || reading || loadTimer !== null) return;
    if (!lastLoadAt || Date.now() - lastLoadAt < LOAD_RETRY_MS) return;
    void loadCloud();
  }

  /**
   * Read the cloud slot and fold it into local progress. Until a read succeeds
   * nothing is written, so an unread slot is never overwritten. A read that
   * fails is tried again; a slot that holds something unreadable is left alone.
   */
  async function loadCloud() {
    if (!sdk || !signedIn || reading || cloudBroken || typeof sdk.saves?.load !== "function") return;
    await readCloud();
    if (rereadWanted) {
      rereadWanted = false;
      await loadCloud();
    }
  }

  /**
   * A write the read gave up waiting for may land after the merge and roll the
   * cloud back. Once it is answered, read and merge again.
   */
  function lateWriteSettled() {
    if (!signedIn || cloudBroken) return;
    if (reading) rereadWanted = true;
    else void loadCloud();
  }

  async function readCloud() {
    if (loadTimer !== null) clearTimeout(loadTimer);
    loadTimer = null;
    reading = true;
    lastLoadAt = Date.now();
    // Let writes already sent land first, so the read sees them and none lands
    // after the merge. A write the host never answers holds the read up only so long.
    if (inFlight.size) {
      let timer = null;
      await Promise.race([
        Promise.allSettled([...inFlight]),
        new Promise((resolve) => { timer = setTimeout(resolve, WRITE_WAIT_MS); }),
      ]);
      clearTimeout(timer);
      for (const write of inFlight) {
        if (lateWrites.has(write)) continue;
        lateWrites.add(write);
        write.then(lateWriteSettled, lateWriteSettled);
      }
    }
    let raw;
    try {
      raw = await sdk.saves.load();
    } catch {
      // Another device may have saved since the last good read. Write nothing
      // until a read succeeds; a held snapshot waits for it.
      reading = false;
      cloudReady = false;
      loadFailures += 1;
      if (loadFailures <= LOAD_RETRIES) {
        loadTimer = setTimeout(() => {
          loadTimer = null;
          void loadCloud();
        }, LOAD_RETRY_MS * loadFailures);
      }
      return;
    }
    loadFailures = 0;
    if (raw === null) {
      reading = false;
      cloudReady = true;
      releaseHeld();
      return;
    }
    let parsed;
    try {
      parsed = typeof raw === "string" && raw ? JSON.parse(raw) : undefined;
    } catch {
      parsed = undefined;
    }
    if (!isValidSave(parsed) || typeof mergeCloud !== "function") {
      giveUpCloud();
      return;
    }
    lastSavedJson = raw;
    // Drop any snapshot queued before or during merge; only a fresh
    // snapshot returned by the completed merge is flushed.
    pendingJson = null;
    let mergedJson;
    try {
      mergedJson = await mergeCloud(parsed);
    } catch {
      giveUpCloud();
      return;
    }
    pendingJson = null;
    reading = false;
    cloudReady = true;
    if (typeof mergedJson === "string" && mergedJson) scheduleSave(mergedJson);
  }

  return {
    active,
    async init({ onCloudSave, trophies = 0 } = {}) {
      pendingTrophies |= trophies;
      if (!sdk || initialized || typeof sdk.init !== "function") return { player: null };
      initialized = true;
      mergeCloud = typeof onCloudSave === "function" ? onCloudSave : null;
      let player = null;
      try {
        const res = await sdk.init();
        player = res?.player || null;
        signedIn = Boolean(player);
      } catch {
        pendingJson = null;
        return { player: null };
      }
      if (!signedIn) {
        pendingJson = null;
        return { player: null };
      }

      await loadCloud();

      if (typeof sdk.requestStats === "function") {
        try {
          const res = await sdk.requestStats();
          if (res?.success) {
            statsReady = true;
            flushMarks(pendingTrophies);
          }
        } catch {
          /* achievements unavailable */
        }
      }
      return { player };
    },

    /**
     * The page is back in view. Another device may have saved meanwhile, so read
     * the cloud again before this page writes over it. A failed first read tries again.
     */
    resync() {
      if (!sdk || !signedIn || reading || cloudBroken) return;
      if (!cloudReady) {
        retryLoad();
        return;
      }
      if (Date.now() - lastLoadAt < RESYNC_MIN_MS) return;
      void loadCloud();
    },

    markReady() {
      if (readyReported || !sdk || typeof sdk.loadComplete !== "function") return;
      readyReported = true;
      try { sdk.loadComplete(); } catch { /* ignore */ }
    },

    saveCloud(json) {
      scheduleSave(json);
    },

    /** The page is going away: send a save the write interval is holding back now. */
    flush() {
      if (!pendingJson || !signedIn || !cloudReady || reading) return;
      if (saveTimer !== null) clearTimeout(saveTimer);
      saveTimer = null;
      const next = pendingJson;
      pendingJson = null;
      void writeCloudNow(next);
    },

    syncMarks(trophies) {
      pendingTrophies |= trophies;
      flushMarks(pendingTrophies);
    },

    async submitHeist({ score = 0, time = 0, complete = false, routes = 0 } = {}) {
      if (!sdk || !signedIn || typeof sdk.uploadLeaderboardScore !== "function") return;
      const points = Math.round(score);
      if (points > 0) {
        const id = await ensureLeaderboard(LEADERBOARD_SCORE);
        if (id) {
          try { await sdk.uploadLeaderboardScore(id, points, true, undefined, { routes, complete }); } catch { /* ignore */ }
        }
      }
      if (complete && time > 0) {
        const id = await ensureLeaderboard(LEADERBOARD_TIME);
        if (id) {
          try { await sdk.uploadLeaderboardScore(id, Math.round(time * 1000), true, undefined, { score: points }); } catch { /* ignore */ }
        }
      }
    },

    /**
     * The demo's handoff. On dpad, window.dpad and window.Z2H are one object,
     * and purchase() buys the game it runs in, which for the demo is the demo.
     * openFullGame() opens the linked full game's page, so it always wins.
     * purchase() is only for a host without openFullGame.
     */
    async openFull() {
      if (!legacy) return "fallback";
      try {
        const host = typeof legacy.openFullGame === "function" ? legacy
          : typeof sdk?.openFullGame === "function" ? sdk : null;
        if (host) {
          const ok = await host.openFullGame();
          return ok === false ? "fallback" : "opened";
        }
        if (typeof legacy.purchase === "function") {
          const ok = await legacy.purchase();
          return ok === false ? "cancelled" : "purchased";
        }
      } catch {
        return "fallback";
      }
      return "fallback";
    },
  };
}
