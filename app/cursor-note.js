// Where the person's own mouse pointer is, for “what's this?” or “click
// here”. The AI gets the spot on the same 0 to 1000 grid as the picture, and
// the name of the button or link under it when the request points at
// something. Only the spot and that name are added; nothing else is read.

// Words that point at something on screen, in the languages Opensky hears
// best. Whole words only.
const pointing = new RegExp(
  "(?<![\\p{L}\\p{M}\\p{N}])(?:" +
    [
      "this",
      "that",
      "these",
      "those",
      "here",
      "there",
      "under (?:my|the) (?:mouse|cursor|pointer)",
      "my (?:mouse|cursor|pointer)",
      "hovering",
      "pointing",
      // Hindi and Urdu, written in Latin letters, Devanagari or Urdu.
      "yeh",
      "ye",
      "yahan",
      "yaha",
      "isko",
      "ise",
      "iska",
      "iske",
      "यह",
      "ये",
      "इसे",
      "इसको",
      "इसका",
      "यहाँ",
      "यहां",
      "یہ",
      "اسے",
      "اس",
      "یہاں",
      // Telugu, in its own letters and in Latin ones.
      "ఇది",
      "ఇవి",
      "ఇక్కడ",
      "దీన్ని",
      "దీని",
      "idi",
      "ikkada",
      "deenni",
      "dini",
    ].join("|") +
    ")(?![\\p{L}\\p{M}\\p{N}])",
  "iu",
);
const pointsAt = (text) => typeof text === "string" && pointing.test(text);

// The spot on the picture, or nothing when the pointer is off it.
function spot(point, bounds) {
  if (
    !point ||
    !bounds ||
    !(bounds.width > 0) ||
    !(bounds.height > 0) ||
    ![point.x, point.y].every(Number.isFinite)
  )
    return null;
  const x = ((point.x - bounds.x) * 1000) / bounds.width;
  const y = ((point.y - bounds.y) * 1000) / bounds.height;
  if (x < 0 || y < 0 || x > 1000 || y > 1000) return null;
  return { x: Math.round(x), y: Math.round(y) };
}

// The control under the spot, from a control map on the same grid.
function under(at, items) {
  if (!at || !Array.isArray(items)) return null;
  let best = null;
  for (const item of items) {
    const { left, top, w, h, name, role } = item ?? {};
    if (![left, top, w, h].every(Number.isFinite) || !name) continue;
    if (at.x < left || at.y < top || at.x > left + w || at.y > top + h)
      continue;
    // The smallest one that holds the spot is the one they mean.
    if (!best || w * h < best.w * best.h) best = { name, role, w, h };
  }
  return best && { name: best.name, role: best.role };
}

function cursorNote(at, item) {
  if (!at) return "";
  const what = item
    ? ` It is over “${String(item.name).slice(0, 80)}”${item.role ? ` (${item.role})` : ""}.`
    : "";
  return `The person's own mouse pointer is at x=${at.x}, y=${at.y} on this picture.${what} Words like “this” or “here” mean that spot unless they say otherwise.`;
}

module.exports = { pointsAt, spot, under, cursorNote };
