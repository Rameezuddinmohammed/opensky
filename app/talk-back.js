// Spoken replies, and talking over them. With "Read answers aloud" on, an
// answer during a voice request is spoken with a voice already on this
// computer, a sentence at a time as it arrives. Talking over it stops it the
// moment the words are clearly theirs: a stop word at once, a new request once
// two words are heard that aren't an echo of what Opensky is saying, and never
// for "uh-huh" or "okay". Opensky's own voice picked up by the microphone is
// dropped, so it can't answer itself.
const { spokenStop } = require("./languages");

// Long answers stay on screen. Speaking stops after about 45 seconds.
const most = 700;

// Text as it would be read out: no markup, code or web addresses.
function speakable(text) {
  return String(text || "")
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\bhttps?:\/\/\S+/gi, " ")
    .replace(/^\s{0,3}(?:#{1,6}|[-*•]|\d+[.)])\s+/gm, "")
    .replace(/[*_~#>|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// The sentences that are complete, from a reply that is still growing. A
// sentence ends with . ! ? or their CJK forms followed by a space or the end,
// or with a line break.
class Sentences {
  constructor(limit = most) {
    this.done = 0;
    this.spoken = "";
    this.limit = limit;
    this.full = false;
  }
  take(text, final = false) {
    if (this.full) return [];
    const plain = speakable(text);
    const rest = plain.slice(this.done);
    const out = [];
    // A full stop inside "3.5" or "e.g." isn't followed by a space yet.
    const end = /[.!?]+(?=\s)|[。！？]+/g;
    let match;
    let used = 0;
    while ((match = end.exec(rest))) {
      const stop = match.index + match[0].length;
      out.push(rest.slice(used, stop).trim());
      used = stop;
    }
    if (final && used < rest.length && rest.slice(used).trim())
      out.push(rest.slice(used).trim());
    this.done += final ? rest.length : used;
    const kept = [];
    for (const line of out.filter(Boolean)) {
      if (this.spoken.length + line.length > this.limit) {
        this.full = true;
        break;
      }
      this.spoken += (this.spoken ? " " : "") + line;
      kept.push(line);
    }
    return kept;
  }
}

const words = (text) =>
  String(text || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

// How much of what was heard is, word for word and in order, something
// Opensky just said. 1 means all of it.
function overlap(heard, said) {
  const a = words(heard);
  const b = words(said).slice(-80);
  if (!a.length || !b.length) return 0;
  // Longest common subsequence of words.
  let row = new Array(b.length + 1).fill(0);
  for (const word of a) {
    const next = [0];
    for (let j = 1; j <= b.length; j++)
      next[j] =
        word === b[j - 1] ? row[j - 1] + 1 : Math.max(row[j], next[j - 1]);
    row = next;
  }
  return row[b.length] / a.length;
}
// Picked up from the speaker, not said by them.
function echo(heard, said) {
  return overlap(heard, said) >= 0.8;
}

const listening =
  /^(?:uh[- ]?huh|mm+(?:[- ]?hmm+)?|hmm+|ok(?:ay)?|yeah|yep|yes|right|sure|cool|nice|got it|i see|alright|all right|go on|really|wow|oh)$/;

// What to do with words heard while Opensky speaks: "stop" at once, "yield"
// to a new request, or "keep" speaking.
function talkOver(heard, said) {
  const text = String(heard || "").trim();
  if (!text) return "keep";
  if (spokenStop(text)) return "stop";
  const heardWords = words(text);
  if (listening.test(heardWords.join(" "))) return "keep";
  if (echo(text, said)) return "keep";
  // Chinese and Korean words aren't split by spaces: count characters.
  const enough = /[\p{Script=Han}\p{Script=Hangul}]/u.test(text)
    ? text.replace(/\s/g, "").length >= 3
    : heardWords.length >= 2;
  return enough ? "yield" : "keep";
}

module.exports = { speakable, Sentences, overlap, echo, talkOver, most };
