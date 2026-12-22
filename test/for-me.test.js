const test = require("node:test");
const assert = require("node:assert/strict");
const { addressed, kind } = require("../app/addressed");
const { Speech, noTranscript } = require("../app/speech");
const { setOption } = require("../app/options");
const { cases } = require("./fixtures/addressed.json");

// Speech that plainly goes to someone else, narration, fillers and long talk
// that asks for nothing never act. Stop always gets through.

test("the check sorts the sample transcripts", () => {
  for (const c of cases)
    assert.equal(!addressed(c.text).ignored, c.forMe, c.text);
});

test("Stop gets through even with a wake word", () => {
  for (const text of ["Stop.", "stop", "Cancel that", "Never mind.", "Wait"])
    assert.equal(addressed(text, { wake: "Sky" }).ignored, undefined, text);
});

test("a wake word is required, then taken off the request", () => {
  assert.deepEqual(addressed("Sky, open Spotify.", { wake: "Sky" }), {
    text: "open Spotify.",
  });
  assert.deepEqual(addressed("hey sky scroll down", { wake: "Sky" }), {
    text: "scroll down",
  });
  assert.equal(addressed("Open Spotify.", { wake: "Sky" }).ignored, "wake");
  assert.equal(addressed("Skyline tickets", { wake: "Sky" }).ignored, "wake");
  assert.equal(addressed("Sky.", { wake: "Sky" }).ignored, "empty");
  // Odd characters in a wake word are matched as written.
  assert.deepEqual(addressed("a.b open mail", { wake: "a.b" }), {
    text: "open mail",
  });
  assert.equal(addressed("axb open mail", { wake: "a.b" }).ignored, "wake");
});

test("a question is told apart from a task", () => {
  assert.equal(kind("What's on my screen?"), "question");
  assert.equal(kind("why is this total wrong"), "question");
  assert.equal(kind("Can you tell me what this error means?"), "question");
  assert.equal(kind("Can you open my email?"), "task");
  assert.equal(kind("Open Spotify."), "task");
  assert.equal(kind("Find the cheapest flight to Goa"), "task");
});

function speech(words) {
  const s = new Speech(
    () => {},
    () => {},
    () => {},
    16000,
  );
  s.useLocalTranscription(async () => words);
  return s;
}
const audio = "data:audio/wav;base64,AA==";

test("words not for Opensky become no words, and say why", async () => {
  const s = speech("Mom, can you get the door?");
  s.addressee = (text) => addressed(text);
  assert.equal(await s.transcript(audio, new AbortController().signal), "");
  assert.equal(s.ignored, "other");
  const shown = [];
  noTranscript({
    speech: s,
    ignored: (why) => shown.push(why),
    missed: () => shown.push("missed"),
  });
  assert.deepEqual(shown, ["other"]);
});

test("requests pass through unchanged, and the check is off by default", async () => {
  const s = speech("Open Spotify.");
  assert.equal(
    await s.transcript(audio, new AbortController().signal),
    "Open Spotify.",
  );
  s.addressee = (text) => addressed(text);
  assert.equal(
    await s.transcript(audio, new AbortController().signal),
    "Open Spotify.",
  );
  assert.equal(s.ignored, null);
  const other = speech("Mom, can you get the door?");
  assert.equal(
    await other.transcript(audio, new AbortController().signal),
    "Mom, can you get the door?",
  );
});

test("early steps and captions never see speech that isn't for Opensky", async () => {
  const s = speech("Priya, did you send the slides?");
  s.addressee = (text) => addressed(text);
  assert.equal(await s.listen(audio, new AbortController().signal), "");
  // Only the final words decide what the bar says.
  assert.equal(s.ignored, undefined);
});

test("the check and the wake word are saved settings, off by default", () => {
  assert.equal(setOption({}, "forMe", true).forMe, true);
  assert.equal(setOption({}, "wakeWord", "Sky").wakeWord, "Sky");
  assert.equal(setOption({}, "wakeWord", "").wakeWord, "");
  assert.throws(() => setOption({}, "wakeWord", "a".repeat(25)));
  assert.throws(() => setOption({}, "wakeWord", "<b>"));
});
