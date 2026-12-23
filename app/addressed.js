// Is this speech for Opensky? Judged on this computer from the final words
// alone, before anything acts or any model hears them. It is a cautious
// filter, not a mind reader: it drops speech that plainly goes to someone
// else, narration, fillers and long talk that never asks for anything. A
// wake word makes it strict: only speech that starts with it gets through.
// Stop words always get through, so Stop always wins.

const { spokenStop } = require("./languages");

const stops =
  /^(?:stop|cancel|never ?mind|wait|hold on|pause|enough|that's enough)\b/i;
// Words people use to speak to someone nearby, not to a computer.
const people =
  /^(?:mom|mum|mommy|mummy|dad|daddy|papa|mama|babe|baby|honey|sweetie|love|dear|darling|guys|bro|bruh|dude|man|sis|buddy|mate|son|kids|ammi|abba|amma|appa|bhai|didi|beta)$/i;
// Names Whisper capitalises that are commands, apps or greetings, not people.
const notNames =
  /^(?:open|close|click|press|scroll|type|go|show|find|search|play|stop|okay|ok|hey|hi|hello|please|yes|no|so|now|then|and|but|also|wait|sky|opensky|computer|chrome|safari|spotify|google|youtube|gmail|excel|word|slack|zoom|finder|notes|mail|settings)$/i;
const fillers =
  /^(?:(?:uh+|um+|mm+|hmm+|uh[- ]huh|mhm+|haha+|ha|lol|oh|ah|aha|whoa|wow|huh|eh)[\s,.!?]*)+$/i;
const narration =
  /^(?:(?:so|and|then|but) )?(?:he|she|they|his|her|their)\s+(?:said|says|was|were|is|are|told|went|had|has|did|kept|just)\b/i;
const phone =
  /^(?:hello|hi|hey)[,.!]?\s+(?:how are you|is this|it's me|this is|can you hear me|are you there)\b/i;
// Words that start a request to a computer.
const asks =
  /^(?:please |now |ok(?:ay)? |so )?(?:open|close|click|press|scroll|type|write|go|show|find|search|look|play|pause|stop|start|send|reply|copy|paste|select|move|drag|save|delete|book|buy|check|read|tell|help|make|put|add|remove|turn|switch|zoom|mute|unmute|minimi[sz]e|maximi[sz]e|fill|sign|log|compare|figure|work|plan|explain|summari[sz]e|draft|translate|point|mark|where|what|which|who|when|why|how|is|are|can|could|would|will|do|does|did|should)\b/i;
const second =
  /\b(?:you|your|me|my|mine|i'm|i need|i want|please|aap|tum|mujhe|mera|meri|mere|karo|kijiye|kholo|dikhao|batao)\b/i;
// The long-talk rule knows only English words, so speech in another script
// is never dropped for its length.
const latin = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u;
const stopping = (said) => stops.test(said) || spokenStop(said);

function strip(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim();
}

function addressed(text, { wake } = {}) {
  let said = strip(text);
  if (!said) return { text: "" };
  const word = strip(wake);
  if (word) {
    // The word ends where no letter, mark or digit follows. \b knows only
    // English letters, so a wake word like Zoë or రాము never matched.
    const call = new RegExp(
      `^(?:hey |hi |ok(?:ay)? )?${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{M}\\p{N}])[\\s,.!?:;-]*`,
      "iu",
    );
    if (call.test(said)) {
      said = said.replace(call, "");
      // The wake word alone asks for nothing yet.
      return said ? { text: said } : { text: "", ignored: "empty" };
    }
    if (stopping(said)) return { text: said };
    return { text: "", ignored: "wake" };
  }
  if (stopping(said)) return { text: said };
  const lead = said.match(
    /^(?:(?:hey|hi|ok(?:ay)?|oh)\s+)?([\p{L}']+)\s*,\s*/iu,
  );
  if (
    lead &&
    (people.test(lead[1]) ||
      (/^\p{Lu}\p{Ll}+$/u.test(lead[1]) && !notNames.test(lead[1])))
  )
    return { text: "", ignored: "other" };
  const tail = said.match(/,\s*([\p{L}']+)[.?!]*$/u);
  if (tail && people.test(tail[1])) return { text: "", ignored: "other" };
  if (fillers.test(said)) return { text: "", ignored: "chatter" };
  if (narration.test(said) || phone.test(said))
    return { text: "", ignored: "other" };
  const words = said.split(" ").length;
  if (words >= 20 && latin.test(said) && !asks.test(said) && !second.test(said))
    return { text: "", ignored: "chatter" };
  return { text: said };
}

// A question wants an answer; a task wants something done on screen.
// "Can you open Mail" is a polite task, not a question.
const wh =
  /^(?:what|what's|which|who|whose|when|where|why|how|is|are|was|were|do|does|did|should|shall|have|has)\b/i;
const polite =
  /^(?:can|could|would|will) you (?:please )?(?:open|close|click|press|scroll|type|write|go|show|find|search|play|pause|send|reply|copy|paste|select|move|save|delete|book|buy|fill|turn|switch|zoom|mute|put|add|remove|make|start|stop|log|sign|check)\b/i;
function kind(text) {
  const said = strip(text).replace(/^(?:hey|so|okay|ok|please)[,\s]+/i, "");
  if (!said) return "task";
  if (polite.test(said)) return "task";
  if (
    /\?\s*$/.test(said) ||
    wh.test(said) ||
    /^(?:can|could|would) you (?:tell|explain)\b/i.test(said)
  )
    return "question";
  return "task";
}

module.exports = { addressed, kind };
