// Spoken corrections: “no, I meant Slack”, “actually make it three”, “not
// that one, the blue one”. Words turned into text on this computer finish one
// request at a time, so a correction arrives as a new request that no longer
// says what it corrects. This joins it to the request it changes.

// How long after a request a correction can still mean it.
const window = 60000;

// English only. Each cue must lead the sentence and be followed by what
// changes, so “no thanks”, “actually, what time is it” and a plain “no” stay
// new requests.
const cue =
  /^(?:(?:no|nope|nah|oops|sorry|wait|hang on|hold on)\b[,.!]?\s+(?:no\b[,.]?\s+)?(?:i (?:meant|mean|said)\b|not\b|the other|make it\b|change it\b|instead\b|use\b|i wanted\b|i want\b|it'?s\b|it should\b|that'?s (?:wrong|not)\b|wrong\b|[\w'’-]+\s+not\b)|(?:no|nope|nah)\b[,.!]?\s+(?!thanks?\b|thank you\b|problem\b|worries\b|need\b|more\b|way\b|idea\b|one\b|i don'?t\b|it'?s fine\b|that'?s fine\b|stop\b)\S+(?:\s+\S+){0,8}$|i (?:meant|said)\b|not that\b|not this\b|not the\b|the other one\b|make (?:it|that) \S|change (?:it|that) to\b|instead of \S+(?:\s+\S+)?,?\s+(?:use|open|pick|try|do)\b|.+\binstead[.!]?$|actually[,]?\s+(?:i meant|i mean|make it|change|use|not|it'?s|it should|the other|i wanted|i said)\b)/i;

const clean = (text) =>
  String(text || "")
    .trim()
    .replace(/^[“"']+|[”"']+$/g, "")
    .trim();

function isCorrection(text) {
  const words = clean(text);
  if (!words || words.split(/\s+/).length < 2) return false;
  return cue.test(words);
}

// What the AI reads in place of the words alone.
function correctionNote(previous, text) {
  return `My last request was: “${clean(previous)}”. I’m correcting it: ${clean(text)}. Do what I meant now, from the screen as it is. Don’t redo anything the correction doesn’t change, and don’t undo a step unless I asked you to. If these words don’t change that request, treat them as a new one.`;
}

// Keeps the last request and turns a correction of it into a note. Returns
// undefined when the words are a new request.
class Corrections {
  constructor(now = Date.now) {
    this.now = now;
    this.last = null;
  }
  note(text) {
    const last = this.last;
    if (!last || this.now() - last.at > window || !isCorrection(text)) return;
    // A second correction still refers to the first request.
    return correctionNote(last.text, text);
  }
  remember(text, corrected) {
    if (corrected && this.last) {
      this.last = {
        text: `${this.last.text} (corrected: ${clean(text)})`,
        at: this.now(),
      };
      return;
    }
    this.last = { text: clean(text), at: this.now() };
  }
  forget() {
    this.last = null;
  }
}

module.exports = { isCorrection, correctionNote, Corrections, window };
