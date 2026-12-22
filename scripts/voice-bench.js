// How quickly and how reliably Opensky hears where a request ends. Real
// recorded commands and made-up voices play in 20 ms blocks through the
// shipped speech code, alone and over noise. Nothing is sent anywhere, and
// no microphone, key or speech server is needed.
//
//   npm run bench:voice
//   npm run bench:voice -- --app ../other-checkout/app   (compare a version)
//   npm run bench:voice -- --json                          (one line per case)
const { readFileSync } = require("node:fs");
const path = require("node:path");

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};
const appDir = path.resolve(option("--app") || path.join(__dirname, "../app"));
const { Speech } = require(path.join(appDir, "speech.js"));

const rate = 16000;
const size = rate / 50;
const block = 20;
const seconds = (s) => new Float32Array(Math.round(s * rate));
let seed = 7;
const random = () =>
  ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;

function recording(name) {
  const data = readFileSync(
    path.join(__dirname, "../test/fixtures", name + ".pcm"),
  );
  const x = new Float32Array(data.length / 2);
  for (let i = 0; i < x.length; i++) x[i] = data.readInt16LE(i * 2);
  return x;
}
function hiss(s, level) {
  const x = seconds(s);
  for (let i = 0; i < x.length; i++) x[i] = level * random();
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
// A voice that rises and falls between syllables. `floor` is how far it dips:
// 0 goes silent between syllables, 0.6 hardly dips, like fast speech.
function voice(s, level, floor = 0) {
  const x = seconds(s);
  for (let i = 0; i < x.length; i++) {
    const t = i / rate;
    const syllable =
      floor + (1 - floor) * Math.max(0, Math.sin(2 * Math.PI * 4 * t));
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
function pcm(x, n) {
  const data = Buffer.alloc(size * 2);
  for (let i = 0; i < size; i++) {
    const v = Math.round(x[n * size + i] ?? 0);
    data.writeInt16LE(Math.max(-32768, Math.min(32767, v)), i * 2);
  }
  return data;
}

// The local speech server is simulated. It answers `transcribeMs` after it
// is asked, like a real one: nothing before the first word, the first word
// while the person is still talking, and all the words once they've stopped.
async function listen({
  sound,
  words = "",
  whole,
  local,
  speechStart = Infinity,
  speechEnd = Infinity,
  transcribeMs = 160,
}) {
  const heard = { starts: [], ends: [], guesses: [], dropped: [] };
  let now = 0;
  const waiting = [];
  const said = (at) =>
    at < speechStart * 1000 + 300
      ? ""
      : at < speechEnd * 1000
        ? words.split(" ")[0]
        : words;
  const speech = new Speech(
    () => heard.starts.push(now),
    () => heard.ends.push(now),
    () => {},
    rate,
  );
  if (local)
    speech.useLocalTranscription(
      (audio, signal) =>
        new Promise((resolve, reject) => {
          const text = said(now);
          const job = { at: now + transcribeMs, resolve: () => resolve(text) };
          waiting.push(job);
          signal?.addEventListener("abort", () => {
            waiting.splice(waiting.indexOf(job), 1);
            reject(Error("aborted"));
          });
        }),
      null,
      (text) => whole && text === words,
    );
  // "Ask ChatGPT before you finish talking": the words it would start on at a
  // pause, and when talking went on so they were dropped. Older versions
  // never call these.
  speech.guess = (text) => heard.guesses.push({ at: now, text });
  speech.unguess = () => heard.dropped.push(now);
  const blocks = Math.floor(sound.length / size);
  for (let n = 0; n < blocks; n++) {
    now = n * block;
    for (const job of waiting.filter((j) => j.at <= now)) {
      waiting.splice(waiting.indexOf(job), 1);
      job.resolve();
    }
    // Let answers arrive between blocks, as they would on a real clock.
    await new Promise(setImmediate);
    speech.push(pcm(sound, n));
  }
  return heard;
}

const command = recording("stop-listening");
const report = recording("daily-report");
const quiet = (s) => seconds(s);
const tail = 4;
// `speechStart` and `speechEnd` are when the words start and stop, in seconds.
const cases = [
  {
    name: "short command, quiet room",
    sound: join(quiet(1), command, quiet(tail)),
    speechStart: 1,
    speechEnd: 1 + command.length / rate,
    words: "Stop listening",
    whole: true,
  },
  {
    name: "short command over a fan",
    sound: mix(
      hiss(1 + command.length / rate + tail + 2, 600),
      join(quiet(2), command, quiet(tail)),
    ),
    speechStart: 2,
    speechEnd: 2 + command.length / rate,
    words: "Stop listening",
    whole: true,
  },
  {
    name: "short command over music",
    sound: mix(
      chord(2 + command.length / rate + tail, 900),
      join(quiet(2), command, quiet(tail)),
    ),
    speechStart: 2,
    speechEnd: 2 + command.length / rate,
    words: "Stop listening",
    whole: true,
  },
  {
    name: "longer request, quiet room",
    sound: join(quiet(1), report, quiet(tail)),
    speechStart: 1,
    speechEnd: 1 + report.length / rate,
    words: "Run workflow daily report",
    whole: false,
  },
  {
    name: "request with a 0.7 s pause in the middle",
    sound: join(quiet(1), report, quiet(0.7), command, quiet(tail)),
    speechStart: 1,
    speechEnd: 1 + (report.length + command.length) / rate + 0.7,
    words: "Run workflow daily report. Stop listening",
    whole: false,
  },
  {
    name: "8 s of fast speech that hardly dips, over a fan",
    sound: mix(
      hiss(1 + 8 + tail, 600),
      join(quiet(1), voice(8, 2500, 0.6), quiet(tail)),
    ),
    speechStart: 1,
    speechEnd: 9,
    words: "A long request read out quickly without a breath",
    whole: false,
  },
];
const noise = [
  ["steady hiss", hiss(10, 2000)],
  ["loud hiss", hiss(10, 8000)],
  ["typing", typing(10, 20000)],
  ["a bang", join(quiet(1), hiss(0.5, 20000), quiet(3))],
  ["music alone", chord(10, 1500)],
];

// A guess is used when its words are the final ones and talking didn't go
// on after it. How much sooner ChatGPT starts is the time from the guess to
// the end of the request.
const same = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
function guessed(heard, words, end) {
  const last = heard.guesses.at(-1);
  const used =
    !!last &&
    end !== undefined &&
    last.at <= end &&
    !heard.dropped.some((t) => t >= last.at) &&
    same(last.text) === same(words);
  return {
    guesses: heard.guesses.length,
    guessesDropped: heard.guesses.length - (used ? 1 : 0),
    guessUsed: used,
    guessLeadMs: used ? end - last.at : null,
  };
}

function median(list) {
  if (!list.length) return null;
  const s = list.toSorted((a, b) => a - b);
  return (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2;
}

async function main(log = console.log) {
  const rows = [];
  for (const local of [true, false])
    for (const c of cases) {
      const heard = await listen({ ...c, local });
      const speechStart = Math.round(c.speechStart * 1000);
      const speechEnd = Math.round(c.speechEnd * 1000);
      // The request that holds the words is the last one to open before
      // the words end; anything that opened and closed before the first
      // word was noise.
      const opened = heard.starts.filter((t) => t <= speechEnd);
      const start = opened.at(-1);
      const end = heard.ends.find((t) => start !== undefined && t >= start);
      const after = heard.ends.filter((t) => t > speechStart);
      rows.push({
        case: c.name,
        voice: local ? "on this computer" : "heard by the AI",
        started: start !== undefined,
        endedOnce: after.length === 1,
        cutOff: end !== undefined && end < speechEnd - 100,
        endMs: end === undefined ? null : end - speechEnd,
        noiseStarts: heard.starts.filter((t) => t < speechStart - 300).length,
        ...(local && guessed(heard, c.words, end)),
      });
    }
  // Noise that opens a request sends it to be heard, which costs a call.
  // Music already playing when the microphone opens may open one short
  // request before it becomes the background (PRODUCT.md, "Sound that isn’t you"); more
  // than that, or one that stays open, is a failure.
  const falseStarts = [];
  const brief = [];
  for (const [name, sound] of noise) {
    const heard = await listen({ sound, local: true });
    const open = heard.starts.map((t, i) => (heard.ends[i] ?? Infinity) - t);
    const row = { case: name, noise: true, opened: open.length, openMs: open };
    if (open.length === 1 && open[0] < 3000) brief.push(name);
    else if (open.length) falseStarts.push(name);
    rows.push(row);
  }
  if (args.includes("--json")) for (const row of rows) log(JSON.stringify(row));
  const speech = rows.filter((r) => !r.noise);
  const missed = speech.filter((r) => !r.started || !r.endedOnce);
  const cut = speech.filter((r) => r.cutOff);
  const summary = {
    app: path.relative(process.cwd(), appDir) || ".",
    cases: speech.length,
    heardCorrectly: speech.length - missed.length - cut.length,
    missedOrSplit: missed.map((r) => `${r.case} (${r.voice})`),
    cutOff: cut.map((r) => `${r.case} (${r.voice})`),
    falseStarts,
    openedBriefly: brief,
    noiseBeforeWords: rows.reduce((n, r) => n + (r.noiseStarts ?? 0), 0),
    // Only with speech turned into text here and the setting on.
    askEarly: {
      guesses: speech.reduce((n, r) => n + (r.guesses ?? 0), 0),
      used: speech.filter((r) => r.guessUsed).length,
      dropped: speech.reduce((n, r) => n + (r.guessesDropped ?? 0), 0),
      medianLeadMs: median(
        speech.filter((r) => r.guessUsed).map((r) => r.guessLeadMs),
      ),
    },
    // Speech meant for someone else, measured on written transcripts.
    forMe: forMe(),
    soundWake: soundWake(),
    medianEndMs: {
      "on this computer": median(
        speech
          .filter((r) => r.voice === "on this computer" && !r.cutOff)
          .map((r) => r.endMs)
          .filter((n) => n !== null),
      ),
      "heard by the AI": median(
        speech
          .filter((r) => r.voice === "heard by the AI" && !r.cutOff)
          .map((r) => r.endMs)
          .filter((n) => n !== null),
      ),
    },
  };
  if (!args.includes("--json")) {
    for (const r of speech)
      log(
        `${r.started && r.endedOnce && !r.cutOff ? "ok  " : "FAIL"} ${r.voice.padEnd(17)} ${r.case}: ${
          r.endMs === null
            ? "never ended"
            : r.cutOff
              ? `cut off ${-r.endMs} ms before the end`
              : `ended ${r.endMs} ms after the last word`
        }${
          r.guesses
            ? r.guessUsed
              ? `; asking early starts ${r.guessLeadMs} ms sooner` +
                (r.guessesDropped ? ` (${r.guessesDropped} dropped)` : "")
              : `; ${r.guessesDropped} early ${r.guessesDropped === 1 ? "try" : "tries"} dropped`
            : ""
        }`,
      );
    for (const [name] of noise)
      log(
        `${falseStarts.includes(name) ? "FAIL" : "ok  "} noise only        ${name}: ${
          falseStarts.includes(name)
            ? "started listening"
            : brief.includes(name)
              ? "opened once briefly, then ignored"
              : "ignored"
        }`,
      );
  }
  log(JSON.stringify(summary));
  return summary;
}

// How often speech that wasn't for Opensky would act (false starts), and how
// often a real request would be ignored (missed), with the check off, on, and
// with a wake word said before each real request.
function forMe() {
  let addressed;
  try {
    ({ addressed } = require(path.join(appDir, "addressed.js")));
  } catch {
    return null;
  }
  const { cases } = JSON.parse(
    readFileSync(path.join(__dirname, "../test/fixtures/addressed.json")),
  );
  const count = (pass) => ({
    falseStarts: cases.filter((c) => !c.forMe && pass(c)).length,
    missed: cases.filter((c) => c.forMe && !pass(c)).length,
  });
  return {
    cases: cases.length,
    notForMe: cases.filter((c) => !c.forMe).length,
    off: count(() => true),
    on: count((c) => !addressed(c.text).ignored),
    wakeWord: count(
      (c) =>
        !addressed(c.forMe ? "Sky, " + c.text : c.text, { wake: "Sky" })
          .ignored,
    ),
  };
}

// Wake with a sound, on made-up snaps, whistles and noise: how many of the
// chosen sound are missed, and how many other sounds would wake Opensky.
// "Loudness only" is the simple way, any sudden jump of 20 dB, for comparison.
function soundWake() {
  let wake;
  try {
    wake = require(path.join(appDir, "sound-wake.js"));
  } catch {
    return null;
  }
  const samples = require("../test/sound-samples");
  const { SoundWake, SoundTeacher, cleanTemplate } = wake;
  const run = (ear, x) => {
    let n = 0;
    for (const b of samples.chunks(x)) if (ear.push(b)) n++;
    return n;
  };
  const jumps = {
    push(bytes) {
      let e = 0;
      for (let i = 0; i < bytes.length; i += 2) e += bytes.readInt16LE(i) ** 2;
      const was = this.last ?? e;
      this.last = e;
      if (this.rest > 0) return !!this.rest--;
      if (e < was * 100 || e < 1e6) return false;
      this.rest = 50;
      return true;
    },
  };
  const loudness = () => Object.create(jumps);
  const all = [
    ...samples.unwanted,
    ...samples.wanted.snap,
    ...samples.wanted.whistle,
  ];
  const score = (make, wanted, skip = []) => {
    const own = new Set([...wanted.map(([name]) => name), ...skip]);
    const others = all.filter(([name]) => !own.has(name));
    return {
      wanted: wanted.length,
      missed: wanted
        .filter(([, x]) => run(make(), x) === 0)
        .map(([name]) => name),
      falseWakes: others
        .filter(([, x]) => run(make(), x) > 0)
        .map(([name]) => name),
      of: others.length,
    };
  };
  const ear = (sound, template) => () =>
    new SoundWake({ rate: samples.rate, sound, template });
  const teacher = new SoundTeacher({ rate: samples.rate });
  const gap = samples.quiet(1);
  for (const b of samples.chunks(
    samples.scene(samples.clap(), gap, samples.clap(), gap, samples.clap()),
  ))
    teacher.push(b);
  const clap = cleanTemplate(teacher.result());
  const claps = Array.from({ length: 20 }, (_, i) => [
    "taught clap " + (i + 1),
    samples.scene(samples.clap()),
  ]);
  const taught = score(ear("mine", clap), claps, ["a clap"]);
  const start = process.hrtime.bigint();
  const timing = new SoundWake({ rate: samples.rate, sound: "snap" });
  let count = 0;
  for (const [, x] of all)
    for (const b of samples.chunks(x)) {
      timing.push(b);
      count++;
    }
  // On Windows and Mac the computer says when a key last went down. For the
  // key sounds here, a key went down as the sound began; for everything
  // else, nothing was pressed.
  const keyed = (x, pressed) => {
    const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const onsetMs =
      (x.findIndex((v) => Math.abs(v) > peak * 0.1) / samples.rate) * 1000;
    let made;
    made = new SoundWake({
      rate: samples.rate,
      sound: "snap",
      pressedAgo: () => (pressed ? made.sounds.time * 20 - onsetMs + 30 : null),
    });
    return made;
  };
  const keySound = (name) => /key|typing/.test(name);
  const others = all.filter(
    ([name]) => !samples.wanted.snap.some(([own]) => own === name),
  );
  const snapWithKeys = {
    wanted: samples.wanted.snap.length,
    missed: samples.wanted.snap
      .filter(([, x]) => run(keyed(x, false), x) === 0)
      .map(([name]) => name),
    falseWakes: others
      .filter(([name, x]) => run(keyed(x, keySound(name)), x) > 0)
      .map(([name]) => name),
    of: others.length,
  };
  return {
    snap: score(ear("snap"), samples.wanted.snap),
    snapWithKeys,
    whistle: score(ear("whistle"), samples.wanted.whistle),
    taughtClap: taught,
    loudnessOnly: score(loudness, samples.wanted.snap),
    msPer20msBlock: +(
      Number(process.hrtime.bigint() - start) /
      1e6 /
      count
    ).toFixed(3),
  };
}

if (require.main === module)
  main().then((s) => {
    if (s.missedOrSplit.length || s.cutOff.length || s.falseStarts.length)
      process.exitCode = 1;
  });
module.exports = { main, listen };
