// Return false only when Back starts on the bare title screen.
export function navigateBack({ mode, sheet, unlockOffer, flying, card }, actions) {
  if (unlockOffer) actions.title();
  else if (mode === "open") actions.closeOpen();
  else if (mode === "title" && sheet) actions.closeSheet();
  else if (mode === "pause") actions.resume();
  else if (flying) actions.pause();
  else if (card) actions.title();
  else if (mode === "title") return false;
  // Consume Back during transitions that have no dismissible UI.
  return true;
}
