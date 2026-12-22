// Memory and rules, in the person's own words. “Remember that I use metric
// units”, “from now on, keep emails short” or “never open links in a new
// window” adds a line to their Instructions after they say yes; “forget that I
// use metric units” takes it out after they say yes; “what do you remember?”
// shows it. Nothing is ever picked up on its own from what they say, type or
// have on screen, and passwords, codes and card or ID numbers are turned
// down on this computer before anything is saved. The Instructions page in
// Settings shows, edits and clears all of it.

const limit = 3000;
const longest = 300;

const remember =
  /^(?:(?:please|hey|ok(?:ay)?|so)[,\s]+)?(?:(?:can you |could you |i want you to )?remember (?:that |this[:,]? )?|note (?:that |this[:,]? )|from now on[,:]?\s*|going forward[,:]?\s*)(.+)$/i;
// “Always reply in English” is a rule; “always on top” is a request.
const rule =
  /^(?:(?:please|ok(?:ay)?|so)[,\s]+)?((?:always|never) (?!(?:on|off|in|at|up|down|top)\b).+)$/i;
const forget =
  /^(?:(?:please|hey|ok(?:ay)?|so)[,\s]+)?(?:forget|stop remembering|you can forget|don't remember) (?:that |about |the (?:rule|note) (?:that |about )?)?(.+)$/i;
const list =
  /^(?:what do you (?:remember|know) about me|what (?:have you|did you) (?:remembered|remember|saved)|what are my (?:rules|instructions)|(?:show|list) (?:me )?(?:my )?(?:rules|instructions|memory|what you remember))\??$/i;

// Words that mean a request, not something to keep.
const passing = /^(?:mind|again|before|that|this|it)\b/i;
// Things that are never saved, whoever asks.
const secrets = [
  /\b(?:password|passcode|passphrase|pin|otp|one[- ]time code|verification code|security code|cvv|cvc|2fa|api key|secret key|private key|seed phrase|recovery phrase|token)\b/i,
  /\b(?:ssn|social security|aadhaar|pan (?:card|number)|passport (?:no|number)|account number|routing number|iban|card number|credit card|debit card)\b/i,
  // Long runs of digits, such as card, account or ID numbers.
  /(?:\d[\s-]?){8,}/,
  /\b[a-z0-9_-]*(?:sk|pk|ghp|xox[abp])[-_][a-z0-9_-]{12,}\b/i,
];

function clean(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim();
}
function sentence(text) {
  const note = clean(text).replace(/^[,:;-]+\s*/, "");
  return note && note[0].toUpperCase() + note.slice(1).replace(/[.!]*$/, ".");
}

// What the words ask for, or nothing when they are an ordinary request.
function memoryCommand(text) {
  const said = clean(text);
  if (!said) return;
  if (list.test(said.replace(/[.!]$/, ""))) return { kind: "list" };
  let match = forget.exec(said);
  if (match && clean(match[1]).split(" ").length >= 2)
    return { kind: "forget", note: clean(match[1]).replace(/[.!?]+$/, "") };
  match = remember.exec(said) || rule.exec(said);
  if (!match) return;
  const note = clean(match[1]);
  // “Remember to call Mom” is a reminder, which this isn't.
  if (/^to /i.test(note)) return;
  if (
    passing.test(note.replace(/^(?:always|never) /i, "")) &&
    note.split(" ").length < 3
  )
    return;
  if (note.split(" ").length < 3) return;
  return { kind: "remember", note: sentence(note) };
}

function secret(note) {
  return secrets.some((pattern) => pattern.test(note));
}

const lines = (text) =>
  String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
const bare = (line) =>
  line
    .toLowerCase()
    .replace(/^[-*•]\s*/, "")
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();

// Their instructions with one more line, or an error saying why not.
function addNote(preferences, note) {
  if (longest < note.length)
    throw Error("That’s too long to keep. Say it in one short sentence.");
  if (secret(note))
    throw Error("I don’t keep passwords, codes, or card or ID numbers.");
  const have = lines(preferences);
  if (have.some((line) => bare(line) === bare(note))) return preferences;
  const next = [...have, "- " + note].join("\n");
  if (next.length > limit)
    throw Error(
      "Your instructions are full. Remove something in Settings first.",
    );
  return next;
}

// The lines that hold every word they named, and their instructions without
// them. Short words such as “the” don't count.
function forgetNote(preferences, words) {
  const want = bare(words)
    .split(" ")
    .filter(
      (word) =>
        word.length > 2 &&
        !["that", "the", "and", "you", "about", "rule", "note"].includes(word),
    );
  if (!want.length) return { preferences, removed: [] };
  const have = lines(preferences);
  const removed = have.filter((line) => {
    const said = " " + bare(line) + " ";
    return want.every((word) => said.includes(" " + word));
  });
  return {
    preferences: have.filter((line) => !removed.includes(line)).join("\n"),
    removed,
  };
}

module.exports = { memoryCommand, secret, addNote, forgetNote };
