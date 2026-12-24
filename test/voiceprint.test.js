const { test } = require("node:test");
const assert = require("node:assert/strict");
const voiceprint = require("../app/voiceprint");

// A made-up talker: a pulse train at their pitch through three resonances
// that move from vowel to vowel, scaled by the length of their vocal tract.
// Enough to tell two talkers apart the way real voices differ, with no
// recordings in the repo.
function random(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}
const vowels = [
  [730, 1090, 2440],
  [270, 2290, 3010],
  [530, 1840, 2480],
  [570, 840, 2410],
  [300, 870, 2240],
  [660, 1720, 2410],
];
function talk({ pitch, tract, seed, seconds = 2.4, rate = 16000 }) {
  const rand = random(seed);
  const n = Math.round(seconds * rate);
  const out = new Float64Array(n);
  const syllable = Math.round(0.22 * rate);
  let phase = 0;
  const state = [0, 0, 0].map(() => [0, 0]);
  let vowel = vowels[0];
  let f0 = pitch;
  for (let i = 0; i < n; i++) {
    const s = i % syllable;
    if (s === 0) {
      vowel = vowels[Math.floor(rand() * vowels.length)];
      f0 = pitch * (0.9 + 0.2 * rand());
    }
    // Voice for most of a syllable, a short gap between.
    const on =
      s < syllable * 0.8 ? Math.sin((Math.PI * s) / (syllable * 0.8)) : 0;
    phase += f0 / rate;
    let x = 0;
    if (phase >= 1) {
      phase -= 1;
      x = 1;
    }
    x = x * on + (rand() - 0.5) * 0.002;
    let y = x;
    for (let k = 0; k < 3; k++) {
      const f = vowel[k] / tract;
      const bw = 80 + 40 * k;
      const r = Math.exp((-Math.PI * bw) / rate);
      const c = 2 * r * Math.cos((2 * Math.PI * f) / rate);
      const [a, b] = state[k];
      const v = y + c * a - r * r * b;
      state[k] = [v, a];
      y = v * (1 - r);
    }
    out[i] = y;
  }
  // At an ordinary microphone level for speech.
  let sum = 0;
  for (const v of out) sum += v * v;
  const gain = 2200 / Math.sqrt(sum / n);
  return Int16Array.from(out, (v) =>
    Math.max(-32768, Math.min(32767, Math.round(v * gain))),
  );
}
const clips = (who, from, count) =>
  Array.from({ length: count }, (_, i) => ({
    samples: talk({ ...who, seed: from + i }),
    rate: 16000,
  }));
const ana = { pitch: 115, tract: 1 };
const ben = { pitch: 220, tract: 0.8 };

test("a voice it was taught matches, another voice doesn't", () => {
  const profile = voiceprint.teach(clips(ana, 1, 5), { strictness: "relaxed" });
  assert.ok(voiceprint.valid(profile));
  for (const { samples } of clips(ana, 100, 6))
    assert.equal(voiceprint.matches(profile, samples, 16000).match, true);
  for (const { samples } of clips(ben, 200, 6))
    assert.equal(voiceprint.matches(profile, samples, 16000).match, false);
});

test("too little voice to judge always gets through, and a broken profile never blocks", () => {
  const profile = voiceprint.teach(clips(ana, 1, 5));
  const short = talk({ ...ben, seed: 9, seconds: 0.25 });
  assert.deepEqual(voiceprint.matches(profile, short, 16000), {
    match: true,
    score: null,
    short: true,
  });
  assert.equal(voiceprint.matches(null, short, 16000).match, true);
  assert.equal(voiceprint.matches({ version: 1 }, short, 16000).match, true);
  for (const bad of [
    null,
    {},
    { ...profile, center: [1, 2] },
    { ...profile, limit: NaN },
  ])
    assert.equal(voiceprint.valid(bad), false);
  assert.equal(voiceprint.teach(clips(ana, 1, 2)), null, "needs three clips");
});

test("teaching hears one sentence after each pause and needs enough voice in it", () => {
  const teacher = new voiceprint.VoiceTeacher({ sentences: 2 });
  const quiet = new Int16Array(320);
  const feed = (samples) => {
    const heard = [];
    for (let i = 0; i + 320 <= samples.length; i += 320) {
      const got = teacher.push(Buffer.from(samples.slice(i, i + 320).buffer));
      if (got) heard.push(got);
    }
    for (let i = 0; i < 40; i++) {
      const got = teacher.push(Buffer.from(quiet.buffer));
      if (got) heard.push(got);
    }
    return heard;
  };
  assert.deepEqual(
    feed(talk({ ...ana, seed: 3, seconds: 0.4 })),
    [],
    "a cough",
  );
  assert.deepEqual(feed(talk({ ...ana, seed: 4, seconds: 4 })), [
    { heard: 1, of: 2 },
  ]);
  assert.deepEqual(feed(talk({ ...ana, seed: 5, seconds: 4 })), [
    { heard: 2, of: 2 },
  ]);
  assert.equal(teacher.done, true);
  assert.equal(teacher.push(Buffer.from(quiet.buffer)), undefined);
  assert.equal(teacher.result(), null, "two sentences are too few to teach");
});

test("a recording from speech.js reads back as its samples and rate", () => {
  const samples = Int16Array.from([1, -2, 300, -32768]);
  const header = Buffer.alloc(44);
  header.writeUInt32LE(16000, 24);
  const url =
    "data:audio/wav;base64," +
    Buffer.concat([header, Buffer.from(samples.buffer)]).toString("base64");
  const read = voiceprint.fromWave(url);
  assert.equal(read.rate, 16000);
  assert.deepEqual([...read.samples], [...samples]);
});
