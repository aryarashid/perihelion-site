/** "full" in the heist zip. The demo zip replaces this file with "demo". */
export const EDITION = "demo";

/** Last route index included in the demo: Cinder, then Twins. */
export const DEMO_LAST = 1;

/** Native ownership is mutable; the packaged browser edition stays fixed. */
export function createEditionState(native) {
  const state = {
    unlocked: Boolean(native?.unlocked),
    freeLast: native?.freeLast ?? 3,
    price: native?.price ?? null,
    purchasing: false,
    get edition() { return native ? (this.unlocked ? "full" : "free") : EDITION; },
    update(detail) {
      if (!native) return;
      if (typeof detail.unlocked === "boolean") this.unlocked = detail.unlocked;
      if (Object.hasOwn(detail, "price")) this.price = detail.price;
      this.purchasing = detail.state === "purchasing";
    },
  };
  return state;
}

export function lastRoute(edition, routeCount, freeLast = 3) {
  return Math.min(routeCount - 1, edition === "demo" ? DEMO_LAST : edition === "free" ? freeLast : routeCount - 1);
}

export function heistContinues(edition, index, routeCount, freeLast = 3) {
  if (index >= routeCount - 1) return false;
  return index < lastRoute(edition, routeCount, freeLast);
}
