const test = require("node:test");
const assert = require("node:assert/strict");
const { Speech, pitch } = require("../app/speech");
const { finished } = require("../app/early");

// Made-up sound at 24 kHz, in 20 ms blocks of 480 samples.
const rate = 24000;
const size = rate / 50;
const seconds = (s) => new Float32Array(Math.round(s * rate));
let seed = 1;
const random = () =>
  ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
function hiss(s, level) {
  const x = seconds(s);
  for (let i = 0; i < x.length; i++) x[i] = level * random();
  return x;
}
function rumble(s, level) {
  const x = seconds(s);
  let y = 0;
  for (let i = 0; i < x.length; i++) {
    y = 0.995 * y + random();
    x[i] = (level * y) / 15;
  }
  return x;
}
function typing(s, level) {
  const x = seconds(s);
  for (let t = 0; t < x.length; t += Math.round(rate * 0.12))
    for (let k = 0; k < rate * 0.008 && t + k < x.length; k++)
      x[t + k] = level * random() * Math.exp(-k / (rate * 0.002));
  return x;
}
function chord(s, level) {
  const x = seconds(s);
  for (let i = 0; i < x.length; i++) {
    const t = i / rate;
    x[i] =
      level *
      (Math.sin(2 * Math.PI * 220 * t) +
        Math.sin(2 * Math.PI * 277 * t) +
        Math.sin(2 * Math.PI * 330 * t));
  }
  return x;
}
// A voice: a 140 Hz pitch with its overtones, rising and falling in
// syllables, with short gaps between words.
function voice(s, level) {
  const x = seconds(s);
  for (let i = 0; i < x.length; i++) {
    const t = i / rate;
    const syllable = Math.max(0, Math.sin(2 * Math.PI * 4 * t));
    let sum = 0;
    for (let h = 1; h <= 8; h++) sum += Math.sin(2 * Math.PI * 140 * h * t) / h;
    x[i] = level * syllable * sum;
  }
  return x;
}
function join(...parts) {
  const x = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) x.set(p, (at += p.length) - p.length);
  return x;
}
function mix(a, b) {
  const x = Float32Array.from(a);
  for (let i = 0; i < Math.min(a.length, b.length); i++) x[i] += b[i];
  return x;
}
function block(x, n) {
  const data = Buffer.alloc(size * 2);
  for (let i = 0; i < size; i++) {
    const v = Math.round(x[n * size + i] ?? 0);
    data.writeInt16LE(Math.max(-32768, Math.min(32767, v)), i * 2);
  }
  return data;
}
function listen(x) {
  const heard = { starts: [], ends: [] };
  let n = 0;
  const speech = new Speech(
    () => heard.starts.push(n * 20),
    () => heard.ends.push(n * 20),
    () => {},
    rate,
  );
  for (; n < Math.floor(x.length / size); n++) speech.push(block(x, n));
  return heard;
}

test("a voice has a pitch; hiss, rumble and clicks don't", () => {
  const check = (x) => {
    let before = new Float32Array(0);
    let voiced = 0;
    for (let n = 0; n < 50; n++) {
      const result = pitch(block(x, n), before, rate);
      before = result.samples;
      voiced += result.voiced;
    }
    return voiced;
  };
  assert.ok(check(voice(1, 3000)) > 15, "voice");
  assert.ok(check(hiss(1, 3000)) < 5);
  assert.ok(check(rumble(1, 3000)) < 5);
  assert.ok(check(typing(1, 20000)) < 5);
});

test("steady noise, typing and a bang never start listening", () => {
  for (const [name, x] of Object.entries({
    hiss: hiss(10, 2000),
    "loud hiss": hiss(10, 8000),
    rumble: rumble(10, 3000),
    typing: typing(10, 20000),
    bang: join(seconds(1), hiss(0.5, 20000), seconds(2)),
  }))
    assert.deepEqual(listen(x).starts, [], name);
});

test("speech still starts in a quiet room and over a fan", () => {
  const quiet = listen(join(seconds(1), voice(2, 2500), seconds(2)));
  assert.equal(quiet.starts.length, 1);
  assert.ok(quiet.starts[0] >= 1000 && quiet.starts[0] <= 1200);
  assert.equal(quiet.ends.length, 1);
  const noisy = listen(
    mix(hiss(8, 1000), join(seconds(4), voice(2, 4000), seconds(2))),
  );
  assert.equal(noisy.starts.length, 1);
  assert.ok(noisy.starts[0] >= 4000 && noisy.starts[0] <= 4300);
  assert.equal(noisy.ends.length, 1);
});

test("steady music becomes the background within about a second", () => {
  // Music has a pitch too, so it may start one request when the microphone
  // opens, but it can't hold the request open.
  const music = listen(chord(10, 1500));
  assert.ok(music.starts.length <= 1);
  assert.equal(music.ends.length, music.starts.length);
  if (music.ends.length) assert.ok(music.ends[0] < 3000, String(music.ends));
  // A voice clearly louder than the music still gets through.
  const over = listen(
    mix(chord(9, 800), join(seconds(5), voice(2, 6000), seconds(2))),
  );
  assert.ok(
    over.starts.some((t) => t >= 5000 && t <= 5300),
    String(over.starts),
  );
});

test("a long sentence that hardly dips isn't cut off", () => {
  // A voice in an echoing room: between syllables it only falls to 60%.
  const x = seconds(6);
  for (let i = 0; i < x.length; i++) {
    const t = i / rate;
    const syllable = 0.6 + 0.4 * Math.max(0, Math.sin(2 * Math.PI * 4 * t));
    let sum = 0;
    for (let h = 1; h <= 8; h++) sum += Math.sin(2 * Math.PI * 140 * h * t) / h;
    x[i] = 4000 * syllable * sum;
  }
  for (const fan of [0, 1000]) {
    const heard = listen(mix(hiss(10, fan), join(seconds(1), x, seconds(3))));
    assert.equal(heard.starts.length, 1, String(fan));
    assert.equal(heard.ends.length, 1, String(fan));
    // It ends after the sentence, not in the middle of it.
    assert.ok(heard.ends[0] >= 7000, String(heard.ends));
  }
});

test("a finished sentence can end after a shorter pause", () => {
  for (const text of [
    "What is on my screen right now.",
    "Search for flights to Goa!",
    "Is it raining?",
    'Type "hello".',
  ])
    assert.equal(finished(text), true, text);
  for (const text of [
    "Open Chrome and.",
    "Search for flights to.",
    "Send it to the",
    "Write an email about...",
    "Open Chrome, um.",
    "Scroll down",
  ])
    assert.equal(finished(text), false, text);
  assert.equal(finished("Ouvre Chrome.", "fr"), false);
});

test("Speech waits less after a finished sentence than one that trails off", async () => {
  for (const [text, pause] of [
    ["What is on my screen right now.", 35],
    ["Open Chrome and.", 60],
  ]) {
    let ended = false;
    const speech = new Speech(
      () => {},
      () => (ended = true),
      () => {},
      16000,
    );
    speech.useLocalTranscription(
      async () => text,
      null,
      () => false,
      {
        finished: (words) => finished(words),
        ready: () => false,
      },
    );
    const loud = Buffer.alloc(16000 / 25, 20);
    const quiet = Buffer.alloc(16000 / 25);
    for (let i = 0; i < 20; i++) speech.push(loud);
    for (let i = 0; i < pause - 1; i++) {
      speech.push(quiet);
      await new Promise(setImmediate);
    }
    assert.equal(ended, false, text);
    speech.push(quiet);
    await new Promise(setImmediate);
    assert.equal(ended, true, text);
  }
});

// The real-app run speaks with a tone. A tone that never moves for over a
// second is a fan by design; one that rises and falls like syllables is a
// voice, and must reach Whisper whole.
test("a voice-like tone that rises and falls is heard; a flat one is the room", () => {
  const block = (amp, t0, syllables) => {
    const b = Buffer.alloc(size * 2);
    for (let i = 0; i < size; i++) {
      const t = (t0 + i) / rate;
      const env = syllables ? 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t) : 1;
      b.writeInt16LE(
        Math.round(amp * env * 32767 * Math.sin(2 * Math.PI * 300 * t)),
        i * 2,
      );
    }
    return b;
  };
  const heard = (ms, syllables) => {
    let sent = 0;
    const speech = new Speech(
      () => {},
      (audio) => (sent = audio.length),
      null,
      rate,
      () => false,
    );
    let t = 0;
    const push = (amp, count, s) => {
      for (let k = 0; k < count; k++, t += size) speech.push(block(amp, t, s));
    };
    push(0.001, 100, false);
    push(0.3, ms / 20, syllables);
    push(0.001, 150, false);
    return sent / 2 / rate;
  };
  assert.ok(heard(1200, true) > 1.2);
  assert.ok(heard(3000, true) > 3);
  assert.ok(heard(1200, false) < 0.5);
});
