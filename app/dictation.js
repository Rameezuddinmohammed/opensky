// Dictation: Opensky types what the person says into the app they're in,
// sentence after sentence, until they say to stop. It needs no AI: speech
// is turned into text on this computer by Whisper, as for other local voice,
// and nothing is sent anywhere. The words go in as typed text, so it works
// in any app that takes typing.
//
// Spoken edits follow what dictation apps settled on in 2025-26: "scratch
// that" takes back the last thing typed, "new line" and "new paragraph" break
// the line without sending a chat message, and a few punctuation words are
// written as marks. Filler like "um" is left out.

const clean = (text) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const startPhrases = [
  "start dictation",
  "start dictating",
  "begin dictation",
  "dictation on",
  "turn on dictation",
  "take dictation",
  "dictate",
  "dictation mode",
  "type what i say",
  "type whatever i say",
  "type everything i say",
  "type as i speak",
  "type as i talk",
];
const stopPhrases = [
  "stop dictation",
  "stop dictating",
  "end dictation",
  "finish dictation",
  "dictation off",
  "turn off dictation",
  "stop typing",
  "that's all",
  "thats all",
  "i'm done",
  "im done",
  "done dictating",
];
const undoPhrases = ["scratch that", "delete that", "undo that", "strike that"];
function wantsDictation(text) {
  const words = clean(text).replace(/^(?:please |ok |okay |hey )+/, "");
  return startPhrases.includes(words.replace(/ please$/, ""));
}
const fillers = /(^|\s)(?:um+|uh+|erm+|uhm+|hmm+|mm+)[,.]?(?=\s|$)/giu;
// Marks said as words, written as marks. "Period" and "comma" also name
// things, so they only count at the end or right before a line break.
const anywhere = [
  [/\s*\bquestion mark\b[.,]?/giu, "?"],
  [/\s*\bexclamation (?:mark|point)\b[.,]?/giu, "!"],
  [/\s*\bsemicolon\b[.,]?/giu, ";"],
  [/\s*\bopen (?:paren|parenthesis|bracket)\b[.,]?/giu, " ("],
  [/\s*\bclose (?:paren|parenthesis|bracket)\b[.,]?/giu, ")"],
];
const atEnd = [
  [/\s*\b(?:full stop|period)[.,!?]?$/iu, "."],
  [/\s*\bcomma[.,!?]?$/iu, ","],
  [/\s*\bcolon[.,!?]?$/iu, ":"],
];
// Turns one transcript into what to do. Returns a list of parts:
//   { text } to type, { breaks: n } for line breaks, { undo: true }, or
//   { stop: true }.
function parse(transcript, { after = "" } = {}) {
  const words = clean(transcript);
  if (!words) return [];
  if (stopPhrases.includes(words)) return [{ stop: true }];
  if (undoPhrases.includes(words)) return [{ undo: true }];
  let text = transcript.replace(fillers, "$1").replace(/\s+/g, " ").trim();
  // Whisper writes "New line." as a sentence of its own. Split on breaks.
  const pieces = text.split(/\s*\b(new (?:line|paragraph))\b[.,!?]?\s*/iu);
  const parts = [];
  let previous = after;
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    if (i % 2 === 1) {
      const breaks = /paragraph/i.test(piece) ? 2 : 1;
      parts.push({ breaks });
      previous = "\n";
      continue;
    }
    let chunk = piece;
    for (const [pattern, mark] of anywhere)
      chunk = chunk.replace(pattern, mark);
    // A mark word before a break, or at the very end.
    for (const [pattern, mark] of atEnd) chunk = chunk.replace(pattern, mark);
    chunk = chunk.replace(/\s+([,.;:!?)])/g, "$1").trim();
    if (!chunk) continue;
    // Words joined to what came before need a space, unless it was a line
    // break or the start, or this starts with a mark.
    const glue =
      previous && !/\s$/.test(previous) && !/^[,.;:!?)]/.test(chunk) ? " " : "";
    // After a sentence, a break or at the start, begin with a capital. Mid
    // sentence, leave Whisper's capital only on "I" and names it knows.
    const sentenceStart = !previous || /[.!?]\s*$|\n$/.test(previous);
    if (sentenceStart) chunk = chunk[0].toLocaleUpperCase() + chunk.slice(1);
    parts.push({ text: glue + chunk });
    previous = chunk;
  }
  return parts;
}
// Steps for the desktop to carry out, at most `per` to a batch.
function steps(part, platform) {
  if (part.text) return [[{ action: "type", text: part.text }]];
  if (part.breaks)
    // Shift+Enter breaks the line in chat boxes without sending, and in
    // documents it's still a new line.
    return [
      new Array(part.breaks).fill(0).map(() => ({
        action: "press",
        text: "shift+enter",
      })),
    ];
  if (part.undo && part.length > 0) {
    const batches = [];
    for (let left = part.length; left > 0; left -= 8)
      batches.push(
        new Array(Math.min(8, left))
          .fill(0)
          .map(() => ({ action: "press", text: "backspace" })),
      );
    return batches;
  }
  return [];
}
// One dictation from start to stop. `type(steps)` carries out steps in the
// app in front, and `say(state)` updates the bar.
class Dictation {
  constructor({ type, say = () => {}, platform = process.platform } = {}) {
    Object.assign(this, { type, say, platform });
    this.active = true;
    // What was typed, newest last, for "scratch that".
    this.typed = [];
    this.words = 0;
    this.queue = Promise.resolve();
  }
  get last() {
    return this.typed.at(-1) ?? "";
  }
  // One finished transcript. Resolves once its typing is done.
  heard(transcript) {
    const run = this.queue.then(() => this.apply(transcript));
    this.queue = run.catch(() => {});
    return run;
  }
  async apply(transcript) {
    if (!this.active) return { ignored: true };
    const parts = parse(transcript, { after: this.typed.join("").slice(-2) });
    for (const part of parts) {
      if (!this.active) break;
      if (part.stop) {
        this.end("asked");
        return { stopped: true };
      }
      if (part.undo) {
        const last = this.typed.pop();
        if (!last) continue;
        for (const batch of steps({ undo: true, length: last.length }))
          await this.type(batch);
        this.say({ undone: true, words: this.count() });
        continue;
      }
      for (const batch of steps(part, this.platform)) await this.type(batch);
      this.typed.push(part.text ?? "\n".repeat(part.breaks));
      // Only the last 200 entries can be taken back.
      if (this.typed.length > 200) this.typed.shift();
      this.say({ words: this.count() });
    }
    return { typed: parts.length };
  }
  count() {
    return this.typed.join("").split(/\s+/).filter(Boolean).length;
  }
  end(why = "stopped") {
    if (!this.active) return;
    this.active = false;
    this.why = why;
  }
}
module.exports = { Dictation, parse, steps, wantsDictation };
