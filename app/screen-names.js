// "On my left screen", "on the second monitor", "on screen 2", "on the
// laptop screen", "on the Dell monitor": which display a request names.
// Numbers follow Settings, where the main screen comes first. The name is
// what the system calls the display, which Electron passes on as `label`.
// When the words fit more than one screen, or none, it says so instead of
// guessing.

const noun = "(?:screen|monitor|display)s?";
const words = {
  one: 1,
  first: 1,
  two: 2,
  second: 2,
  three: 3,
  third: 3,
  four: 4,
  fourth: 4,
};
const tidy = (text) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[“”"’]/g, (c) => (c === "’" ? "'" : ""))
    .replace(/\s+/g, " ")
    .trim();
const centre = (d) => ({
  x: d.bounds.x + d.bounds.width / 2,
  y: d.bounds.y + d.bounds.height / 2,
});
// The one display furthest in one direction, or null if two are about level.
function furthest(displays, axis, sign) {
  const sorted = [...displays].sort(
    (a, b) => sign * (centre(b)[axis] - centre(a)[axis]),
  );
  const [first, second] = sorted;
  if (!second) return first;
  const size = axis === "x" ? "width" : "height";
  const gap = Math.abs(centre(first)[axis] - centre(second)[axis]);
  return gap > Math.min(first.bounds[size], second.bounds[size]) / 3
    ? first
    : null;
}
// Settings order: the main screen first, then the others as the system lists
// them.
function ordered(displays, primaryId) {
  return [...displays].sort(
    (a, b) => Number(b.id === primaryId) - Number(a.id === primaryId),
  );
}
// `current` is the display in use, for "the other screen".
function screenNamed(text, displays, primaryId, current) {
  if (!Array.isArray(displays) || displays.length < 2) return null;
  const t = tidy(text);
  const m = new RegExp(
    `\\b(?:on|in|to|onto|over to|across to|use|using|switch to|move to|work on|go to)\\s+(?:my |the |your )?((?:[\\p{L}\\p{N}#'-]+ ){0,3}?)${noun}(?: (?:number |no\\.? |#)?(\\d|one|two|three|four))?\\b`,
    "u",
  ).exec(t);
  // "screen 2" on its own, as in "click OK on screen 2".
  const bare = m
    ? null
    : new RegExp(`\\b${noun} (?:number |#)?(\\d)\\b`, "u").exec(t);
  if (!m && !bare) return null;
  const phrase = (m ?? bare)[0];
  const describe = (m?.[1] ?? "").trim();
  const number = m?.[2] ?? bare?.[1];
  const list = ordered(displays, primaryId);
  const one = (found) =>
    found ? { id: found.id, phrase } : { unclear: true, phrase };
  if (number) {
    const n = words[number] ?? Number(number);
    return one(list[n - 1]);
  }
  const has = (...names) =>
    names.some((name) => new RegExp(`\\b${name}\\b`).test(describe));
  const top = has("top", "upper", "above"),
    bottom = has("bottom", "lower", "below");
  const left = has("left", "leftmost"),
    right = has("right", "rightmost");
  if (left || right || top || bottom) {
    let pool = displays;
    if (top || bottom) {
      const pick = furthest(pool, "y", top ? -1 : 1);
      if (!(left || right)) return one(pick);
      // "top left": the upper row first, then the side within it.
      const edge = centre(
        pick ?? furthest(pool, "y", top ? -1 : 1) ?? pool[0],
      ).y;
      pool = pool.filter(
        (d) => Math.abs(centre(d).y - edge) < d.bounds.height / 2,
      );
    }
    return one(furthest(pool, "x", left ? -1 : 1));
  }
  if (has("middle", "center", "centre")) {
    if (displays.length !== 3) return { unclear: true, phrase };
    const byX = [...displays].sort((a, b) => centre(a).x - centre(b).x);
    return one(byX[1]);
  }
  if (has("main", "primary", "first")) return one(list[0]);
  // With three or more, "second" could be counted from either side.
  if (has("second", "secondary"))
    return displays.length === 2 ? one(list[1]) : { unclear: true, phrase };
  if (has("third")) return one(list[2]);
  if (has("other") && displays.length === 2 && current != null)
    return one(displays.find((d) => d.id !== current));
  if (has("laptop", "built-in", "builtin", "internal")) {
    const inside = displays.filter((d) => d.internal);
    return one(inside.length === 1 ? inside[0] : null);
  }
  if (has("external")) {
    const outside = displays.filter((d) => d.internal === false);
    return one(outside.length === 1 ? outside[0] : null);
  }
  // A word from the system's own name for the display, like "Dell".
  const named = describe
    .split(" ")
    .filter((w) => w.length >= 2 && !["my", "the", "big", "small"].includes(w));
  if (named.length) {
    const fits = displays.filter((d) => {
      const label = tidy(d.label || "");
      return (
        label && named.every((w) => label.split(/[^\p{L}\p{N}]+/u).includes(w))
      );
    });
    if (fits.length) return one(fits.length === 1 ? fits[0] : null);
    // Words that name no screen, like "share my screen", aren't about one.
    return null;
  }
  return null;
}
// "Switch to my left screen" with nothing else to do: keep working there.
function onlySwitch(text, phrase) {
  const rest = tidy(text)
    .replace(phrase, " ")
    .replace(
      /\b(?:please|now|from now on|instead|ok|okay|go ahead and|can you|could you|let's|lets|i want to|want to)\b/g,
      " ",
    )
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /^(?:(?:switch|move|go|change|stay)(?: over)?|work|use|keep working|work there)?$/.test(
    rest,
  );
}
module.exports = { screenNamed, onlySwitch };
