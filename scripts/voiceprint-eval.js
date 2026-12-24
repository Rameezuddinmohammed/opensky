// Measures "Only my voice" on real recordings of several people:
//   node scripts/voiceprint-eval.js <folder of digit_speaker_index.wav files>
// It was run on the Free Spoken Digit Dataset (six adult men, 8 kHz). Each
// person in turn teaches it with five clips of four digits, then it hears
// clips of three digits from them and from everyone else. It reports how
// often it shut the person out, how often it let someone else in, and the
// rate where those two are equal.
const fs = require("node:fs");
const path = require("node:path");
const { teach, matches, embed, distance } = require("../app/voiceprint");

const folder = process.argv[2];
if (!folder) {
  console.error("Give the folder of recordings.");
  process.exit(2);
}
function read(file) {
  const b = fs.readFileSync(file);
  let at = 12,
    rate = 8000,
    data = null;
  while (at + 8 <= b.length) {
    const id = b.toString("ascii", at, at + 4);
    const size = b.readUInt32LE(at + 4);
    if (id === "fmt ") rate = b.readUInt32LE(at + 12);
    if (id === "data") data = b.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size & 1);
  }
  const s = new Int16Array(data.length >> 1);
  for (let i = 0; i < s.length; i++) s[i] = data.readInt16LE(i * 2);
  return { s, rate };
}
// Opensky hears at 16 kHz or more. Bring the 8 kHz files up to 16 kHz.
function up(s) {
  const out = new Int16Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    out[2 * i] = s[i];
    out[2 * i + 1] = i + 1 < s.length ? (s[i] + s[i + 1]) >> 1 : s[i];
  }
  return out;
}
const join = (parts) => {
  const gap = new Int16Array(1600);
  const all = [];
  for (const p of parts) all.push(p, gap);
  const out = new Int16Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const people = {};
for (const name of fs.readdirSync(folder)) {
  const m = /^(\d)_([a-z]+)_(\d+)\.wav$/.exec(name);
  if (!m) continue;
  const [, digit, who, index] = m;
  (people[who] ??= []).push({
    digit: +digit,
    index: +index,
    file: path.join(folder, name),
  });
}
const clip = (who, from, count, digits) => {
  const files = people[who]
    .filter((f) => f.index >= from && f.index < from + count)
    .sort((a, b) => a.index - b.index || a.digit - b.digit);
  const out = [];
  for (let i = 0; i + digits <= files.length; i += digits)
    out.push(join(files.slice(i, i + digits).map((f) => up(read(f.file).s))));
  return out;
};
const names = Object.keys(people).sort();
const strictness = process.argv[3] || "balanced";
// Which recordings teach and which test. The defaults are the ones the
// limits were set on. "held-out" uses recordings that played no part in that.
const heldOut = process.argv[4] === "held-out";
const [teachFrom, testFrom] = heldOut ? [20, 30] : [0, 10];
let rejected = 0,
  genuine = 0,
  admitted = 0,
  impostor = 0;
const scores = [];
for (const owner of names) {
  const lessons = clip(owner, teachFrom, 2, 4).slice(0, 5);
  const profile = teach(
    lessons.map((samples) => ({ samples, rate: 16000 })),
    { strictness },
  );
  for (const who of names) {
    const tests = clip(who, testFrom, 20, 3).slice(0, heldOut ? 60 : 20);
    for (const samples of tests) {
      const v = embed(samples, 16000);
      if (!v) continue;
      const d = distance(profile, v);
      const ok = matches(profile, samples, 16000).match;
      scores.push({ d: d / profile.limit, same: who === owner });
      if (who === owner) {
        genuine++;
        if (!ok) rejected++;
      } else {
        impostor++;
        if (ok) admitted++;
      }
    }
  }
}
// Equal error rate over a shared threshold on distance ÷ limit.
let eer = 1;
for (let t = 0.2; t <= 3; t += 0.01) {
  const frr =
    scores.filter((s) => s.same && s.d > t).length /
    scores.filter((s) => s.same).length;
  const far =
    scores.filter((s) => !s.same && s.d <= t).length /
    scores.filter((s) => !s.same).length;
  if (Math.abs(frr - far) < 0.02) eer = Math.min(eer, (frr + far) / 2);
}
const pct = (a, b) => ((100 * a) / b).toFixed(1) + "%";
console.log(
  JSON.stringify(
    {
      strictness,
      recordings: heldOut ? "held-out" : "tuning",
      people: names.length,
      ownClips: genuine,
      otherClips: impostor,
      shutOut: pct(rejected, genuine),
      letIn: pct(admitted, impostor),
      equalErrorRate: (100 * eer).toFixed(1) + "%",
    },
    null,
    1,
  ),
);
