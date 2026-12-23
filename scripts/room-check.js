// The rooms and in-task sounds of the original Opensky's voice check
// (scripts/check-voice.js), on any computer. That check needs macOS voices and
// the packaged Whisper server. Here the speech is the two recorded commands and
// made-up voices at the same level, and Whisper is replaced by a stand-in that
// hears words exactly when there were some. Real Whisper sometimes makes up
// words for a noise, so in-task interruptions here are a lower bound.
//
//   npm run bench:rooms
//   npm run bench:rooms -- --app ../other-checkout/app
const path = require("node:path");
const { readFileSync } = require("node:fs");
const at = process.argv.indexOf("--app");
const appDir = path.resolve(
  at === -1 ? path.join(__dirname, "../app") : process.argv[at + 1],
);
const { Speech } = require(path.join(appDir, "speech.js"));
const rate = 16000,
  block = rate / 50;
let seed = 7;
const random = () =>
  ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const rooms = {
  quiet: () => random() * 60,
  fan: () => random() * 500 * Math.sqrt(3),
  "loud fan": () => random() * 900 * Math.sqrt(3),
  hum: (i) => Math.sin((i * 2 * Math.PI * 120) / rate) * 700 * Math.SQRT2,
};
const burst = (seconds, level, tone) => (i) => {
  const t = i / rate;
  if (t > seconds) return 0;
  const fade = Math.exp((-4 * t) / seconds);
  return (
    level * fade * (tone ? Math.sin(2 * Math.PI * tone * t) : random() * 1.7)
  );
};
const sounds = {
  door: burst(0.35, 9000),
  "door, low": burst(0.6, 12000, 70),
  cutlery: burst(0.5, 7000, 3100),
  keyboard: (i) => (i % 2600 < 260 ? random() * 6000 : 0) * (i < rate * 1.5),
  cough: burst(0.3, 11000),
};
function fixture(name) {
  const d = readFileSync(
    path.join(__dirname, "../test/fixtures", name + ".pcm"),
  );
  return Float64Array.from({ length: d.length / 2 }, (_, i) =>
    d.readInt16LE(i * 2),
  );
}
// A voice with a pitch that glides and syllables that rise and fall.
function voice(s, f0, syll) {
  const n = Math.round(s * rate),
    x = new Float64Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const f = f0 * (1 + 0.15 * Math.sin(2 * Math.PI * 0.7 * t));
    ph += (2 * Math.PI * f) / rate;
    const env = Math.max(0, Math.sin(Math.PI * syll * t)) ** 0.6;
    let v = 0;
    for (let h = 1; h <= 8; h++) v += Math.sin(h * ph) / h;
    x[i] = v * env;
  }
  return x;
}
function normal(x) {
  let s = 0;
  for (const v of x) s += v * v;
  const g = 3000 / Math.sqrt(s / x.length);
  return x.map((v) => v * g);
}
const spoken = [
  fixture("stop-listening"),
  fixture("daily-report"),
  voice(0.8, 120, 4),
  voice(1.6, 210, 5),
  voice(3, 150, 4.5),
  voice(2.2, 260, 6),
].map(normal);
async function play({
  sound,
  room,
  before = 0,
  after = 1.8,
  working = false,
  speech: isSpeech,
}) {
  const r = { started: 0, requests: [], opened: 0 };
  let busy = working,
    at = 0,
    t = 0;
  const s = new Speech(
    () => {
      s.reset?.();
      r.started++;
      r.startedMs ??= t - at;
      busy = true;
    },
    async (audio, pending) => {
      const text = await s
        .transcript(audio, new AbortController().signal, pending)
        .catch(() => "");
      r.requests.push({ text, ms: t - at });
      busy = false;
    },
    undefined,
    rate,
    () => busy,
  );
  s.useLocalTranscription(
    async () => (isSpeech ? "words here" : ""),
    () => {},
    () => false,
  );
  const lead = Math.round(before * rate),
    total = lead + sound.length + Math.round(after * rate);
  at = ((lead + sound.length) / rate) * 1000;
  for (let i = 0; i + block <= total; i += block) {
    const data = Buffer.alloc(block * 2);
    for (let j = 0; j < block; j++) {
      const v = room(i + j) + (sound[i + j - lead] || 0);
      data.writeInt16LE(
        Math.max(-32768, Math.min(32767, Math.round(v))),
        j * 2,
      );
    }
    const wasActive = s.active;
    s.push(data);
    if (!wasActive && s.active) r.opened++;
    t = ((i + block) / rate) * 1000;
    await new Promise((res) => setImmediate(res));
  }
  for (let k = 0; k < 10; k++) await new Promise((res) => setImmediate(res));
  s.reset();
  return r;
}
(async () => {
  for (const [name, room] of Object.entries(rooms)) {
    const res = [];
    for (const sound of spoken)
      res.push(await play({ sound, room, before: 3.5, speech: true }));
    const whole = res.filter(
      (r) =>
        r.requests.filter((q) => q.text).length === 1 &&
        r.requests.at(-1).ms >= 0,
    );
    const ms = whole.map((r) => r.requests.at(-1).ms).sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        room: name,
        requests: res.length,
        oneWholeRequest: whole.length,
        medianEndMs: ms[ms.length >> 1],
      }),
    );
  }
  const noise = Object.entries(sounds).flatMap(([name, make]) =>
    [1, 0.5, 0.25].map((g) => ({
      name,
      sound: Float64Array.from({ length: rate }, (_, i) => g * make(i)),
    })),
  );
  const kept = [];
  for (const n of noise)
    kept.push(
      await play({
        sound: n.sound,
        room: rooms.quiet,
        before: 0.5,
        working: true,
        speech: false,
      }),
    );
  console.log(
    JSON.stringify({
      sounds: kept.length,
      clipOpened: kept.filter((r) => r.opened).length,
      workInterrupted: kept.filter((r) => r.started).length,
      names: noise.filter((_, i) => kept[i].started).map((n) => n.name),
    }),
  );
  const corr = [];
  for (const sound of spoken)
    corr.push(
      await play({
        sound,
        room: rooms.quiet,
        before: 0.5,
        working: true,
        speech: true,
      }),
    );
  console.log(
    JSON.stringify({
      corrections: corr.length,
      workInterrupted: corr.filter((r) => r.started).length,
    }),
  );
})();
