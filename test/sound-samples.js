// Made-up sounds for testing Wake with a sound. They are rough stand-ins for
// real snaps, whistles and noise, at 16 kHz, as 16-bit sample values.
const rate = 16000;
let seed = 11;
const random = () =>
  ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
const seconds = (s) => new Float32Array(Math.round(s * rate));
// A band of noise around `center` Hz, from a simple resonant filter.
function band(x, center, q = 1) {
  const w = (2 * Math.PI * center) / rate;
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const [b0, b2, a1, a2] = [
    alpha / a0,
    -alpha / a0,
    (-2 * Math.cos(w)) / a0,
    (1 - alpha) / a0,
  ];
  const y = new Float32Array(x.length);
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    y[i] = b0 * x[i] + b2 * x2 - a1 * y1 - a2 * y2;
    [x2, x1, y2, y1] = [x1, x[i], y1, y[i]];
  }
  return y;
}
function burst(s, center, q, decayMs, level) {
  const x = seconds(s);
  for (let i = 0; i < x.length; i++)
    x[i] = random() * Math.exp(-i / ((rate * decayMs) / 1000));
  const y = band(x, center, q);
  let peak = 0;
  for (const v of y) peak = Math.max(peak, Math.abs(v));
  return y.map((v) => (v / peak) * level);
}
const snap = (level = 20000) => burst(0.08, 3000, 1.2, 7, level);
const clap = (level = 20000) => burst(0.12, 1100, 0.7, 18, level);
const knock = (level = 20000) => burst(0.2, 180, 1, 30, level);
const slam = (level = 25000) => burst(0.5, 120, 0.8, 90, level);
const key = (level = 12000) => burst(0.03, 2500, 0.6, 2, level);
function tone(
  s,
  from,
  to,
  level,
  { vibrato = 0, overtones = 0, attack = 0.05, decay = 0 } = {},
) {
  const x = seconds(s);
  let phase = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / rate;
    const f =
      from +
      ((to - from) * i) / x.length +
      vibrato * Math.sin(2 * Math.PI * 5 * t);
    phase += (2 * Math.PI * f) / rate;
    let v = Math.sin(phase);
    for (let h = 2; h <= 1 + overtones; h++) v += Math.sin(h * phase) / h;
    const envelope =
      Math.min(1, t / attack) * (decay ? Math.exp(-t / decay) : 1);
    x[i] = level * envelope * v;
  }
  return x;
}
const whistle = (level = 9000, pitch = 1800) =>
  tone(0.7, pitch, pitch * 1.12, level, { vibrato: 25 });
const beep = (level = 9000) => tone(0.5, 1000, 1000, level, { attack: 0.005 });
const clink = (level = 12000) =>
  tone(0.8, 3200, 3200, level, { attack: 0.002, decay: 0.25 });
const sung = (level = 6000) =>
  tone(1, 600, 640, level, { vibrato: 8, overtones: 4 });
function hiss(s, level) {
  return seconds(s).map(() => level * random());
}
function typing(s, level = 12000) {
  const x = seconds(s);
  for (
    let t = 0;
    t + 480 < x.length;
    t += Math.round(rate * (0.1 + 0.08 * Math.abs(random())))
  )
    x.set(key(level), t);
  return x;
}
function talk(s, level = 6000) {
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
function music(s, level = 2500) {
  const x = seconds(s);
  for (let i = 0; i < x.length; i++) {
    const t = i / rate;
    const beat = (t * 2) % 1 < 0.05 ? random() * 4 : 0;
    x[i] =
      level *
      (Math.sin(2 * Math.PI * 220 * t) +
        Math.sin(2 * Math.PI * 277 * t) +
        Math.sin(2 * Math.PI * 330 * t) +
        beat);
  }
  return x;
}
function join(...parts) {
  const x = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    x.set(p, at);
    at += p.length;
  }
  return x;
}
function mix(a, b) {
  const x = Float32Array.from(a);
  for (let i = 0; i < Math.min(a.length, b.length); i++) x[i] += b[i];
  return x;
}
const quiet = (s) => hiss(s, 30);
// Each 20 ms block as a Buffer, the way the microphone sends them.
function* chunks(x) {
  const size = rate / 50;
  for (let n = 0; n * size < x.length; n++) {
    const data = Buffer.alloc(size * 2);
    for (let i = 0; i < size; i++) {
      const v = Math.round(x[n * size + i] ?? 0);
      data.writeInt16LE(Math.max(-32768, Math.min(32767, v)), i * 2);
    }
    yield data;
  }
}
// Sound placed in a quiet room, with room to decide afterwards.
const scene = (...parts) => join(quiet(1), ...parts, quiet(1));
const wanted = {
  snap: [
    ["a snap", scene(snap())],
    ["a softer snap", scene(snap(8000))],
    ["a snap over a fan", mix(scene(snap()), hiss(3.2, 150))],
    ["a snap with music playing", mix(scene(snap()), music(3.2, 300))],
  ],
  whistle: [
    ["a whistle", scene(whistle())],
    ["a low whistle", scene(whistle(9000, 900))],
    ["a quiet whistle", scene(whistle(2500))],
    ["a whistle over a fan", mix(scene(whistle()), hiss(3.8, 150))],
  ],
};
const unwanted = [
  ["typing", scene(typing(6))],
  ["one key", scene(key())],
  ["a clap", scene(clap())],
  ["a knock", scene(knock())],
  ["a door slam", scene(slam())],
  ["talking", scene(talk(6))],
  ["music", scene(music(6))],
  ["steady hiss", scene(hiss(4, 3000))],
  ["an appliance beep", scene(beep())],
  ["a glass clink", scene(clink())],
  ["someone singing", scene(sung())],
  ["a snap while talking", scene(mix(talk(3), join(quiet(1.5), snap())))],
];
module.exports = {
  rate,
  chunks,
  scene,
  snap,
  clap,
  whistle,
  typing,
  quiet,
  join,
  wanted,
  unwanted,
};
