import { navigateBack } from "./back.js";
import { createAudio, MORNING } from "./audio.js";
import { basis, chasePose, mulMatPoint, orbitPose, perspective, pickByDir, viewFov, viewMatrix } from "./camera.js";
import { createDpad } from "./dpad.js";
import { DEMO_LAST, createEditionState, heistContinues, lastRoute } from "./edition.js";
import { createNativeStorage, postNative, storeLine } from "./native.js";
import { attachContextRecovery, createRenderer, QUALITY } from "./render.js";
import { actOf, ACTS, ROUTES, STORY, titleScene } from "./routes.js";
import { createSave, MARK, MARKS, mergeSave, nextQuality, recordRoute, TOLD } from "./save.js";
import { buildScene } from "./scene.js";
import { autoTarget, holdFraction, inHoldReach, land, makeState, scorchLeft, slingGuide, step, STEP } from "./sim.js";
import { add, clamp, cross, dot, len, mul, norm, sub } from "./vec.js";

/**
 * The shell: input, camera, feel, and the page around the sky. The sim in
 * `sim.js` owns the rules. Slow motion lives here, in how fast the shell
 * feeds the sim fixed steps, so the spear is always the path you will fly.
 */

const native = window.perihelionNative;
const dpad = createDpad(window);
const edition = createEditionState(native);
const SAVE_KEY = edition.edition === "demo" ? "perihelion.demo.v1" : "perihelion.v1";
const availableLast = () => lastRoute(edition.edition, ROUTES.length, edition.freeLast);
const DEATH = {
  sun: "The sun took you.",
  world: "The rock stopped you.",
  hole: "The hole kept you.",
  cold: "You left the light.",
  scorch: "You stayed too long.",
};
const WORDS = [
  "no", "one", "two", "three", "four", "five", "six", "seven", "eight",
  "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
];
/** A route's card: short once you know the route, longer the first time so its line can be read. */
const INTRO = 1.05;
const INTRO_NEW = 2.1;
/** An act card holds the wide shot this long. Any fresh press moves on. */
const ACT_TIME = 3.8;
/** Seconds a line of the cold open or the ending stays the newest one. */
const OPEN_LINE = 2.7;
const END_LINE = 3;
const END_HOLD = 2.2;
/** After the last ring the picture gets a beat to itself before the card. */
const FLOURISH = 0.4;
/** How far a spent ring swells as it makes way for the camera, before it is not drawn at all. */
const RING_OPEN = 2.4;
const BANNER = 1.25;
const COMBO_TIME = 2.8;
const MENU_GUARD = 0.4;

const params = new URLSearchParams(location.search);
const canvas = document.querySelector("#sky");
let renderer = createRenderer(canvas);
const audio = createAudio();
// On iPhone, music from another app stands in for the soundtrack while it plays.
if (native?.otherAudio) audio.setOtherAudio(true);
window.addEventListener("perihelion:otheraudio", (event) => audio.setOtherAudio(Boolean(event.detail?.playing)));
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let reduced = reducedMotion.matches;
reducedMotion.addEventListener?.("change", (event) => { reduced = event.matches; });
const coarse = matchMedia("(pointer: coarse)").matches;
const anchorPos = typeof CSS !== "undefined" && Boolean(CSS.supports?.("bottom", "anchor(top)"));

let storage = createNativeStorage(window);
try {
  if (!native) storage = window.localStorage;
} catch {
  /* an opaque-origin frame has no storage; the save stays in memory */
}
const store = createSave(SAVE_KEY, storage);
const save = store.data;

const $ = (id) => document.querySelector(id);
const ui = {
  scrim: $("#scrim"), title: $("#title"), marks: $("#marks"), settings: $("#settings"),
  hud: $("#hud"), card: $("#card"), pause: $("#pause"),
  lede: $("#lede"), fly: $("#fly"), openMarks: $("#open-marks"), openSettings: $("#open-settings"),
  routes: $("#routes"), routeNote: $("#route-note"), best: $("#best"),
  markList: $("#mark-list"), marksBack: $("#marks-back"),
  volume: $("#volume"), music: $("#music"), shake: $("#shake"), hapticsRow: $("#haptics-row"), haptics: $("#haptics"), hints: $("#hints"),
  quality: $("#quality"), privacyLink: $("#privacy-link"), termsLink: $("#terms-link"), settingsBack: $("#settings-back"),
  unlock: $("#unlock"), restore: $("#restore"), version: $("#version"), inputHelp: $("#input-help"), storeNote: $("#store-note"),
  route: $("#route-label"), pips: $("#pips"), ringsStatus: $("#rings-status"), score: $("#score"), chain: $("#chain"),
  chainX: $("#chain-x"), chainBar: document.querySelector("#chain-bar i"),
  hint: $("#hint"), combo: $("#combo"), pops: $("#pops"), pauseBtn: $("#pause-btn"),
  cardTitle: $("#card-title"), cardLine: $("#card-line"), cardStats: $("#card-stats"), cardScore: $("#card-score"),
  full: $("#full"), nextRoute: $("#next-route"), again: $("#again"), back: $("#back"), fallback: $("#fallback"),
  resume: $("#resume"), restart: $("#restart"), quit: $("#quit"),
  toast: $("#toast"), live: $("#live"), fail: $("#fail"), tale: $("#tale"), openFly: $("#open-fly"),
};

/** `buttons` is the last mouse or pen button mask seen, so a chorded press or release can be told from a drag. */
const pointer = { x: 0, y: 0, down: false, right: false, seen: false, movedAt: -10, touches: new Set(), buttons: 0 };
const keys = new Set();
const cam = { eye: null, target: null, up: [0, 1, 0], roll: 0, heat: 0, heading: [0, 0, -1], view: null, proj: null };
const fx = {
  shake: 0, kick: 0, flash: 0, fade: 0, grey: 0, sparks: [], pulses: {},
  ringFlash: {}, ringOpen: {}, doorFlash: {}, doorOpen: {}, wake: 0, woke: false, shed: 0,
  holdFraming: 0, reelT: 0, reelVel: null,
};
/** `pad.active` names the controller the player last used (index and id), or null once they use the keys or a pointer. */
const pad = { aim: null, hold: false, tighten: false, fresh: false, dx: 0, dy: 0, confirm: false, back: false, start: false, was: {}, active: null };

let mode = "title";
let sheet = "";
let unlockOffer = false;
let unlockOpener = -1;
let readySent = false;
let contextLost = false;
let pendingStart = null;
let run = null;
let heist = null;
let guide = null;
let wasLined = false;
let targetId = null;
let pickedId = null;
let stickToKeys = false;
let pausedPhase = "play";
let resumeHold = false;
/** The player may not be there: the window lost focus, or their controller dropped out. Cleared by focus or a fresh press. */
let away = false;
let camAngle = 0;
let acc = 0;
let clock = 0;
let shellTime = 0;
let timeScale = 1;
let slowT = 0;
let slowTo = 1;
let stopT = 0;
let shownScore = 0;
let lastCombo = "";
let comboShowT = 0;
let menuIndex = 0;
let armedMenu = "";
let menuShownAt = 0;
let toastT = 0;
let lastCardLive = "";
let lastUrgentHint = "";
let pendingToastLive = "";
const queuedToasts = [];
const pendingPops = [];
let wasTall;
let tier = coarse ? 1 : 0;
let slowFrames = 0;
let frameMs = 16;
/** A press that began this frame. A key still down from the last route does not count. */
let tap = false;
/** The lines being told in the corner: the cold open, or the ending. */
let tale = null;
// A plain `?debug` link goes straight to the flight and tells no story. `?debug&open` tells all of it, saved or not.
const debugStory = params.has("debug") ? params.has("open") : null;
let actShown = debugStory === false;
/** Whether a told-once beat should play now. */
function untold(bit) {
  return debugStory === null ? !(save.story & bit) : debugStory;
}
/** A held input that dismissed a card. It cannot steer the comet until it is let go. */
let swallow = false;

const painted = new Map();
function setText(el, text) {
  if (painted.get(el) === text) return;
  painted.set(el, text);
  el.textContent = text;
}

let announceTimer = 0;
function announce(text, force = false) {
  if (!force && painted.get(ui.live) === text) return;
  clearTimeout(announceTimer);
  announceTimer = 0;
  painted.set(ui.live, text);
  if (force && ui.live.textContent === text) {
    ui.live.textContent = "";
    announceTimer = setTimeout(() => {
      announceTimer = 0;
      if (painted.get(ui.live) === text) ui.live.textContent = text;
    }, 30);
    return;
  }
  ui.live.textContent = text;
}

function syncRangeAria(el) {
  const pct = Math.round(Number(el.value) * 100);
  el.setAttribute("aria-valuetext", pct === 0 ? "Muted" : `${pct}%`);
}

ui.volume.value = String(save.volume);
ui.music.value = String(save.music);
syncRangeAria(ui.volume);
syncRangeAria(ui.music);
ui.shake.checked = save.shake;
ui.haptics.checked = save.haptics;
ui.hints.checked = save.hints;
audio.setVolume(save.volume);
audio.setMusic(save.music);
applyQuality();
if (native) {
  document.body.classList.add("native");
  ui.hapticsRow.hidden = false;
  ui.restore.hidden = false;
  ui.version.hidden = false;
  setText(ui.version, native.version || "");
}
if (native && coarse) setText(ui.inputHelp, "Hold anywhere to grab a star. Let go when the spear crosses the ring. A second finger tightens.");
paintStore();
if (!renderer.ok) ui.fail.hidden = false;
showTitle();
// The cold open plays once, before the title. `?debug` goes straight to the title unless it asks with `&open`.
if (untold(TOLD.open)) {
  mode = "open";
  tell(STORY.open, OPEN_LINE);
}

function persistSave() {
  store.persist();
  dpad.saveCloud(JSON.stringify(save));
}

const RUMBLE = {
  select: [28, 0.14, 0.05],
  light: [45, 0.24, 0.08],
  medium: [75, 0.42, 0.24],
  heavy: [120, 0.65, 0.55],
  success: [90, 0.45, 0.25],
  error: [180, 0.5, 0.78],
};

function haptic(kind) {
  if (!save.haptics || reduced) return;
  if (native) {
    postNative(window, { type: "haptic", kind });
    return;
  }
  const spec = RUMBLE[kind] || RUMBLE.light;
  let pads = [];
  try {
    pads = navigator.getGamepads ? navigator.getGamepads() : [];
  } catch {
    return;
  }
  for (const p of pads) {
    const act = p?.vibrationActuator;
    if (!act || typeof act.playEffect !== "function") continue;
    try {
      act.playEffect("dual-rumble", {
        duration: spec[0],
        weakMagnitude: spec[1],
        strongMagnitude: spec[2],
      });
    } catch {
      /* ignore unsupported rumble modes */
    }
    break;
  }
}

dpad.init({
  trophies: save.trophies,
  onCloudSave(remote) {
    const merged = mergeSave(save, remote);
    Object.assign(save, merged);
    store.persist();
    dpad.syncMarks(save.trophies);
    if (mode === "open" && (save.story & TOLD.open)) closeOpen();
    if (mode === "title") {
      buildRoutes();
      buildMarks();
      paintBest();
    }
    return JSON.stringify(save);
  },
});

function setKeyNav(on) {
  document.body.classList.toggle("nav-keys", on);
}

ui.fly.addEventListener("click", () => start("heist", 0));
ui.openFly.addEventListener("click", () => {
  closeOpen();
  start("heist", 0);
});
ui.full.addEventListener("click", openFull);
ui.unlock.addEventListener("click", openFull);
ui.restore.addEventListener("click", () => {
  if (native && !edition.purchasing) postNative(window, { type: "restore" });
});
window.addEventListener("perihelion:store", (event) => {
  if (!native || !event.detail) return;
  const wasUnlocked = edition.unlocked;
  edition.update(event.detail);
  const line = storeLine(event.detail);
  if (line) showStoreNote(line);
  paintStore();
  paintTitle();
  buildRoutes();
  if (!wasUnlocked && edition.unlocked) {
    unlockOffer = false;
    if (run?.phase === "free") advance();
    if (!line) showStoreNote("The whole heist is yours.");
  }
  // Re-arm after a button disappears, becomes disabled, or the route list changes.
  armedMenu = "";
});
ui.nextRoute.addEventListener("click", () => {
  if (!run || run.mode !== "practice") return;
  const next = run.route.index + 1;
  if (next <= availableLast()) start("practice", next);
});
ui.again.addEventListener("click", () => start(run?.mode || "heist", run?.mode === "practice" ? run.route.index : 0));
ui.restart.addEventListener("click", () => run && start(run.mode, run.mode === "practice" ? run.route.index : 0));
ui.back.addEventListener("click", showTitle);
ui.quit.addEventListener("click", showTitle);
ui.resume.addEventListener("click", resume);
ui.pauseBtn.addEventListener("click", pause);
ui.openMarks.addEventListener("click", () => openSheet("marks"));
ui.openSettings.addEventListener("click", () => openSheet("settings"));
ui.marksBack.addEventListener("click", () => openSheet(""));
ui.settingsBack.addEventListener("click", () => openSheet(""));
ui.volume.addEventListener("input", () => {
  save.volume = Number(ui.volume.value);
  syncRangeAria(ui.volume);
  audio.setVolume(save.volume);
  persistSave();
});
ui.music.addEventListener("input", () => {
  save.music = Number(ui.music.value);
  syncRangeAria(ui.music);
  audio.setMusic(save.music);
  persistSave();
});
ui.shake.addEventListener("change", () => {
  save.shake = ui.shake.checked;
  persistSave();
});
ui.haptics.addEventListener("change", () => {
  save.haptics = ui.haptics.checked;
  persistSave();
  if (save.haptics) haptic("select");
});
ui.hints.addEventListener("change", () => {
  save.hints = ui.hints.checked;
  persistSave();
});
ui.quality.addEventListener("click", () => {
  save.quality = nextQuality(save.quality);
  persistSave();
  applyQuality();
});
for (const button of document.querySelectorAll("#ui button")) {
  button.addEventListener("click", () => audio.cue(button.classList.contains("quiet") ? "back" : "confirm"));
}

window.addEventListener("pointerdown", (event) => {
  audio.unlock();
  setKeyNav(false);
  away = false;
  pad.active = null;
  if (event.pointerType !== "touch" && typeof event.buttons === "number") pointer.buttons = event.buttons;
  const target = targetElement(event);
  if (target?.closest("a, #fail")) return;
  if (scrollable(target?.closest("#tale"))) return;
  if (mode === "open") {
    if (target?.closest("#open-fly")) return;
    closeOpen();
    return;
  }
  if (target?.closest("button, input, label")) return;
  if (event.pointerType === "touch") pointer.touches.add(event.pointerId);
  if (event.button === 2) {
    pointer.right = true;
    return;
  }
  tap = true;
  pointer.down = true;
  pointer.seen = true;
  movePointer(event);
});
window.addEventListener("pointermove", (event) => {
  if (event.pointerType !== "touch") {
    setKeyNav(false);
    chord(event);
  }
  pointer.seen = true;
  movePointer(event);
});
window.addEventListener("pointerup", (event) => {
  pointer.touches.delete(event.pointerId);
  if (event.pointerType !== "touch" && typeof event.buttons === "number") pointer.buttons = event.buttons;
  if (event.button === 2) pointer.right = false;
  else if (pointer.touches.size === 0) pointer.down = false;
});
window.addEventListener("pointercancel", (event) => {
  pointer.touches.delete(event.pointerId);
  pointer.right = false;
  if (pointer.touches.size === 0) pointer.down = false;
});
/**
 * A mouse or pen reports a second button pressed, or one of two let go, as
 * pointermove rather than pointerdown or pointerup. Read the change from
 * `buttons`, so right-button tighten works during a left-button hold and
 * letting go of the left button lets go of the star. A button that stays
 * down is not a new press: a drag, or a hold a pause dropped, does not grab.
 */
function chord(event) {
  if (typeof event.buttons !== "number") return;
  const was = pointer.buttons;
  pointer.buttons = event.buttons;
  const pressed = event.buttons & ~was;
  const released = was & ~event.buttons;
  if (released & 2) pointer.right = false;
  if ((released & ~2) && !(event.buttons & ~2)) pointer.down = false;
  if (!pressed || mode === "open" || targetElement(event)?.closest("a, #fail, button, input, label")) return;
  if (pressed & 2) pointer.right = true;
  if (pressed & ~2) {
    tap = true;
    pointer.down = true;
    pointer.seen = true;
  }
}
// Holding a finger down is a game input; cancel native touch hold, selection,
// magnifier, and pinch gesture handling outside interactive controls and sheets.
function targetElement(event) {
  return event.target instanceof Element ? event.target : event.target?.parentElement;
}
function scrollable(el) {
  return Boolean(el && el.scrollHeight > el.clientHeight + 1);
}
window.addEventListener("touchstart", (event) => {
  audio.unlock();
  const target = targetElement(event);
  if (target?.closest("a, #fail, button, input, label, .sheet")) return;
  const panel = target?.closest(".panel");
  if (panel && (panel !== ui.card || cardMenu() || unlockOffer || scrollable(panel))) return;
  if (scrollable(target?.closest("#tale"))) return;
  event.preventDefault();
}, { passive: false });
window.addEventListener("touchmove", (event) => {
  const target = targetElement(event);
  if (target?.closest("#fail, input, .sheet")) return;
  const panel = target?.closest(".panel");
  if (panel && (panel !== ui.card || cardMenu() || unlockOffer || scrollable(panel))) return;
  if (scrollable(target?.closest("#tale"))) return;
  event.preventDefault();
}, { passive: false });
document.addEventListener("gesturestart", (event) => event.preventDefault());
document.addEventListener("contextmenu", (event) => event.preventDefault());
document.addEventListener("selectstart", (event) => event.preventDefault());
attachContextRecovery(canvas, {
  getRenderer: () => renderer,
  setRenderer: (next) => { renderer = next; },
  onLost() {
    contextLost = true;
    if (flying()) pause();
  },
  onRestored(next) {
    contextLost = false;
    next.setQuality(QUALITY[tier]);
    ui.fail.hidden = true;
    if (mode === "pause") armedMenu = "";
    const pending = pendingStart;
    pendingStart = null;
    if (pending && pending.mode === mode && pending.sheet === sheet && pending.run === run) {
      start(...pending.args);
    }
  },
  onFailed(next) {
    if (!dpad.active) {
      location.reload();
      return;
    }
    contextLost = true;
    renderer = next;
    ui.fail.hidden = false;
  },
});

const CODE_BY_WHICH = {
  38: "ArrowUp", 40: "ArrowDown", 37: "ArrowLeft", 39: "ArrowRight",
  87: "KeyW", 65: "KeyA", 83: "KeyS", 68: "KeyD",
  32: "Space", 13: "Enter", 27: "Escape", 16: "ShiftLeft",
  90: "KeyZ", 88: "KeyX", 67: "KeyC", 69: "KeyE", 70: "KeyF",
  74: "KeyJ", 75: "KeyK", 82: "KeyR", 77: "KeyM",
  33: "PageUp", 34: "PageDown", 35: "End", 36: "Home",
};
const HOLD_CODES = new Set(["Space", "KeyZ", "KeyX", "KeyC", "KeyE", "KeyF", "KeyJ", "KeyK"]);
const TIGHTEN_CODES = new Set(["ShiftLeft", "ShiftRight"]);
const CONFIRM_CODES = new Set(["Enter", "Space", "KeyZ", "KeyX", "KeyC", "KeyE", "KeyF", "KeyJ", "KeyK"]);
const PREV_CODES = new Set(["ArrowUp", "ArrowLeft", "KeyW", "KeyA"]);
const NEXT_CODES = new Set(["ArrowDown", "ArrowRight", "KeyS", "KeyD"]);

function eventCode(event) {
  if (event.code && event.code !== "Unidentified") return event.code;
  return CODE_BY_WHICH[event.keyCode || event.which] || "";
}

function heldKey() {
  for (const code of HOLD_CODES) if (keys.has(code)) return true;
  return false;
}

/** Any hold input is down: the pointer, a hold key, or a controller hold button. */
function holdDown() {
  return pointer.down || heldKey() || pad.hold;
}

function cardMenu() {
  return mode === "run" && run && (run.phase === "dead" || run.phase === "victory" || run.phase === "demo" || run.phase === "free");
}

function flying() {
  return mode === "run" && run && (run.phase === "play" || run.phase === "intro" || run.phase === "act");
}

function menuItems() {
  const usable = (buttons) => buttons.filter((button) => !button.hidden && !button.disabled && !button.closest("[hidden]"));
  if (unlockOffer) return usable([ui.full, ui.again, ui.back]);
  if (mode === "title") {
    if (sheet === "marks") return [ui.marksBack];
    if (sheet === "settings") return usable([ui.volume, ui.music, ui.shake, ui.haptics, ui.hints, ui.quality, ui.privacyLink, ui.termsLink, ui.unlock, ui.restore, ui.settingsBack]);
    return [ui.fly, ui.openMarks, ui.openSettings, ...ui.routes.querySelectorAll("button")];
  }
  if (mode === "pause") return usable([ui.resume, ui.restart, ui.quit]);
  if (cardMenu()) return usable([ui.full, ui.nextRoute, ui.again, ui.back]);
  return [];
}

function armMenu(items, index, quiet) {
  menuIndex = items.length ? (index + items.length) % items.length : 0;
  for (const el of document.querySelectorAll(".is-armed")) el.classList.remove("is-armed");
  const el = items[menuIndex];
  if (!el) return;
  el.classList.add("is-armed");
  // Update #route-note before moving focus so aria-describedby reads the new route.
  if (el.dataset.route) noteRoute(Number(el.dataset.route));
  // Focusing while the page is not focused would pull focus back from the host page around the game.
  // Then only the armed item marks the cursor, so a stale focused one must not stand in for it.
  if (document.hasFocus()) el.focus({ preventScroll: true });
  else if (items.includes(document.activeElement)) document.activeElement.blur();
  el.scrollIntoView?.({ block: "nearest" });
  if (!quiet) audio.cue("move");
}

/** Where the menu cursor is: the focused item if there is one, else the last armed. */
function menuAt(items) {
  const focused = items.indexOf(document.activeElement);
  return focused >= 0 ? focused : Math.min(menuIndex, items.length - 1);
}

/** Where a menu's cursor starts. Closing a title sheet or unlock offer goes back to the button that opened it. */
function menuStart(items, kind, was) {
  if (kind === "title" && was === "unlock" && typeof unlockOpener === "number" && unlockOpener >= 0) {
    const target = items.findIndex((el) => el.dataset?.route === String(unlockOpener));
    unlockOpener = -1;
    if (target >= 0) return target;
  }
  const opener = kind === "title" && { marks: ui.openMarks, settings: ui.openSettings }[was];
  return Math.max(0, items.indexOf(opener));
}

/**
 * How far a key scrolls the title or an open title sheet, or 0 if it does not.
 * Each takes Home, End, PageUp and PageDown. Marks has only Back to move to, so
 * its arrows scroll it instead: up and down a line, left and right not at all.
 */
function sheetStep(box, items, code) {
  if (!box) return 0;
  const line = 40;
  const page = Math.max(line, box.clientHeight - line);
  const step = { Home: -box.scrollHeight, End: box.scrollHeight, PageUp: -page, PageDown: page }[code];
  if (step) return step;
  if (items.length > 1) return 0;
  if (code === "ArrowUp" || code === "KeyW") return -line;
  if (code === "ArrowDown" || code === "KeyS") return line;
  return 0;
}

/** The title sheet that is open, if any. */
function openSheetBox() {
  if (mode !== "title" || unlockOffer) return null;
  return { marks: ui.marks, settings: ui.settings }[sheet] || null;
}

/**
 * What the page keys scroll: the active scrollable panel or dialog (the open
 * title sheet, the title itself, pause, or an end-of-run/unlock card), any of
 * which can overflow on short, high-zoom, or large-text screens.
 */
function keyScrollBox() {
  if (unlockOffer || cardMenu()) return ui.card;
  if (mode === "pause") return ui.pause;
  if (mode === "title") return openSheetBox() || ui.title;
  return null;
}

/** Whether the active menu is a modal dialog whose Tab order wraps inside it. */
function isModalMenu() {
  return unlockOffer || mode === "pause" || (mode === "title" && Boolean(sheet)) || cardMenu();
}

function nudge(el, dir) {
  const stepSize = Number(el.step) || 0.05;
  el.value = String(clamp(Number(el.value) + dir * stepSize * 2, Number(el.min), Number(el.max)));
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

const backActions = {
  title: showTitle,
  closeOpen,
  closeSheet: () => openSheet(""),
  resume,
  pause,
};

function goBack() {
  return navigateBack({ mode, sheet, unlockOffer, flying: flying(), card: cardMenu() }, backActions);
}

// Android calls this directly. Synthetic Escape cannot report whether it closed
// an overlay, and the painted screen can lag behind the game state.
if (params.get("native") === "android") {
  window.perihelionAndroidBack = () => {
    const handled = goBack();
    if (handled) audio.cue("back");
    return handled;
  };
}

function menuReady() {
  return shellTime - menuShownAt > MENU_GUARD;
}

/** The Sound level M brings back: the one it muted, or the default if the save loaded muted. */
let unmuteVolume = save.volume > 0.01 ? save.volume : 0.8;

window.addEventListener("keydown", (event) => {
  audio.unlock();
  away = false;
  pad.active = null;
  const code = eventCode(event);
  if (!code) return;
  // Cmd and Ctrl shortcuts (copy, reload, zoom, minimize) belong to the browser, not the game.
  // On macOS a key pressed with Cmd down never reports its key up, so tracking it would stick a hold on.
  if ((event.metaKey || event.ctrlKey) && !/^(Shift|Control|Alt|Meta|OS)/.test(code)) return;
  if (code === "Enter" && (event.target?.closest?.("a[href]") || (typeof document !== "undefined" && document.activeElement?.closest?.("a[href]")))) return;
  if (mode === "open") {
    // Tab and bare modifiers leave the cold open intact so keyboard users can reach Fly.
    if (code === "Tab" || code.startsWith("Shift") || code.startsWith("Control") || code.startsWith("Alt") || code.startsWith("Meta")) return;
    if (ui.tale && ui.tale.scrollHeight > ui.tale.clientHeight + 1) {
      const step = sheetStep(ui.tale, [ui.openFly], code);
      if (step) {
        event.preventDefault();
        ui.tale.scrollTop += step;
        return;
      }
    }
    // Confirm activates the cold open's Fly button. Other keys only dismiss it.
    event.preventDefault();
    if (event.repeat) return;
    if (CONFIRM_CODES.has(code)) ui.openFly.click();
    else closeOpen();
    return;
  }
  if (code === "Escape") {
    event.preventDefault();
    if (!event.repeat) {
      audio.cue("back");
      goBack();
    }
    return;
  }
  if (code === "KeyM" && !event.repeat) {
    if (save.volume > 0.01) {
      unmuteVolume = save.volume;
      save.volume = 0;
    } else {
      save.volume = unmuteVolume;
    }
    ui.volume.value = String(save.volume);
    syncRangeAria(ui.volume);
    audio.setVolume(save.volume);
    announce(save.volume > 0.01 ? "Sound on." : "Sound muted.", true);
    persistSave();
    return;
  }
  const items = menuItems();
  if (items.length) {
    const at = menuAt(items);
    const el = items[at];
    const range = el?.type === "range";
    if (range && (code === "ArrowLeft" || code === "ArrowRight")) return;
    if (range && (code === "KeyA" || code === "KeyD")) {
      event.preventDefault();
      nudge(el, code === "KeyA" ? -1 : 1);
      return;
    }
    if (code === "Tab") {
      setKeyNav(true);
      if (isModalMenu()) {
        event.preventDefault();
        if (items.length === 1) {
          if (document.hasFocus()) items[0].focus({ preventScroll: true });
          return;
        }
        const focused = items.indexOf(document.activeElement);
        const next = focused < 0 ? (event.shiftKey ? items.length - 1 : 0) : focused + (event.shiftKey ? -1 : 1);
        armMenu(items, next, true);
      }
      return;
    }
    event.preventDefault();
    const box = keyScrollBox();
    const step = sheetStep(box, items, code);
    if (step) {
      setKeyNav(true);
      box.scrollTop += step;
      return;
    }
    // A one-item sheet has nowhere to move. Re-arming Back would scroll it back down.
    if (box && items.length === 1 && (PREV_CODES.has(code) || NEXT_CODES.has(code))) return;
    if (event.repeat) return;
    if (PREV_CODES.has(code)) {
      setKeyNav(true);
      armMenu(items, at - 1);
    } else if (NEXT_CODES.has(code)) {
      setKeyNav(true);
      armMenu(items, at + 1);
    } else if (CONFIRM_CODES.has(code) && menuReady() && !range) {
      const wasPaused = mode === "pause";
      el?.click();
      // Space on Resume is still down, and repeats once the menu is gone. Track it, so it is not a hold until it lifts.
      if (HOLD_CODES.has(code) && swallowResumePress(wasPaused)) keys.add(code);
    } else if (code === "KeyR" && run) start(run.mode, run.mode === "practice" ? run.route.index : 0);
    return;
  }
  if (code === "Space" || code.startsWith("Arrow") || code === "KeyA" || code === "KeyD" || code === "KeyW" || code === "KeyS") {
    event.preventDefault();
  }
  if (!event.repeat && run && (code === "ArrowRight" || code === "ArrowDown" || code === "KeyD" || code === "KeyS")) cycle(1);
  if (!event.repeat && run && (code === "ArrowLeft" || code === "ArrowUp" || code === "KeyA" || code === "KeyW")) cycle(-1);
  if (!event.repeat && (HOLD_CODES.has(code) || code === "Enter")) tap = true;
  keys.add(code);
});
window.addEventListener("keyup", (event) => {
  // A menu acts on key down. Stop the browser from clicking the focused button again on key up.
  if (menuItems().length && event.target instanceof HTMLButtonElement) event.preventDefault();
  const code = eventCode(event);
  keys.delete(code);
  // On macOS a key let go while Cmd is down never reports its key up. When Cmd lifts, any key
  // still tracked may already be up. Dropping a hold mid-flight would let go of the star, so
  // pause the flight first, as losing focus does, then drop those keys.
  if (code.startsWith("Meta") || code.startsWith("OS")) {
    const stale = [...keys].filter((held) => !/^(Shift|Control|Alt|Meta|OS)/.test(held));
    if (stale.length && flying() && heldKey()) pause();
    for (const held of stale) keys.delete(held);
  }
});
document.addEventListener("focusin", (event) => {
  const items = menuItems();
  const at = items.indexOf(event.target);
  if (at < 0) {
    if (event.target?.closest?.("a, #fail")) {
      for (const el of document.querySelectorAll(".is-armed")) el.classList.remove("is-armed");
    }
    return;
  }
  menuIndex = at;
  for (const el of document.querySelectorAll(".is-armed")) el.classList.remove("is-armed");
  items[at].classList.add("is-armed");
});
window.addEventListener("blur", () => {
  // Keys and pointers let go outside the window never report it, so drop them.
  // Dropping a hold mid-flight would let go of the star, so pause the flight first.
  if (flying()) pause();
  away = true;
  pointer.down = false;
  pointer.right = false;
  pointer.touches.clear();
  keys.clear();
});
window.addEventListener("focus", () => { away = false; });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    // Another device may have saved while this page was away. Read the cloud before writing to it.
    dpad.resync();
    return;
  }
  if (flying()) pause();
  audio.sleep();
  dpad.flush();
});

if (params.has("debug")) {
  // A window for automated proof. It reads; it does not steer.
  window.perihelion = {
    get run() { return run; },
    get guide() { return guide; },
    get mode() { return mode; },
    get targetId() { return targetId; },
    get tale() { return tale; },
    get wake() { return fx.wake; },
    get kick() { return fx.kick; },
    get heat() { return lensHeat(); },
    get tightening() { return Boolean(run?.tightening); },
    get renderer() { return renderer; },
    save,
  };
  // `?debug&route=<id>` opens on that route alone. `?debug&from=<id>` starts the heist there.
  const named = (name) => ROUTES.findIndex((r) => r.id === params.get(name));
  // The demo edition stays the demo, debug link or not.
  const open = (i) => i >= 0 && i <= availableLast();
  if (open(named("route"))) start("practice", named("route"), true);
  else if (open(named("from"))) start("heist", named("from"), true);
}

requestAnimationFrame(frame);

function frame(now) {
  requestAnimationFrame(frame);
  const real = Math.min(0.05, clock ? (now - clock) / 1000 : STEP);
  clock = now;
  shellTime += real;
  watchFrame(real);
  pollPad();
  padMenus();
  if (mode === "run" && !contextLost) tickRun(real);
  else if (!contextLost && !reduced) camAngle += real * 0.18;
  if (mode === "open" && !contextLost && tickTale(real)) closeOpen();
  tap = false;
  tickFx(real);
  updateCamera(real);
  while (pendingPops.length) {
    const p = pendingPops.shift();
    pop(p.pos, p.text, p.kind);
  }
  renderer.draw(sceneNow(), canvas.clientWidth, canvas.clientHeight, Math.min(window.devicePixelRatio || 1, 2));
  paint(real);
  if (!readySent) {
    readySent = true;
    dpad.markReady();
    // The next animation frame lets this first draw reach the screen first.
    if (native) requestAnimationFrame(() => postNative(window, { type: "ready" }));
  }
  const heldBody = run && run.holding ? run.bodies.find((b) => b.id === run.holding && b.alive) : null;
  let pulseLevel = 0;
  if (heldBody?.kind === "pulsar") pulseLevel = fx.pulses[heldBody.id] ?? (heldBody.pulseOn ? 1 : 0);
  else if (run && run.phase === "play") {
    let bestD = Infinity;
    for (const b of run.bodies) {
      if (b.kind !== "pulsar" || !b.alive) continue;
      const d = len(sub(b.pos, run.comet.pos));
      if (d < bestD && d < 60) {
        bestD = d;
        pulseLevel = fx.pulses[b.id] ?? (b.pulseOn ? 1 : 0);
      }
    }
  }
  audio.frame({
    mode: !run ? "title" : mode === "pause" ? "pause" : run.phase === "dead" || run.phase === "dying" ? "dead" : "run",
    speed: run ? len(run.comet.vel) : 0,
    holding: Boolean(run && run.holding && run.phase === "play"),
    kind: heldBody ? heldBody.kind : null,
    pulse: pulseLevel,
    holdFrac: run && run.phase === "play" ? holdFraction(run) : 0,
    tighten: Boolean(run && run.tightening && run.phase === "play"),
    heat: cam.heat,
    combo: run ? run.combo : 0,
    danger: dangerNow(),
    lined: Boolean(run && mode === "run" && run.phase === "play" && wasLined),
    woke: Boolean(fx.woke),
    wake: fx.wake,
    hush: Boolean(run && run.phase === "banner" && finale() && !fx.woke),
  });
}

function tickRun(dt) {
  const fresh = tap || pad.fresh;
  if (run.phase === "act" || run.phase === "intro" || run.phase === "banner" || run.phase === "dying") run.phaseT += dt;
  if (run.phase === "act" && (run.phaseT > ACT_TIME || (fresh && run.phaseT > 0.5))) {
    run.phase = "intro";
    run.phaseT = 0;
  } else if (run.phase === "intro" && (run.phaseT > run.introTime || (fresh && run.phaseT > 0.45))) {
    run.phase = "play";
    // The press that skipped the card is not a hold on the sun. Nor is one still
    // down from the menu that chose this flight, or from the last route: let go first.
    if (fresh || holdDown()) swallow = true;
  }
  if (run.phase === "dying" && run.phaseT > 0.9) {
    run.phase = "dead";
    finishDeath();
  }
  if (run.phase === "banner") tickLanding(dt, fresh);
  if (run.phase !== "play") {
    guide = null;
    resumeHold = false;
    return;
  }
  if (resumeHold) {
    // Resumed during a hold: keep the comet poised on its tether until the player takes hold again.
    guide = slingGuide(run);
    const pressed = pointer.down || heldKey() || pad.hold;
    if (!pressed) swallow = false;
    if (!pressed || swallow) return;
    resumeHold = false;
  }
  const input = readInput();
  tickClock(dt);
  let guard = 0;
  while (acc >= STEP && guard < 8) {
    const beforePos = run.comet.pos.slice();
    eat(step(run, input, STEP));
    if (run.holding && fx.reelT > 0) {
      fx.reelVel = mul(sub(run.comet.pos, beforePos), 1 / STEP);
    }
    acc -= STEP;
    guard += 1;
    if (run.phase !== "play") break;
  }
  if (acc > STEP * 2) acc = 0;
  guide = slingGuide(run);
  const next = run.rings.find((r) => !r.taken);
  const lined = Boolean(guide && next && guide.taken.includes(next.id));
  if (lined && !wasLined) {
    audio.cue("lined");
    haptic("select");
  }
  wasLined = lined;
}

/** Feed real time to the fixed clock: held still for a hit-stop, slowed while a flourish is on. */
function tickClock(dt) {
  if (stopT > 0) {
    stopT = Math.max(0, stopT - dt);
    return;
  }
  slowT = Math.max(0, slowT - dt);
  timeScale += ((slowT > 0 ? slowTo : 1) - timeScale) * (1 - Math.exp(-dt * 16));
  acc += dt * (reduced ? 1 : timeScale);
}

/**
 * After the last ring the parcel flies on while the card comes up. On the
 * finale it flies into the cold sun, and the card waits for the ending.
 */
function tickLanding(dt, fresh) {
  tickClock(dt);
  let guard = 0;
  while (acc >= STEP && guard < 8) {
    eat(land(run, STEP));
    acc -= STEP;
    guard += 1;
  }
  if (acc > STEP * 2) acc = 0;
  if (!finale()) {
    if (run.phaseT > FLOURISH + BANNER) {
      advance();
      // Focus left during the banner, which blur does not pause. The next route waits on its card for the player.
      if (away) pause();
    }
    return;
  }
  if (!tale) {
    // Never strand the player if the coal somehow misses.
    if (run.phaseT > 14) advance();
    return;
  }
  if (tickTale(dt) || (fresh && tale.t > 1.4)) {
    tale = null;
    advance();
  }
}

/** True on the route that ends at a sun that has never burned. */
function finale() {
  return Boolean(run) && run.bodies.some((b) => b.wake);
}

/** Start telling lines in the corner, one at a time. */
function tell(lines, per, hold = 0.8) {
  tale = { lines, per, hold, t: 0, shown: -1 };
  ui.tale.replaceChildren(...lines.map((text) => Object.assign(document.createElement("p"), { textContent: text })));
}

/** Advance the lines. True once the last one has had its time. */
function tickTale(dt) {
  tale.t += dt;
  const at = Math.min(tale.lines.length - 1, Math.floor(tale.t / tale.per));
  if (at !== tale.shown) {
    tale.shown = at;
    [...ui.tale.children].forEach((el, i) => {
      el.classList.toggle("on", i <= at);
      el.classList.toggle("past", i < at);
    });
    ui.tale.children[at]?.scrollIntoView?.({ block: "nearest" });
    announce(tale.lines[at]);
  }
  return tale.t > tale.lines.length * tale.per + tale.hold;
}

function closeOpen() {
  if (mode !== "open") return;
  tale = null;
  mode = "title";
  save.story |= TOLD.open;
  persistSave();
}

function tightenPressed() {
  for (const code of TIGHTEN_CODES) if (keys.has(code)) return true;
  return pointer.right || pointer.touches.size >= 2 || pad.tighten;
}

function readInput() {
  const pressed = pointer.down || heldKey() || pad.hold;
  if (!pressed) swallow = false;
  const holding = pressed && !swallow;
  const tighten = holding && tightenPressed();
  const reachable = (id) => Boolean(id) && inHoldReach(run, run.bodies.find((b) => b.id === id));
  let id = null;
  if (run.holding) {
    id = run.holding;
  } else if (pad.aim && cam.eye) {
    const frame = basis(cam);
    const dir = add(mul(frame.r, pad.aim[0]), mul(frame.u, -pad.aim[1]));
    id = pickByDir(run.comet.pos, run.bodies, dir, 0.45, (b) => inHoldReach(run, b));
  } else if (stickToKeys && reachable(pickedId)) {
    id = pickedId;
  } else if (pointer.seen && (coarse ? pointer.down : (pointer.down || shellTime - pointer.movedAt < 1.5))) {
    id = pickOnScreen();
  }
  if (!run.holding && !reachable(id)) id = autoTarget(run, targetId);
  targetId = id;
  return { holding, targetId: id, tighten };
}

function toScreen(pos) {
  if (!cam.view) return null;
  const clip = mulMatPoint(cam.proj, mulMatPoint(cam.view, [pos[0], pos[1], pos[2], 1]));
  if (clip[3] <= 0.05) return null;
  return [
    (clip[0] / clip[3] * 0.5 + 0.5) * canvas.clientWidth,
    (1 - (clip[1] / clip[3] * 0.5 + 0.5)) * canvas.clientHeight,
  ];
}

function pickOnScreen() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const fov = viewFov(h > w, lensHeat());
  const pxScale = h / (2 * Math.tan(fov / 2));
  let best = null;
  let bestD = Infinity;
  for (const b of run.bodies) {
    if (!inHoldReach(run, b)) continue;
    const at = toScreen(b.pos);
    if (!at) continue;
    const d = Math.hypot(at[0] - pointer.x, at[1] - pointer.y);
    const camDist = cam.eye ? Math.max(2, len(sub(b.pos, cam.eye))) : 25;
    const limit = coarse
      ? (b.radius / camDist) * pxScale + 44
      : Math.max((b.radius / camDist) * pxScale + 28, Math.min(w, h) * 0.16);
    if (d < limit && d < bestD) {
      bestD = d;
      best = b.id;
    }
  }
  return best;
}

function pollPad() {
  let pads = [];
  try {
    pads = navigator.getGamepads ? navigator.getGamepads() : [];
  } catch {
    /* a frame without the gamepad permission */
  }
  let aim = null;
  let hold = false;
  let tighten = false;
  const now = { start: false, confirm: false, back: false, x: 0, y: 0 };
  const live = new Set();
  let used = null;
  for (const [slot, p] of [...pads].entries()) {
    if (!p || p.connected === false) continue;
    const name = `${p.index ?? slot}:${p.id ?? ""}`;
    live.add(name);
    if (p.vibrationActuator && ui.hapticsRow.hidden) ui.hapticsRow.hidden = false;
    const pressed = (i) => Boolean(p.buttons[i]?.pressed);
    if (pressed(9)) now.start = true;
    const lx = p.axes[0] || 0;
    const ly = p.axes[1] || 0;
    const rx = p.axes[2] || 0;
    const ry = p.axes[3] || 0;
    const stick = Math.hypot(rx, ry) > Math.hypot(lx, ly) ? [rx, ry] : [lx, ly];
    let x = stick[0];
    let y = stick[1];
    if (pressed(14)) x -= 1;
    if (pressed(15)) x += 1;
    if (pressed(12)) y -= 1;
    if (pressed(13)) y += 1;
    if (Math.hypot(x, y) > 0.35) aim = [x, y];
    if (Math.abs(x) > 0.6) now.x = Math.sign(x);
    if (Math.abs(y) > 0.6) now.y = Math.sign(y);
    if (pressed(0) || pressed(1) || pressed(6) || pressed(7)) hold = true;
    if (pressed(4) || pressed(5) || (p.buttons[6]?.value > 0.78 && (pressed(0) || pressed(7)))) tighten = true;
    if (pressed(0)) now.confirm = true;
    if (pressed(1)) now.back = true;
    if (Math.hypot(x, y) > 0.35 || [0, 1, 4, 5, 6, 7, 9].some(pressed)) used = name;
  }
  // The controller in use dropped out (battery, Bluetooth, cable). Mid-flight that would let go of the star, so pause.
  // Off a flight, the next heist route waits for the player instead. Another pad going idle or away interrupts nothing.
  if (pad.active && !live.has(pad.active)) {
    pause();
    away = true;
    pad.active = null;
  }
  if (used !== null) pad.active = used;
  pad.aim = aim;
  pad.fresh = hold && !pad.hold;
  pad.hold = hold;
  pad.tighten = tighten;
  pad.start = now.start && !pad.was.start;
  pad.confirm = now.confirm && !pad.was.confirm;
  pad.back = now.back && !pad.was.back;
  pad.dx = now.x !== (pad.was.x || 0) ? now.x : 0;
  pad.dy = now.y !== (pad.was.y || 0) ? now.y : 0;
  pad.was = now;
  if (pad.fresh || pad.start || pad.confirm || pad.back) away = false;
  // Any controller press wakes the sound a hidden page put to sleep. Start alone resumes a flight.
  if (hold || aim || now.start) audio.unlock();
}

/** A pad drives every menu the keyboard does. */
function padMenus() {
  if (mode === "open") {
    if (pad.fresh || pad.confirm || pad.back || pad.start) closeOpen();
    return;
  }
  if (pad.start) {
    if (mode === "pause") resume();
    else if (flying()) pause();
  }
  const items = menuItems();
  if (!items.length) return;
  const at = menuAt(items);
  const el = items[at];
  const box = openSheetBox();
  if (box && items.length === 1 && (pad.dy || pad.dx)) {
    setKeyNav(true);
    if (pad.dy) box.scrollTop += sheetStep(box, items, pad.dy < 0 ? "ArrowUp" : "ArrowDown");
  } else if (pad.dy) {
    setKeyNav(true);
    armMenu(items, at + pad.dy);
  } else if (pad.dx && el?.type === "range") {
    setKeyNav(true);
    nudge(el, pad.dx);
  } else if (pad.dx) {
    setKeyNav(true);
    armMenu(items, at + pad.dx);
  } else if (pad.confirm && menuReady() && el?.type !== "range") {
    const wasPaused = mode === "pause";
    el?.click();
    swallowResumePress(wasPaused);
  } else if (pad.back) {
    const wasPaused = mode === "pause";
    audio.cue("back");
    goBack();
    swallowResumePress(wasPaused);
  }
}

function cycle(dir) {
  const candidates = run.bodies.filter((b) => inHoldReach(run, b));
  if (!candidates.length) return;
  if (cam.view) {
    candidates.sort((a, b) => {
      const sa = toScreen(a.pos);
      const sb = toScreen(b.pos);
      return (sa ? sa[0] : 1e6) - (sb ? sb[0] : 1e6);
    });
  }
  stickToKeys = true;
  const at = candidates.findIndex((b) => b.id === (pickedId ?? targetId));
  pickedId = candidates[(Math.max(0, at) + dir + candidates.length) % candidates.length].id;
  audio.cue("move");
  haptic("select");
}

function panOf(pos) {
  if (!pos) return 0;
  const at = toScreen(pos);
  if (!at || !canvas.clientWidth) return 0;
  return clamp((at[0] / canvas.clientWidth) * 2 - 1, -0.7, 0.7);
}

function offsetPop(bodyPos, atPos, text, kind) {
  const sAt = toScreen(atPos);
  if (!sAt) return;
  const sBody = toScreen(bodyPos);
  if (!sBody) {
    popAt(sAt[0], sAt[1], text, kind);
    return;
  }
  let dx = sAt[0] - sBody[0];
  let dy = sAt[1] - sBody[1];
  const d = Math.hypot(dx, dy);
  if (d < 1) { dx = 0; dy = -1; }
  else { dx /= d; dy /= d; }
  popAt(sAt[0] + dx * 48, sAt[1] + dy * 48, text, kind);
}

function eat(events) {
  const audioEvents = [];
  for (const e of events) {
    if (e.type === "clear" && finale()) continue;
    const enriched = { ...e, pan: panOf(e.at || e.out || e.pos) };
    if (e.type === "release") enriched.lined = wasLined;
    audioEvents.push(enriched);
  }
  audio.play(audioEvents);
  for (const e of events) {
    if (e.type === "graze") {
      fx.shake = Math.max(fx.shake, 0.45);
      fx.flash = Math.max(fx.flash, 0.03);
      burst(e.at, [1, 0.55, 0.25], 18, 8);
      offsetPop(e.pos, e.at, `+${format(e.points)}`, "graze");
      haptic("light");
      grant(MARK.graze);
      chainMarks(e.combo);
    } else if (e.type === "sear") {
      fx.shake = Math.max(fx.shake, 0.8);
      fx.flash = Math.max(fx.flash, 0.1);
      burst(e.at, [1, 0.8, 0.5], 34, 12);
      offsetPop(e.pos, e.at, `Sear +${format(e.points)}`, "sear");
      haptic("heavy");
      // A sear lands: the world stops for a few frames, then comes back slow.
      hitStop(0.075);
      slow(0.32, 0.3);
      grant(MARK.sear);
      chainMarks(e.combo);
    } else if (e.type === "ring") {
      fx.shake = Math.max(fx.shake, 0.3);
      fx.flash = Math.max(fx.flash, 0.07);
      fx.ringFlash[e.id] = 1;
      ringBurst(e);
      pop(e.pos, `${e.fast ? "Fast " : ""}+${format(e.points)}`, "ring");
      const allTaken = run.rings.every((r) => r.taken);
      haptic(allTaken ? "success" : "medium");
      // The last ring of a route gets a long slow breath. The others get a blink.
      if (allTaken && !calm()) slow(0.2, 0.7);
      else slow(0.08, 0.2);
      if (e.fast) grant(MARK.fast);
      chainMarks(e.combo);
    } else if (e.type === "shard") {
      burst(e.pos, [0.85, 0.95, 1], 16, 7);
      pop(e.pos, `+${format(e.points)}`, "shard");
      haptic("light");
      if (run.shards >= 4) grant(MARK.glass);
      chainMarks(e.combo);
    } else if (e.type === "hold") {
      pickedId = null;
      stickToKeys = false;
      fx.reelT = 0.55;
      fx.reelVel = run.comet.vel.slice();
      if (!calm()) fx.kick = Math.max(fx.kick, 0.32);
      burst(run.comet.pos, [0.3, 0.9, 0.75], 6, 4);
      haptic("light");
    } else if (e.type === "release") {
      fx.reelT = 0;
      fx.reelVel = null;
      // Letting go throws the camera back off the comet for a moment.
      if (!calm()) fx.kick = 1;
    } else if (e.type === "door") {
      fx.flash = Math.max(fx.flash, reduced ? 0.06 : 0.2);
      fx.doorFlash[e.from] = 1;
      fx.doorFlash[e.to] = 1;
      burst(e.out, [0.8, 0.9, 0.95], 22, 9);
      haptic("medium");
      // The comet is somewhere else now. Cut to it; easing would drag the camera across the gap.
      cam.eye = null;
      const flat = Math.hypot(run.comet.vel[0], run.comet.vel[2]);
      if (flat > 0.5) cam.heading = [run.comet.vel[0] / flat, 0, run.comet.vel[2] / flat];
      pendingPops.push({ pos: e.out.slice(), text: `Through +${format(e.points)}`, kind: "ring" });
      // A body picked on the near side is behind the door now.
      pickedId = null;
      stickToKeys = false;
      targetId = null;
      grant(MARK.door);
      chainMarks(e.combo);
    } else if (e.type === "wake") {
      fx.flash = Math.max(fx.flash, reduced ? 0.1 : 0.55);
      fx.shake = Math.max(fx.shake, 1.1);
      fx.woke = true;
      burst(e.pos, [1, 0.86, 0.6], 110, 24);
      haptic("success");
      if (cam.eye) camAngle = Math.atan2(cam.eye[2] - e.pos[2], cam.eye[0] - e.pos[0]);
      tell(STORY.end, END_LINE, END_HOLD);
      audio.route(run.route.index, MORNING);
      save.story |= TOLD.end;
      grant(MARK.kindle, false);
      persistSave();
    } else if (e.type === "death") {
      fx.shake = 1.3;
      fx.flash = Math.max(fx.flash, reduced ? 0.08 : 0.3);
      burst(e.pos, e.death === "hole" ? [1, 0.3, 0.1] : [1, 0.7, 0.35], 90, 15);
      haptic("error");
      // The run is over at impact, scorch, or drift. Keep its score and mark
      // now, so leaving during the dying beat loses nothing.
      finishDeath();
    } else if (e.type === "clear") {
      fx.flash = Math.max(fx.flash, reduced ? 0.05 : 0.14);
      burst(e.pos, [0.9, 0.75, 0.4], 40, 10);
      grant(MARK.clear, false);
      save.cleared |= 1 << run.route.index;
      run.record = recordRoute(save, run.route.id, run.score - run.startScore, run.time);
      tally();
      // The score and time are final at the last ring. Keep the flight's result
      // now, so leaving during the landing or the ending loses nothing.
      if (heistGoesOn()) persistSave();
      else settle();
      if (!params.has("debug")) postNative(window, { type: "review", event: "clear" });
    }
  }
}

function chainMarks(combo) {
  if (combo >= 5) grant(MARK.chain);
  if (combo >= 6) grant(MARK.horizon);
}

/** Fold the finished (or failed) route into the heist's running totals. */
function tally() {
  if (!heist || run.tallied) return;
  run.tallied = true;
  heist.time += run.time;
  heist.grazes += run.stats.grazes;
  heist.sears += run.stats.sears;
  heist.chain = Math.max(heist.chain, run.stats.chain);
}

function heistGoesOn() {
  return run.mode === "heist" && heistContinues(edition.edition, run.route.index, ROUTES.length, edition.freeLast);
}

/** Save what a delivered flight earned, once: at its last ring, or when the card comes up. */
function settle() {
  if (run.settled) return;
  run.settled = true;
  // "The whole heist" means from the first route, not from a debug link part way in.
  const fullHeist = run.mode === "heist" && heist && heist.from === 0 && run.route.index === ROUTES.length - 1;
  if (fullHeist) {
    grant(MARK.heist, false);
    if (!save.bestTime || heist.time < save.bestTime) {
      run.newFastest = Boolean(save.bestTime);
      save.bestTime = heist.time;
    }
  }
  rememberBest(fullHeist);
}

function advance() {
  if (heistGoesOn()) {
    const next = makeState(ROUTES[run.route.index + 1], "heist");
    next.score = run.score;
    next.combo = run.combo;
    next.comboT = run.comboT;
    next.shards = run.shards;
    enter(next);
    return;
  }
  const freeEnded = edition.edition === "free" && run.route.index >= availableLast();
  const demoEnded = edition.edition === "demo" && run.mode === "heist";
  if ((freeEnded || demoEnded) && run.route.index < ROUTES.length - 1) {
    run.phase = edition.edition;
    settle();
    if (freeEnded && !params.has("debug")) postNative(window, { type: "review", event: "victory" });
    return;
  }
  run.phase = "victory";
  settle();
  flushToasts();
  if (!params.has("debug")) postNative(window, { type: "review", event: "victory" });
}

async function openFull() {
  if (native) {
    if (edition.unlocked || edition.purchasing) return;
    edition.purchasing = true;
    paintStore();
    armedMenu = "";
    postNative(window, { type: "purchase" });
    return;
  }
  const outcome = await dpad.openFull();
  if (outcome === "fallback") ui.fallback.hidden = false;
}

/** Save what a failed flight earned, once: at death, or when the death card comes up. */
function finishDeath() {
  if (run.settled) return;
  run.settled = true;
  if (run.death === "cold") grant(MARK.cold, false);
  if (run.death === "hole") grant(MARK.hole, false);
  tally();
  rememberBest();
}

/** Put a fresh route state on screen. Used by a new flight and by the next leg of a heist. */
function enter(state) {
  if (ui.card) ui.card.scrollTop = 0;
  state.startScore = state.score;
  run = state;
  guide = null;
  wasLined = false;
  targetId = null;
  pickedId = null;
  stickToKeys = false;
  resumeHold = false;
  acc = 0;
  timeScale = 1;
  slowT = 0;
  stopT = 0;
  fx.kick = 0;
  cam.eye = null;
  fx.fade = 1;
  fx.grey = 0;
  fx.ringFlash = {};
  fx.ringOpen = {};
  fx.doorFlash = {};
  fx.doorOpen = {};
  fx.wake = 0;
  fx.woke = false;
  fx.pulses = {};
  fx.holdFraming = 0;
  fx.reelT = 0;
  fx.reelVel = null;
  tale = null;
  tap = false;
  // The first time through a route its line gets time to be read.
  state.introTime = save.cleared & (1 << state.route.index) ? INTRO : INTRO_NEW;
  // An act opens on its own card. The first act's shows once a sitting, since a heist restarts often.
  const act = actOf(state.route.index);
  if (state.mode === "heist" && ACTS[act].from === state.route.index && debugStory !== false && (act > 0 || !actShown)) {
    state.phase = "act";
    if (act === 0) actShown = true;
  }
  painted.delete(ui.pips);
  ui.pips.replaceChildren(...state.rings.map(() => document.createElement("i")));
  audio.route(state.route.index, act);
  if (state.phase === "act") audio.cue("act");
  else if (state.bodies.some((b) => b.wake)) audio.cue("finale");
}

function start(nextMode, index, silent = false) {
  // Unlock sound on the player gesture, even if the flight must wait.
  if (!silent) audio.unlock();
  if (contextLost) {
    pendingStart = { mode, sheet, run, args: [nextMode, index, true] };
    return;
  }
  if (!renderer.ok) {
    ui.fail.hidden = false;
    return;
  }
  unlockOffer = false;
  heist = nextMode === "heist" ? { from: index, time: 0, grazes: 0, sears: 0, chain: 0 } : null;
  mode = "run";
  sheet = "";
  fx.sparks = [];
  shownScore = 0;
  lastCombo = "";
  ui.pops.replaceChildren();
  enter(makeState(ROUTES[index], nextMode));
}

function pause() {
  if (!flying()) return;
  pausedPhase = run.phase;
  mode = "pause";
  keys.clear();
  pointer.down = false;
  pointer.right = false;
  pointer.touches.clear();
}

function resume() {
  if (mode !== "pause" || !run || contextLost || !renderer.ok) return;
  mode = "run";
  run.phase = pausedPhase;
  if (pausedPhase === "play" && run.holding) {
    resumeHold = true;
    swallow = false;
  }
}

/**
 * Call after a menu press. A hold button (A, B, Space) that chose Resume is
 * not the player taking hold: it must let go first, or it grabs a star, or
 * ends the resume tether the moment it lifts. Start and Escape are not holds.
 */
function swallowResumePress(wasPaused) {
  // Back on a route card, the press is kept too: it must lift before the flight starts.
  if (!wasPaused || !flying()) return false;
  swallow = true;
  return true;
}

function showTitle() {
  pendingStart = null;
  unlockOffer = false;
  mode = "title";
  sheet = "";
  run = null;
  guide = null;
  resumeHold = false;
  cam.eye = null;
  fx.grey = 0;
  fx.fade = Math.max(fx.fade, 0.6);
  audio.route(0, save.story & TOLD.end ? MORNING : 0);
  paintTitle();
  buildRoutes();
  buildMarks();
  noteRoute(-1);
  paintBest();
}

function paintTitle() {
  const flyText = edition.edition === "demo" ? "Fly the demo" : "Fly the heist";
  setText(ui.fly, flyText);
  setText(ui.openFly, flyText);
  setText(ui.lede, edition.edition === "demo"
    ? "Two routes. Hold a star, and leave when the spear crosses the ring."
    : "Hold a star to bend around it. Release when the spear crosses the ring.");
}

function paintStore() {
  if (!native) return;
  const label = `Unlock the heist${edition.price ? `, ${edition.price}` : ""}`;
  setText(ui.full, label);
  setText(ui.unlock, label);
  ui.unlock.hidden = edition.unlocked;
  ui.full.disabled = edition.purchasing;
  ui.unlock.disabled = edition.purchasing;
  ui.restore.disabled = edition.purchasing;
  ui.fallback.hidden = true;
}

let storeNoteTimer = 0;
function showStoreNote(line) {
  setText(ui.storeNote, line);
  ui.storeNote.hidden = false;
  announce(line, true);
  clearTimeout(storeNoteTimer);
  storeNoteTimer = setTimeout(() => { ui.storeNote.hidden = true; }, 4000);
}

function offerUnlock(routeIndex = -1) {
  unlockOpener = routeIndex;
  unlockOffer = true;
  sheet = "";
  armedMenu = "";
}

function paintUnlock() {
  const left = Math.max(0, ROUTES.length - edition.freeLast - 1);
  setText(ui.cardTitle, "The first light");
  setText(ui.cardLine, `Act One is yours. ${capital(WORDS[left] ?? String(left))} ${left === 1 ? "route is" : "routes are"} still out there.`);
  setText(ui.again, "Fly again");
  ui.nextRoute.hidden = true;
  ui.again.hidden = false;
  ui.back.hidden = false;
  ui.full.hidden = false;
  ui.fallback.hidden = true;
  paintStore();
}

function openSheet(next) {
  pendingStart = null;
  sheet = next;
  if (next === "marks") buildMarks();
}

function applyQuality() {
  const pinned = params.get("q");
  const named = QUALITY.findIndex((q) => q.name === pinned);
  if (named >= 0) tier = named;
  else if (save.quality === "full") tier = 0;
  else if (save.quality === "light") tier = 2;
  else tier = coarse ? 1 : 0;
  slowFrames = 0;
  renderer.setQuality(QUALITY[tier]);
  setText(ui.quality, `Picture: ${save.quality}`);
}

/** Watch for a turned phone and, on auto, for a GPU that cannot keep up. */
function watchFrame(dt) {
  const tall = tallFrame();
  if (tall !== wasTall) {
    const turned = wasTall !== undefined;
    wasTall = tall;
    cam.eye = null;
    if (turned && flying()) pause();
  }
  frameMs += (dt * 1000 - frameMs) * 0.05;
  if (save.quality !== "auto" || params.has("q") || document.hidden) return;
  slowFrames = frameMs > 24 ? slowFrames + 1 : 0;
  if (slowFrames > 150 && tier < QUALITY.length - 1) {
    tier += 1;
    slowFrames = 0;
    frameMs = 16;
    renderer.setQuality(QUALITY[tier]);
  }
}

function tallFrame() {
  return canvas.clientHeight > canvas.clientWidth;
}

function phoneLandscape() {
  return !tallFrame() && canvas.clientHeight > 0 && canvas.clientHeight < 520;
}

function titlePose(picture) {
  const comet = picture.comet;
  if (tallFrame()) return { eye: [8, 22, 98], target: [8, -8, 12], up: [0, 1, 0] };
  if (phoneLandscape()) {
    return { eye: [comet[0] + 26, comet[1] + 8, comet[2] + 30], target: [-5, 0, 12], up: [0, 1, 0] };
  }
  return { eye: [comet[0] + 24, comet[1] + 9, comet[2] + 28], target: [2, 0, 10], up: [0, 1, 0] };
}

function framedPose(pose) {
  const frame = basis(pose);
  if (tallFrame()) {
    const back = sub(pose.eye, pose.target);
    const held = mode === "run" && run?.holding
      ? run.bodies.find((b) => b.id === run.holding && b.alive)
      : null;
    if (held) {
      const mid = mul(add(run.comet.pos, held.pos), 0.5);
      return {
        eye: add(add(mid, mul(back, 2.05)), mul(frame.u, 6)),
        target: add(add(mid, mul(frame.u, -1.2)), mul(frame.r, 2.4)),
        up: pose.up,
      };
    }
    return {
      eye: add(add(pose.target, mul(back, 1.45)), mul(frame.u, 2.2)),
      target: add(pose.target, mul(frame.u, -2.6)),
      up: pose.up,
    };
  }
  if (phoneLandscape() && mode === "run") {
    return { eye: pose.eye, target: add(pose.target, mul(frame.r, -5)), up: pose.up };
  }
  return pose;
}

function wantedPose(dt) {
  if (!run) return titlePose(titleScene(reduced ? 0 : shellTime));
  const lit = run.bodies.find((b) => b.woke);
  if (lit) {
    // The sun has taken. Pull back and go round it, so the whole machine is in the picture.
    // Under reduced motion it is one fixed wide shot: no orbit, no pull.
    if (!reduced) camAngle += dt * 0.11;
    const ease = reduced ? 1 : fx.wake * fx.wake * (3 - 2 * fx.wake);
    return framedPose(orbitPose(lit.pos, camAngle, (tallFrame() ? 58 : 48) + 30 * ease));
  }
  if (run.phase === "dead" || run.phase === "victory" || run.phase === "demo" || run.phase === "free") {
    if (!reduced) camAngle += dt * 0.6;
    return framedPose(orbitPose(run.comet.pos, camAngle, tallFrame() ? 34 : 26));
  }
  let chaseVel = run.comet.vel;
  if (run.holding && fx.reelT > 0 && fx.reelVel) {
    const blend = clamp(fx.reelT / 0.55, 0, 1);
    chaseVel = add(mul(run.comet.vel, 1 - blend * 0.65), mul(fx.reelVel, blend * 0.65));
  }
  let holdOpts = null;
  if (!reduced && fx.holdFraming > 0.01 && run.phase === "play") {
    let lookAt = null;
    if (guide?.doors?.length) {
      lookAt = run.doors.find((d) => d.id === guide.doors[0])?.pos || null;
    }
    if (!lookAt) {
      const nextRing = run.rings.find((r) => !r.taken);
      if (nextRing && len(sub(nextRing.pos, run.comet.pos)) < 85) lookAt = nextRing.pos;
      else if (guide?.arc?.length) lookAt = guide.arc[guide.arc.length - 1];
    }
    if (lookAt) {
      holdOpts = { lookAt, lookWeight: 0.28 * fx.holdFraming, axis: run.axis, lift: 2.0 * fx.holdFraming };
    }
  }
  const pose = chasePose(run.comet.pos, chaseVel, cam.heading, holdOpts);
  cam.heading = pose.heading;
  return framedPose(pose);
}

function updateCamera(dt) {
  const want = wantedPose(mode === "pause" ? 0 : dt);
  if (!cam.eye) {
    cam.eye = want.eye.slice();
    cam.target = want.target.slice();
    if (run && (run.phase === "intro" || run.phase === "act") && !reduced) {
      // Each route opens wide and falls in behind the comet.
      const back = norm(sub(want.eye, want.target));
      cam.eye = add(add(want.eye, mul(back, 20)), [0, 12, 0]);
    }
  }
  const settle = !run ? 5.2 : run.phase === "act" ? 0.3 : run.phase === "intro" ? 3.2 : run.bodies.some((b) => b.woke) ? 1.6 : 5.2;
  const k = reduced ? 1 : 1 - Math.exp(-dt * settle);
  cam.eye = cam.eye.map((n, i) => n + (want.eye[i] - n) * k);
  cam.target = cam.target.map((n, i) => n + (want.target[i] - n) * k);

  const speed = run && mode !== "title"
    ? Math.max(len(run.comet.vel), run.holding && fx.reelT > 0 && fx.reelVel ? Math.min(len(fx.reelVel), 42) : 0)
    : 5;
  const heat = run && run.phase !== "dead" ? Math.min(1, speed / 46 + (run.tightening ? 0.2 : 0)) : 0.12;
  cam.heat += (heat - cam.heat) * (1 - Math.exp(-dt * 4));

  // Bank into the bend.
  let bank = 0;
  const flat = { eye: cam.eye, target: cam.target, up: [0, 1, 0] };
  const frame = basis(flat);
  if (!reduced && mode === "run" && run.holding && run.phase === "play") {
    const held = run.bodies.find((b) => b.id === run.holding);
    if (held) bank = clamp(dot(norm(sub(held.pos, run.comet.pos)), frame.r), -1, 1) * 0.15;
  }
  cam.roll += (bank - cam.roll) * (1 - Math.exp(-dt * 3));
  cam.up = norm(add(mul([0, 1, 0], Math.cos(cam.roll)), mul(frame.r, Math.sin(cam.roll))));

  const w = canvas.clientWidth;
  const h = Math.max(1, canvas.clientHeight);
  // The same eye and lens the renderer uses, so a pick on screen lands where the picture is.
  cam.view = viewMatrix(kicked(cam.eye), cam.target, cam.up);
  cam.proj = perspective(viewFov(h > w, lensHeat()), w / h, 0.08, 600);
}

/** The feel effects stand down for reduced motion and for the camera shake setting. */
function calm() {
  return reduced || !save.shake;
}

/**
 * The release kick: the eye is thrown back along its own line, and the heat
 * the renderer sees jumps, which opens the lens and flares the comet.
 */
function kicked(eye) {
  if (fx.kick < 0.01) return eye;
  return add(eye, mul(norm(sub(cam.eye, cam.target)), fx.kick * 2.4));
}

function lensHeat() {
  return Math.min(1.2, cam.heat + fx.kick * 0.22);
}

function shaken(eye) {
  const out = kicked(eye);
  if (calm() || fx.shake < 0.02) return out;
  const s = fx.shake * 0.55;
  return [
    out[0] + Math.sin(shellTime * 47) * s,
    out[1] + Math.cos(shellTime * 39) * s * 0.6,
    out[2] + Math.sin(shellTime * 31) * s,
  ];
}

function dangerNow() {
  if (!run || run.phase !== "play") return 0;
  const left = scorchLeft(run);
  return left < 4 ? clamp(1 - left / 4, 0, 1) : 0;
}

function sceneNow() {
  const shared = {
    eye: shaken(cam.eye),
    target: cam.target,
    up: cam.up,
    heat: lensHeat(),
    reduced,
    time: shellTime,
    pulses: fx.pulses,
    ringFlash: fx.ringFlash,
    doorFlash: fx.doorFlash,
    doorOpen: fx.doorOpen,
    holdFrac: run && run.phase === "play" ? holdFraction(run) : 0,
    noTarget: Boolean(run && run.phase === "play" && !run.holding && !targetId),
    wake: fx.wake,
    sparks: fx.sparks,
    post: {
      flash: fx.flash,
      fade: fx.fade,
      grey: fx.grey,
      danger: dangerNow() * (reduced ? 0.85 : 0.75 + 0.25 * Math.sin(shellTime * 9)),
      exposure: mode === "pause" ? 0.5 : 1,
    },
  };
  if (!run) {
    const picture = titleScene(reduced ? 0 : shellTime);
    const stand = {
      route: ROUTES[0],
      bodies: picture.bodies,
      rings: picture.rings,
      comet: { pos: picture.comet, vel: picture.vel },
      trail: picture.trail,
      holding: null,
      axis: [0, 1, 0],
    };
    return buildScene(stand, { ...shared, guide: null, targetId: null, hideComet: false, afterKindling: Boolean(save.story & TOLD.end) });
  }
  return buildScene({ ...run, rings: ringsNow() }, {
    ...shared,
    guide,
    targetId: run.phase === "play" ? targetId : null,
    hideComet: run.phase === "dying" || run.phase === "dead" || Boolean(fx.woke),
  });
}

/**
 * A spent ring makes way for the camera. The camera follows the comet through
 * each ring a moment after it, and the hoop would cross the lens and hide the
 * comet just as the next hold lines up. So while a taken ring stands between
 * the eye and the comet it swells outward and then is not drawn. Seen from
 * anywhere else it is at rest. Only the picture changes; the sim never knows.
 */
function tickRings(dt) {
  if (!run || !cam.eye || mode !== "run") return;
  if (run.phase !== "play" && !(run.phase === "banner" && !fx.woke)) return;
  for (const r of run.rings) {
    if (!r.taken) continue;
    const side = (p) => dot(sub(p, r.pos), r.normal);
    const between = side(cam.eye) * side(run.comet.pos) < 0 && len(sub(cam.eye, r.pos)) < 60;
    const now = fx.ringOpen[r.id] || 0;
    fx.ringOpen[r.id] = now + ((between ? 1 : 0) - now) * (1 - Math.exp(-dt * 6));
  }
}

function tickDoors(dt) {
  if (!run || !cam.eye || mode !== "run" || !run.doors?.length) return;
  if (run.phase !== "play" && !(run.phase === "banner" && !fx.woke)) return;
  for (const d of run.doors) {
    const side = (p) => dot(sub(p, d.pos), d.axis);
    const between = side(cam.eye) * side(run.comet.pos) < 0 && len(sub(cam.eye, d.pos)) < 50;
    const now = fx.doorOpen[d.id] || 0;
    fx.doorOpen[d.id] = now + ((between ? 1 : 0) - now) * (1 - Math.exp(-dt * 8));
  }
}

function ringsNow() {
  const out = [];
  for (const r of run.rings) {
    const open = (r.taken && fx.ringOpen[r.id]) || 0;
    if (open > 0.96) continue;
    out.push(open > 0.004 ? { ...r, radius: r.radius * (1 + RING_OPEN * open) } : r);
  }
  return out;
}

function slow(scale, seconds) {
  if (reduced) return;
  slowTo = scale;
  slowT = seconds;
}

function hitStop(seconds) {
  if (calm()) return;
  stopT = Math.max(stopT, seconds);
}

function burst(pos, color, n, speed) {
  for (let i = 0; i < n; i++) {
    const d = norm([Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5]);
    fx.sparks.push({ pos: pos.slice(), vel: mul(d, speed * (0.35 + Math.random())), life: 1, fade: 1.3, color, size: 3.4 });
  }
}

/** A ring throws its light outward from the rim. */
function ringBurst(e) {
  const ring = run.rings.find((r) => r.id === e.id);
  if (!ring) return;
  const helper = Math.abs(e.normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const x = norm(cross(helper, e.normal));
  const y = cross(e.normal, x);
  for (let i = 0; i < 44; i++) {
    const a = (i / 44) * Math.PI * 2;
    const out = add(mul(x, Math.cos(a)), mul(y, Math.sin(a)));
    fx.sparks.push({
      pos: add(ring.pos, mul(out, ring.radius)),
      vel: add(mul(out, 5 + Math.random() * 6), mul(e.normal, (Math.random() - 0.5) * 4)),
      life: 1,
      fade: 1.1,
      color: [0.3, 0.95, 0.8],
      size: 3.6,
    });
  }
}

function tickFx(dt) {
  fx.shake *= Math.exp(-dt * 5);
  fx.kick *= Math.exp(-dt * 7);
  fx.flash *= Math.exp(-dt * 7);
  fx.fade = Math.max(0, fx.fade - dt / 0.45);
  const dead = run && (run.phase === "dead" || run.phase === "dying");
  fx.grey += ((dead ? 0.6 : 0) - fx.grey) * (1 - Math.exp(-dt * 3));
  for (const id of Object.keys(fx.ringFlash)) {
    fx.ringFlash[id] = Math.max(0, fx.ringFlash[id] - dt * 1.8);
  }
  for (const id of Object.keys(fx.doorFlash)) {
    fx.doorFlash[id] = Math.max(0, fx.doorFlash[id] - dt * 1.5);
  }
  tickRings(dt);
  tickDoors(dt);
  const wantHoldFrame = Boolean(run && mode === "run" && run.phase === "play" && run.holding);
  fx.holdFraming += ((wantHoldFrame ? 1 : 0) - fx.holdFraming) * (1 - Math.exp(-dt * 6));
  if (fx.reelT > 0 && mode !== "pause") {
    fx.reelT = Math.max(0, fx.reelT - dt);
    if (fx.reelT === 0) fx.reelVel = null;
  }
  if (fx.woke && mode !== "pause") fx.wake = Math.min(1, fx.wake + dt / 7);
  if (run) {
    for (const b of run.bodies) {
      if (b.kind !== "pulsar") continue;
      const want = b.pulseOn ? 1 : 0;
      const now = fx.pulses[b.id] ?? want;
      fx.pulses[b.id] = now + (want - now) * (1 - Math.exp(-dt * 9));
    }
  }
  if (mode === "run" && run.phase === "play" && !reduced) {
    // The comet sheds as it flies. Faster and hotter means more.
    fx.shed += dt * (14 + cam.heat * 50);
    while (fx.shed >= 1) {
      fx.shed -= 1;
      const jitter = [Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5];
      fx.sparks.push({
        pos: add(run.comet.pos, mul(jitter, 0.5)),
        vel: add(mul(run.comet.vel, 0.25), mul(jitter, 2.4)),
        life: 0.9,
        fade: 1.5,
        color: [1, 0.66, 0.36],
        size: 2.2,
      });
    }
  }
  const moving = mode !== "pause";
  if (moving) {
    for (const s of fx.sparks) {
      s.pos = add(s.pos, mul(s.vel, dt));
      s.life -= dt * s.fade;
    }
    fx.sparks = fx.sparks.filter((s) => s.life > 0);
  }
  if (fx.sparks.length > 420) fx.sparks.splice(0, fx.sparks.length - 420);
  if (toastT > 0) {
    toastT -= dt;
    if (toastT <= 0) ui.toast.classList.remove("show");
  }
}

function pop(pos, text, kind) {
  const at = toScreen(pos);
  if (at) popAt(at[0], at[1], text, kind);
}

function popAt(x, y, text, kind) {
  const at = [x, y];
  const el = document.createElement("span");
  el.className = `pop ${kind}`;
  el.textContent = text;
  el.style.left = `${clamp(at[0], 40, canvas.clientWidth - 40)}px`;
  el.style.top = `${clamp(at[1], 70, canvas.clientHeight - 40)}px`;
  ui.pops.append(el);
  while (ui.pops.childElementCount > 8) ui.pops.firstElementChild.remove();
  setTimeout(() => el.remove(), 950);
}

function showToast(mark) {
  const line = mark.earned || mark.line;
  const note = `Mark earned: ${mark.name}. ${line}`;
  ui.toast.replaceChildren(
    Object.assign(document.createElement("b"), { textContent: mark.name }),
    line,
  );
  ui.toast.classList.add("show");
  pendingToastLive = note;
  announce(note, true);
  toastT = 3.2;
  audio.cue("mark");
  haptic("success");
}

function flushToasts() {
  if (toastT > 0 || !queuedToasts.length) return;
  const mark = queuedToasts.shift();
  showToast(mark);
}

function grant(bit, saveNow = true) {
  if (saveNow) {
    if (!store.grant(bit)) return;
    dpad.saveCloud(JSON.stringify(save));
  } else {
    if (save.trophies & bit) return;
    save.trophies |= bit;
  }
  dpad.syncMarks(save.trophies);
  const mark = MARKS.find((m) => m.bit === bit);
  if (!mark) return;
  if (run && (run.phase === "dying" || (finale() && (run.phase === "banner" || tale)))) {
    queuedToasts.push(mark);
    return;
  }
  showToast(mark);
}

function paint(dt) {
  const titleOn = mode === "title" && !sheet && !unlockOffer;
  const marksOn = mode === "title" && sheet === "marks";
  const settingsOn = mode === "title" && sheet === "settings";
  // The banner card waits a beat for the last ring. On the finale it waits for the ending.
  const landing = mode === "run" && run.phase === "banner" && (run.phaseT < FLOURISH || finale());
  const cardOn = unlockOffer || (mode === "run" && run.phase !== "play" && run.phase !== "dying" && !landing);
  const pauseOn = mode === "pause";
  const hudOn = mode === "run" && (run.phase === "play" || run.phase === "dying");
  const taleOn = Boolean(tale) && (mode === "open" || mode === "run");
  ui.title.hidden = !titleOn;
  ui.marks.hidden = !marksOn;
  ui.settings.hidden = !settingsOn;
  ui.card.hidden = !cardOn;
  const cardDialog = unlockOffer || cardMenu();
  if (cardDialog) {
    if (ui.card.getAttribute("role") !== "dialog") {
      ui.card.setAttribute("role", "dialog");
      ui.card.setAttribute("aria-modal", "true");
      ui.card.setAttribute("aria-describedby", "card-line card-stats card-score");
    }
  } else if (ui.card.hasAttribute("role")) {
    ui.card.removeAttribute("role");
    ui.card.removeAttribute("aria-modal");
    ui.card.removeAttribute("aria-describedby");
  }
  ui.pause.hidden = !pauseOn;
  ui.resume.disabled = contextLost || !renderer.ok;
  ui.hud.hidden = !hudOn;
  ui.tale.hidden = !taleOn;
  const taleTab = taleOn && ui.tale.scrollHeight > ui.tale.clientHeight + 1 ? 0 : -1;
  if (ui.tale.tabIndex !== taleTab) ui.tale.tabIndex = taleTab;
  ui.openFly.hidden = mode !== "open";
  ui.scrim.hidden = hudOn || landing || mode === "open";
  if (hudOn) paintHud(dt);
  else {
    lastUrgentHint = "";
    if (!anchorPos) ui.toast.style.removeProperty("--hint-clear");
  }
  if (toastT <= 0 && queuedToasts.length && (!run || (run.phase !== "banner" && run.phase !== "dying"))) flushToasts();
  if (unlockOffer) {
    paintUnlock();
    setText(ui.cardStats, "");
    setText(ui.cardScore, "");
    announceCard(`${ui.cardTitle.textContent}. ${ui.cardLine.textContent}`, true);
  } else if (cardOn) paintCard();
  else lastCardLive = "";
  pendingToastLive = "";
  const menuKind = unlockOffer ? "unlock" : titleOn ? "title" : marksOn ? "marks" : settingsOn ? "settings" : pauseOn ? "pause" : cardMenu() ? run.phase : "";
  if (menuKind !== armedMenu) {
    const was = armedMenu;
    armedMenu = menuKind;
    menuShownAt = shellTime;
    if (menuKind) {
      // The title comes back at its heading, not where it was left scrolled. Arming then scrolls only if returning to a lower opener.
      if (menuKind === "title") ui.title.scrollTop = 0;
      const items = menuItems();
      armMenu(items, menuStart(items, menuKind, was), true);
      // Sheets and modal dialogs open at their heading, even when taller than the screen and arming focused an action below it.
      const box = openSheetBox() || (cardDialog ? ui.card : pauseOn ? ui.pause : null);
      if (box) box.scrollTop = 0;
    }
    else for (const el of document.querySelectorAll(".is-armed")) el.classList.remove("is-armed");
  }
}

function paintHud(dt) {
  const total = availableLast() + 1;
  setText(ui.route, `${run.route.name}, ${run.route.index + 1} of ${total}`);
  shownScore += (run.score - shownScore) * (1 - Math.exp(-dt * 12));
  if (Math.abs(run.score - shownScore) < 1) shownScore = run.score;
  setText(ui.score, format(shownScore));
  const hintText = resumeHold
    ? "Hold to keep the tether."
    : !save.hints
      ? ""
      : run.hint || (run.phase === "play" && run.time < 4.2 ? run.route.blurb : "");
  setText(ui.hint, hintText);
  if (!anchorPos) {
    if (hintText) {
      const hr = ui.hint.getBoundingClientRect();
      if (hr.height > 0) ui.toast.style.setProperty("--hint-clear", `${Math.ceil(window.innerHeight - hr.top + 8)}px`);
    } else {
      ui.toast.style.removeProperty("--hint-clear");
    }
  }
  const urgentHint = resumeHold || hintText.startsWith("Leave, or ") ? hintText : "";
  if (urgentHint !== lastUrgentHint) {
    lastUrgentHint = urgentHint;
    if (urgentHint) announce(urgentHint, true);
  }
  const got = run.rings.map((r) => (r.taken ? "1" : "0")).join("");
  if (painted.get(ui.pips) !== got) {
    painted.set(ui.pips, got);
    run.rings.forEach((r, i) => ui.pips.children[i]?.classList.toggle("got", r.taken));
    const taken = run.rings.filter((r) => r.taken).length;
    setText(ui.ringsStatus, `${taken} of ${run.rings.length} ${run.rings.length === 1 ? "ring" : "rings"}`);
  }
  const chained = run.combo >= 2;
  ui.chain.classList.toggle("show", chained);
  if (chained) {
    setText(ui.chainX, `×${run.combo}`);
    ui.chainBar.style.transform = `scaleX(${clamp(run.comboT / COMBO_TIME, 0, 1).toFixed(3)})`;
  }
  const word = chained ? run.comboName : "";
  if (word !== lastCombo) {
    lastCombo = word;
    if (word) {
      setText(ui.combo, word);
      comboShowT = 0.95;
    } else {
      comboShowT = 0;
    }
  }
  if (comboShowT > 0) comboShowT = Math.max(0, comboShowT - dt);
  const showCombo = Boolean(word) && comboShowT > 0;
  ui.combo.classList.toggle("show", showCombo);
  ui.combo.setAttribute("aria-hidden", String(!showCombo));
}

function seconds(t) {
  if (t >= 60) return `${Math.floor(t / 60)} min ${Math.floor(t % 60)} s`;
  return `${t.toFixed(1)} s`;
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

function flightLine(time, stats) {
  const parts = [seconds(time)];
  if (stats.grazes) parts.push(plural(stats.grazes, "graze", "grazes"));
  if (stats.sears) parts.push(plural(stats.sears, "sear", "sears"));
  if (stats.chain >= 2) parts.push(`chain of ${stats.chain}`);
  return parts.join(" · ");
}

function recordLine(route) {
  const rec = save.routes[route.id];
  return rec ? `Best ${format(rec.score)} in ${seconds(rec.time)}` : "";
}

function announceCard(text, modal = false) {
  if (text === lastCardLive) return;
  lastCardLive = text;
  if (modal && document.hasFocus()) {
    if (pendingToastLive) announce(pendingToastLive, true);
    pendingToastLive = "";
    return;
  }
  const note = pendingToastLive ? `${text} ${pendingToastLive}` : text;
  pendingToastLive = "";
  announce(note);
}

function paintCard() {
  ui.full.hidden = true;
  ui.nextRoute.hidden = true;
  if (run.phase === "act") {
    const act = ACTS[actOf(run.route.index)];
    setText(ui.cardTitle, act.name);
    setText(ui.cardLine, act.line);
    setText(ui.cardStats, "");
    setText(ui.cardScore, run.score ? format(run.score) : "");
    announceCard(`${act.name}. ${act.line}`);
    ui.again.hidden = true;
    ui.back.hidden = true;
    ui.fallback.hidden = true;
    return;
  }
  if (run.phase === "intro") {
    setText(ui.cardTitle, run.route.name);
    setText(ui.cardLine, run.route.line);
    setText(ui.cardStats, "");
    setText(ui.cardScore, run.score ? format(run.score) : recordLine(run.route));
    announceCard(`${run.route.name}. ${run.route.line}`);
    ui.again.hidden = true;
    ui.back.hidden = true;
    ui.fallback.hidden = true;
    return;
  }
  if (run.phase === "banner") {
    setText(ui.cardTitle, "Delivered");
    setText(ui.cardLine, run.route.name);
    const fresh = run.record && !run.record.first && (run.record.score || run.record.time) ? "A new best." : "";
    setText(ui.cardStats, fresh);
    setText(ui.cardScore, format(run.score));
    announceCard(`Delivered. ${run.route.name}. ${format(run.score)}.`);
    ui.again.hidden = true;
    ui.back.hidden = true;
    ui.fallback.hidden = true;
    return;
  }
  ui.again.hidden = false;
  ui.back.hidden = false;
  ui.full.hidden = run.phase !== "demo" && run.phase !== "free";
  const canNext = run.phase === "victory" && run.mode === "practice" && run.route.index < availableLast();
  ui.nextRoute.hidden = !canNext;
  // One underlined action per card: the way forward, when there is one.
  ui.again.classList.toggle("second", !ui.full.hidden || canNext);
  const whole = run.mode === "heist" && heist;
  const stats = whole ? heist : run.stats;
  const time = whole ? heist.time : run.time;
  setText(ui.cardStats, flightLine(time, stats));
  if (run.phase === "free") {
    paintUnlock();
  } else if (run.phase === "demo") {
    const left = ROUTES.length - DEMO_LAST - 1;
    setText(ui.cardTitle, "The first light");
    setText(ui.cardLine, `Cinder and Twins are the demo. ${capital(WORDS[left] ?? String(left))} routes are still out there.`);
    setText(ui.again, "Fly the demo");
  } else if (run.phase === "victory") {
    const last = run.mode === "heist" && run.route.index === ROUTES.length - 1;
    setText(ui.cardTitle, last ? "Dawn" : run.route.name);
    setText(ui.cardLine, last
      ? `${capital(WORDS[ROUTES.length] ?? String(ROUTES.length))} routes, one life. There is a new sun on the charts.`
      : run.route.index === ROUTES.length - 1 ? "The last route. It is lit for good." : "That route is open.");
    setText(ui.again, run.mode === "heist" ? "Fly the heist" : "Fly again");
  } else {
    setText(ui.cardTitle, run.route.name);
    const deathLine = run.route.id === "undertow" && run.death === "hole"
      ? "The hole kept you too."
      : DEATH[run.death] || "The run is over.";
    setText(ui.cardLine, deathLine);
    setText(ui.again, "Fly again");
  }
  const routeRecord = run.mode === "practice" && run.phase === "victory" && run.record && !run.record.first
    ? (run.record.score ? "A new best." : run.record.time ? "A new fastest." : "")
    : "";
  const bestNote = run.newBest ? "A new best." : run.newFastest ? "A new fastest." : routeRecord;
  setText(ui.cardScore, bestNote ? `${format(run.score)}. ${bestNote}` : format(run.score));
  announceCard(`${ui.cardLine.textContent} ${format(run.score)}.`, true);
}

function capital(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function paintBest() {
  const marks = MARKS.filter((m) => save.trophies & m.bit).length;
  const cleared = ROUTES.filter((_, i) => save.cleared & (1 << i)).length;
  const parts = [save.best ? `Best ${format(save.best)}` : "No delivery yet"];
  if (save.bestTime) parts.push(`Fastest ${seconds(save.bestTime)}`);
  else if (cleared > 0 && cleared < ROUTES.length) parts.push(`${cleared} of ${ROUTES.length} routes`);
  if (marks) parts.push(`${marks} of ${MARKS.length} marks`);
  setText(ui.best, parts.join(" · "));
}

function noteRoute(index) {
  const route = ROUTES[index];
  if (!route) {
    setText(ui.routeNote, "");
    return;
  }
  const rec = recordLine(route);
  setText(ui.routeNote, rec ? `${route.blurb} ${rec}.` : route.blurb);
}

function buildRoutes() {
  ui.routes.replaceChildren();
  // A new player sees the picture, not a list. Owners can practise any route.
  const hasProgress = save.cleared > 0 || (Boolean(native) && edition.unlocked);
  ui.routes.hidden = !hasProgress;
  if (!hasProgress) return;
  for (const act of ACTS) {
    let anyOpen = false;
    const row = document.createElement("div");
    row.className = "act";
    row.append(Object.assign(document.createElement("em"), { textContent: act.name }));
    for (let index = act.from; index <= act.to && index < ROUTES.length; index++) {
      const route = ROUTES[index];
      const lockedByEdition = index > availableLast();
      const open = !lockedByEdition && (native && edition.unlocked || index === 0 || Boolean(save.cleared & (1 << (index - 1))));
      if (!open && !(native && lockedByEdition)) {
        const span = document.createElement("span");
        span.append(
          route.name,
          Object.assign(document.createElement("span"), { className: "sr-only", textContent: ", locked" }),
        );
        row.append(span);
        continue;
      }
      anyOpen = true;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = route.name;
      button.dataset.route = String(index);
      const cleared = Boolean(save.cleared & (1 << index));
      if (cleared) button.dataset.cleared = "true";
      if (lockedByEdition) {
        button.classList.add("locked");
        button.setAttribute("aria-label", `${route.name}. Unlock the heist`);
      } else if (cleared) {
        button.setAttribute("aria-label", `${route.name}, cleared`);
      }
      button.setAttribute("aria-describedby", "route-note");
      button.addEventListener("click", () => {
        audio.cue("confirm");
        if (lockedByEdition) offerUnlock(index);
        else start("practice", index);
      });
      button.addEventListener("pointerenter", () => noteRoute(index));
      button.addEventListener("focus", () => noteRoute(index));
      row.append(button);
    }
    if (anyOpen) ui.routes.append(row);
  }
}

function buildMarks() {
  ui.markList.replaceChildren(...MARKS.map((mark) => {
    const li = document.createElement("li");
    const got = Boolean(save.trophies & mark.bit);
    if (got) li.className = "got";
    const status = Object.assign(document.createElement("span"), {
      className: "sr-only",
      textContent: got ? " (earned). " : " (not yet earned). ",
    });
    li.append(
      Object.assign(document.createElement("b"), { textContent: mark.name }),
      status,
      got && mark.earned ? mark.earned : mark.line,
    );
    return li;
  }));
}

function rememberBest(fullHeist = false) {
  run.newBest = run.score > save.best && save.best > 0;
  if (run.score > save.best) save.best = run.score;
  persistSave();
  if (run.mode === "heist" && heist) {
    // A delivered flight counts its last route. A death does not.
    const routes = run.route.index - heist.from + (run.death || run.phase === "dead" ? 0 : 1);
    void dpad.submitHeist({ score: run.score, time: heist.time, complete: fullHeist, routes });
  }
}

function format(n) {
  return Math.round(n).toLocaleString("en-US");
}

function movePointer(event) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = event.clientX - rect.left;
  pointer.y = event.clientY - rect.top;
  pointer.movedAt = shellTime;
  stickToKeys = false;
}
