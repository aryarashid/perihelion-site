/** The native bridge is optional. Browser and dpad saves never pass through it. */
export function postNative(host, message) {
  if (!host?.perihelionNative) return;
  host.webkit?.messageHandlers?.perihelion?.postMessage(message);
}

/** The shell owns durability; retain a session copy just like localStorage. */
export function createNativeStorage(host) {
  if (!host?.perihelionNative) return null;
  let data = host.perihelionNative.save ?? null;
  return {
    getItem(key) { return key === "perihelion.v1" ? data : null; },
    setItem(key, value) {
      if (key !== "perihelion.v1") return;
      data = String(value);
      postNative(host, { type: "save", data });
    },
  };
}

export function storeLine(detail) {
  switch (detail.state) {
    case "price": return "";
    case "purchasing": return "Opening the store.";
    case "purchased": return "The whole heist is yours.";
    case "restored": return "Your heist is restored.";
    case "pending": return "The heist will unlock when approved.";
    case "failed": return String(detail.message || "The store could not finish. Try again.").replace(/\s+/g, " ").trim();
    case "nothing": return "No purchase to restore.";
    default: return "";
  }
}
