import { isValidSave, MARK } from "./save.js";

/**
 * Optional dpad SDK bridge (cloud saves, achievements, leaderboards, checkout).
 * Runs only when hosted on dpad (`window.dpad` or `window.Z2H`) and never on iOS.
 * Every call is guarded so signed-out, offline, or standalone play never stalls.
 */

export const LEADERBOARD_SCORE = "heist_score";
export const LEADERBOARD_TIME = "heist_time";
const SAVE_MIN_INTERVAL_MS = 2000;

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
  let pendingTrophies = 0;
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
    if (!sdk || !signedIn || !cloudReady || typeof sdk.saves?.save !== "function") return false;
    if (!isValidSaveJson(json) || json === lastSavedJson) return false;
    lastSavedAt = Date.now();
    lastSavedJson = json;
    try {
      await sdk.saves.save(json);
      return true;
    } catch {
      lastSavedJson = "";
      return false;
    }
  }

  function scheduleSave(json) {
    if (!sdk || typeof sdk.saves?.save !== "function") return;
    if (!isValidSaveJson(json) || json === lastSavedJson) return;
    pendingJson = json;
    if (!signedIn || !cloudReady) return;
    const wait = Math.max(0, lastSavedAt + minInterval - Date.now());
    if (saveTimer !== null) return;
    if (wait === 0) {
      const next = pendingJson;
      pendingJson = null;
      void writeCloudNow(next);
      return;
    }
    saveTimer = setTimeout(() => {
      saveTimer = null;
      const next = pendingJson;
      pendingJson = null;
      if (next) void writeCloudNow(next);
    }, wait);
  }

  return {
    active,
    async init({ onCloudSave, trophies = 0 } = {}) {
      pendingTrophies |= trophies;
      if (!sdk || initialized || typeof sdk.init !== "function") return { player: null };
      initialized = true;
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

      if (typeof sdk.saves?.load === "function") {
        try {
          const raw = await sdk.saves.load();
          if (raw === null) {
            cloudReady = true;
            if (pendingJson) {
              const next = pendingJson;
              pendingJson = null;
              scheduleSave(next);
            }
          } else if (typeof raw === "string" && raw) {
            const parsed = JSON.parse(raw);
            if (isValidSave(parsed) && typeof onCloudSave === "function") {
              lastSavedJson = raw;
              // Drop any snapshot queued before or during merge; only a fresh
              // snapshot returned by the completed merge is flushed.
              pendingJson = null;
              const mergedJson = await onCloudSave(parsed);
              pendingJson = null;
              cloudReady = true;
              if (typeof mergedJson === "string" && mergedJson) {
                scheduleSave(mergedJson);
              }
            } else {
              pendingJson = null;
            }
          } else {
            pendingJson = null;
          }
        } catch {
          lastSavedJson = "";
          pendingJson = null;
          /* cloud save unavailable or malformed; stay playable without overwriting cloud */
        }
      }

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

    markReady() {
      if (readyReported || !sdk || typeof sdk.loadComplete !== "function") return;
      readyReported = true;
      try { sdk.loadComplete(); } catch { /* ignore */ }
    },

    saveCloud(json) {
      scheduleSave(json);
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
