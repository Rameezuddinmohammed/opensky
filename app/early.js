const { languageCode, spokenStop } = require("./languages");
const { navigation, spoken, validate } = require("./commands");

// Acting while the speaker is still talking.
//
// A spoken request often starts with a built-in step and goes on with
// something for the AI: “open Chrome and search for flights to Goa”. Opening
// Chrome is the slow part, and it doesn’t depend on the rest of the sentence.
// Opensky can start it as soon as it hears “open Chrome and …”, while the
// person is still talking, and the AI later sees Chrome already open.
//
// Only a narrow set of steps qualifies. They open a listed app or folder or
// scroll, never click, type or press keys, so nothing here can send, buy,
// delete or approve anything. The clause must be followed by a joining word
// and at least one more word, two transcripts in a row must agree on it, and
// the words after it must not sound like a change of mind.

// English joining words for now. Other languages keep waiting for the pause.
const joiner = /,?\s+(?:and then|and also|and|then|after that),?\s+(?=\S)/g;
// Words that can take back or correct the first clause.
const doubt =
  /\b(?:no|nope|not|don'?t|do not|wait|hold on|stop|cancel|actually|instead|never ?mind|scratch that|sorry|undo|rather)\b/;
const steps = new Set(["open", "scroll"]);
// How much speech can arrive before a check, and how often to check, in
// 20 ms blocks. The first clause comes early, so stop looking after a while.
const firstProbe = 40;
const probeEvery = 25;
const lastProbe = 300;
const maxProbes = 4;

const english = (language) => {
  const id = languageCode(language);
  return id === "auto" || id === "en" || id.startsWith("en-");
};

// Split “open Chrome, and then search for cats” into a built-in step and the
// words that remain. Returns null for anything else.
function split(text, shortcuts, language = "auto") {
  if (!text || !english(language)) return null;
  // Whisper may end the first clause with a full stop or a comma.
  const words = spoken(text).replace(/[.;:!?]+(?=\s)/g, ",");
  joiner.lastIndex = 0;
  const match = joiner.exec(words);
  if (!match) return null;
  const clause = words.slice(0, match.index).replace(/,$/, "").trim();
  const rest = words.slice(match.index + match[0].length).trim();
  if (!clause || !rest) return null;
  const step = shortcuts.peek(clause, language);
  if (!step || !steps.has(step.action) || !navigation(step)) return null;
  try {
    validate([step]);
  } catch {
    return null;
  }
  return { clause, step, rest, key: JSON.stringify(step) };
}

// The same split, while the person is still talking. Anything that may take
// the first clause back waits for the end of the sentence.
function earlyPlan(text, shortcuts, language = "auto") {
  const plan = split(text, shortcuts, language);
  if (!plan || doubt.test(plan.rest) || spokenStop(plan.rest)) return null;
  return plan;
}

// Once the request is complete, wait for the early step and work out what is
// left to do. Returns { text } with the remaining words, or { stop } with a
// message when nothing more should run.
async function settleEarly(early, text, shortcuts, language) {
  let failed;
  try {
    await early.promise;
  } catch (error) {
    failed = error;
  }
  if (failed) return { stop: failed.message || "Paused. Ask again." };
  // A correction such as “no, wait” stays in the rest, for the AI to follow.
  const final = split(text, shortcuts, language);
  // The step already ran. If the whole sentence no longer starts with it,
  // the rest can’t be trusted to mean what it did, so don’t act on it.
  if (!final || final.key !== early.key)
    return {
      stop: "Did the first part. The rest changed while you spoke, so say it again.",
    };
  return { text: final.rest };
}

// What the AI reads when part of the request already ran.
function earlyNote(early, rest) {
  return `Already done while I was speaking: ${early.clause}. Now do only this: ${rest}`;
}

// Whether a transcript sounds like a whole sentence, so a shorter pause can
// end it. Whisper ends almost everything with a full stop, so look at the
// last word too: “open Chrome and.” is someone still thinking. English only;
// other languages keep the full pause.
const trailing = new Set(
  "and or but then so because if when while to the a an my your his her their our this that these those for with of in on at from by into about like um uh er hmm also".split(
    " ",
  ),
);
function finished(text, language = "auto") {
  if (!english(language)) return false;
  const words = text.trim();
  if (!/[.!?]["')\]]*$/.test(words) || /\.\.\.$|…$/.test(words)) return false;
  const last = words
    .toLowerCase()
    .replace(/[^a-z' ]+/g, " ")
    .trim()
    .split(/\s+/)
    .pop();
  return !!last && !trailing.has(last);
}

// The hooks a client gives Speech. The app decides through `canActEarly`
// whether a step may start now; without it, nothing runs early.
function earlyHooks(client) {
  const allowed = () => !client.closed && !!client.canActEarly?.();
  return {
    // Don't spend local Whisper time on checks that can't lead anywhere.
    ready: allowed,
    find: (text) => earlyPlan(text, client.shortcuts, client.language),
    finished: (text) => finished(text, client.language),
    run: (plan) => {
      if (!allowed()) return;
      return client.act(validate([plan.step]), true).then((result) => {
        client.shortcuts.completed(plan.step);
        return result;
      });
    },
  };
}

module.exports = {
  earlyHooks,
  earlyPlan,
  finished,
  settleEarly,
  earlyNote,
  firstProbe,
  probeEvery,
  lastProbe,
  maxProbes,
};
