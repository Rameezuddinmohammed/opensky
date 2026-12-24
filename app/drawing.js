// Marks Opensky draws on the screen. They point and explain, they never act.
// A mark with keep stays until the person clears it, so they can draw on the
// screen with it ("circle the total and leave it there"). Others fade.
const drawingActions = ["label", "box", "line", "arrow", "circle"];
const isDrawing = (step) => drawingActions.includes(step?.action);

// "Clear the drawing", "erase the arrows", "remove the notes". Only these
// short asks, so a request that only mentions a drawing still goes through.
const clearWords =
  /^(?:please\s+)?(?:clear|erase|remove|delete|wipe|hide|take\s+(?:down|off|away))\s+(?:all\s+)?(?:the\s+|your\s+|those\s+|these\s+|that\s+|my\s+)?(?:drawings?|arrows?|circles?|notes?|marks?|annotations?|scribbles?|highlights?)(?:\s+(?:off|from)\s+(?:the|my)\s+screen)?(?:\s+please)?[.!]?$/i;
function wantsClearDrawing(text) {
  return clearWords.test(String(text || "").trim());
}

module.exports = { drawingActions, isDrawing, wantsClearDrawing };
