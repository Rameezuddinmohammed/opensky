// What to tell the person when the microphone can't open. Chromium's own
// words, like “Requested device not found”, tell them nothing.
function micTrouble(error) {
  const name = error?.name;
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "No microphone found. Plug one in or choose one in your sound settings. You can still type.";
  if (
    name === "NotAllowedError" ||
    name === "NotReadableError" ||
    name === "SecurityError" ||
    name === "AbortError"
  )
    return "Check that the microphone is on and that Opensky may use it. You can still type.";
  return error?.message || "Check microphone access.";
}
if (typeof module !== "undefined") module.exports = { micTrouble };
