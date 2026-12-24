// How Opensky's own pointer travels. It moves the way a hand does: the time
// grows with the distance as Fitts's law describes (Fitts 1954, in the
// Shannon form MacKenzie 1992 proposed), and the speed rises and falls
// smoothly along a minimum-jerk curve (Flash and Hogan 1985), on a slight
// arc like a wrist's. The person picks slow, balanced or fast in Settings.
// This file runs in the main process and in the overlay page.

const cursorSpeeds = {
  // Start time, time per bit of difficulty, and the longest glide, in ms.
  slow: { start: 320, perBit: 120, most: 1100 },
  balanced: { start: 150, perBit: 70, most: 520 },
  fast: { start: 80, perBit: 45, most: 300 },
};
// A target about the size of a button.
const targetWidth = 40;
function glideTime(distance, speed = "balanced") {
  const s = cursorSpeeds[speed] ?? cursorSpeeds.balanced;
  if (!(distance > 0)) return Math.min(s.start, 120);
  const bits = Math.log2(1 + distance / targetWidth);
  return Math.round(Math.min(s.most, s.start + s.perBit * bits));
}
// Share of the way covered at time share t, from 0 to 1. Starts and ends at
// rest, with no sudden change in acceleration.
function minimumJerk(t) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * x * (10 - 15 * x + 6 * x * x);
}
// The point at time share t on the arc from `from` to `to`. The arc bows a
// little to one side, more for longer moves, never more than 60 px.
function glidePoint(from, to, t) {
  const s = minimumJerk(t);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  // Bow upward, as a wrist turning does, whichever way it goes.
  const bow = Math.min(60, length * 0.08) * Math.sin(Math.PI * s);
  const side = dx >= 0 ? -1 : 1;
  const nx = length ? (-dy / length) * side : 0;
  const ny = length ? (dx / length) * side : 0;
  return { x: from.x + dx * s + nx * bow, y: from.y + dy * s + ny * bow };
}
// Which speed the settings mean. The older "Slower mouse" switch still counts.
function cursorSpeed(config = {}) {
  if (Object.hasOwn(cursorSpeeds, config.cursorSpeed))
    return config.cursorSpeed;
  return config.slow ? "slow" : "balanced";
}
if (typeof module !== "undefined")
  module.exports = {
    cursorSpeeds,
    glideTime,
    minimumJerk,
    glidePoint,
    cursorSpeed,
  };
