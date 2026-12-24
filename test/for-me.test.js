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

test("Stop in Hindi, Urdu or Telugu gets through, and long requests in them aren't chatter", () => {
  for (const text of ["ఆపు", "ఆగండి", "रुको!", "Ruko.", "رکو", "aapu"]) {
    assert.deepEqual(addressed(text), { text }, text);
    assert.deepEqual(addressed(text, { wake: "Sky" }), { text }, text);
  }
  // The long-talk rule knows only English words.
  const hindi =
    "मेरे ईमेल में जो कल का बिल आया है उसे खोलकर उसकी कुल रकम देखो और फिर उसे उस शीट में सही पंक्ति में डाल दो जो खुली है";
  assert.equal(addressed(hindi).ignored, undefined);
  const roman =
    "kal jo bill aaya tha mere email mein usko kholo aur uski total amount us sheet mein sahi jagah pe daal do jo abhi khuli hai";
  assert.equal(addressed(roman).ignored, undefined);
  // Long English talk that asks for nothing is still chatter.
  const talk =
    "so yesterday we went to the market and there was this huge crowd near the station and everyone was waiting for the bus that never came at all";
  assert.equal(addressed(talk).ignored, "chatter");
});

test("a wake word in any language is found and taken off", () => {
  // \b knows only English letters, so these never woke Opensky.
  const cases = [
    ["Zoë", "Zoë open mail", "open mail"],
    ["Chloé", "hey Chloé, open mail", "open mail"],
    ["जार्विस", "जार्विस मेल खोलो", "मेल खोलो"],
    ["రాము", "రాము మెయిల్ తెరువు", "మెయిల్ తెరువు"],
  ];
  for (const [wake, said, text] of cases)
    assert.deepEqual(addressed(said, { wake }), { text }, wake);
  // A longer word that starts with it is still someone else.
  assert.equal(addressed("Zoëy open mail", { wake: "Zoë" }).ignored, "wake");
  assert.equal(addressed("రాముడు open", { wake: "రాము" }).ignored, "wake");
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

test("with the check on, Whisper says when it doubts its own words", async () => {
  const { transcribe } = require("../app/local-services");
  const wav = "data:audio/wav;base64,UklGRg==";
  const asked = [];
  const reply =
    (segments) =>
    async (_url, { body }) => {
      asked.push(body.get("response_format"));
      return {
        ok: true,
        json: async () => ({ text: "open spotify", segments }),
      };
    };
  const signal = new AbortController().signal;
  const sure = {};
  await transcribe(
    wav,
    reply([{ avg_logprob: -0.2, no_speech_prob: 0.01 }]),
    signal,
    "en",
    undefined,
    sure,
  );
  assert.equal(sure.doubtful, false);
  const unsure = {};
  await transcribe(
    wav,
    reply([
      { avg_logprob: -1.3, no_speech_prob: 0.2 },
      { avg_logprob: -0.7, no_speech_prob: 0.8 },
    ]),
    signal,
    "en",
    undefined,
    unsure,
  );
  assert.equal(unsure.doubtful, true);
  // One clear part is enough to trust the words.
  const mixed = {};
  await transcribe(
    wav,
    reply([
      { avg_logprob: -1.3, no_speech_prob: 0.2 },
      { avg_logprob: -0.3, no_speech_prob: 0.1 },
    ]),
    signal,
    "en",
    undefined,
    mixed,
  );
  assert.equal(mixed.doubtful, false);
  // Without the check, the request is as before.
  assert.equal(await transcribe(wav, reply([]), signal, "en"), "open spotify");
  assert.deepEqual(asked, [
    "verbose_json",
    "verbose_json",
    "verbose_json",
    "json",
  ]);
});

test("speech passes Whisper's doubt to the check", async () => {
  const s = new Speech(
    () => {},
    () => {},
    () => {},
    16000,
  );
  s.useLocalTranscription(async (_audio, _signal, sure) => {
    sure.doubtful = true;
    return "open spotify";
  });
  s.addressee = (text, sure) =>
    sure?.doubtful ? { text: "", ignored: "unsure" } : addressed(text);
  assert.equal(await s.transcript(audio, new AbortController().signal), "");
  assert.equal(s.ignored, "unsure");
});

test("with only my voice on, another voice becomes no words before Whisper runs", async () => {
  let asked = 0;
  const s = new Speech(
    () => {},
    () => {},
    () => {},
    16000,
  );
  s.useLocalTranscription(async () => {
    asked++;
    return "Open my email.";
  });
  s.speaker = () => false;
  const signal = new AbortController().signal;
  assert.equal(await s.transcript(audio, signal), "");
  assert.equal(s.ignored, "voice");
  assert.equal(asked, 0);
  s.speaker = () => true;
  assert.equal(await s.transcript(audio, signal), "Open my email.");
  assert.equal(s.ignored, null, "a later clip starts fresh");
});
