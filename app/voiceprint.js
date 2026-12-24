// "Only my voice": a voiceprint made and kept on this computer, with no model
// to download. Each clip becomes a short list of numbers that describe the
// shape of a voice: the average of its tone colour (mel cepstrum from 80 Hz
// to 4 kHz, which every microphone rate here covers) and its usual pitch. Teaching it takes a few short sentences. A clip then matches when
// it is close enough to what was taught, measured against how much the
// person's own clips varied while teaching.
//
// It is a classic method, not a neural speaker model, so it can be wrong. It
// tells one person from another well with the same microphone in the same
// room, and is weakest with very short clips or a voice much like theirs.

const BANDS = 24;
const CEPS = 10; // c1..c10. c0 is loudness, which says nothing about who.
const LOW = 80;
const HIGH = 4000;

const plans = new Map();
function plan(n) {
  if (plans.has(n)) return plans.get(n);
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) {
    cos[k] = Math.cos((2 * Math.PI * k) / n);
    sin[k] = -Math.sin((2 * Math.PI * k) / n);
  }
  const p = { cos, sin };
  plans.set(n, p);
  return p;
}
// Power spectrum of one frame, already windowed, length a power of two.
function power(frame) {
  const n = frame.length;
  const { cos, sin } = plan(n);
  const re = Float64Array.from(frame);
  const im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len *= 2) {
    const step = n / len;
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const wr = cos[k * step];
        const wi = sin[k * step];
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
  }
  const out = new Float64Array(n / 2 + 1);
  for (let k = 0; k <= n / 2; k++) out[k] = re[k] * re[k] + im[k] * im[k];
  return out;
}
const mel = (f) => 2595 * Math.log10(1 + f / 700);
const unmel = (m) => 700 * (10 ** (m / 2595) - 1);
const banks = new Map();
function filters(n, rate) {
  const key = n + ":" + rate;
  if (banks.has(key)) return banks.get(key);
  const edges = [];
  for (let i = 0; i < BANDS + 2; i++)
    edges.push(
      (unmel(mel(LOW) + ((mel(HIGH) - mel(LOW)) * i) / (BANDS + 1)) * n) / rate,
    );
  const bank = [];
  for (let b = 0; b < BANDS; b++) {
    const [l, c, r] = [edges[b], edges[b + 1], edges[b + 2]];
    const weights = [];
    for (let k = Math.floor(l); k <= Math.ceil(r); k++) {
      const w = k < c ? (k - l) / (c - l) : (r - k) / (r - c);
      if (w > 0) weights.push([k, w]);
    }
    bank.push(weights);
  }
  const dct = [];
  for (let c = 1; c <= CEPS; c++) {
    const row = new Float64Array(BANDS);
    for (let b = 0; b < BANDS; b++)
      row[b] = Math.cos((Math.PI * c * (b + 0.5)) / BANDS);
    dct.push(row);
  }
  const made = { bank, dct };
  banks.set(key, made);
  return made;
}
// Autocorrelation pitch of one frame, 70 to 400 Hz, or 0 when unvoiced.
function framePitch(x, rate) {
  const near = Math.floor(rate / 400);
  const far = Math.min(Math.ceil(rate / 70), x.length - 1);
  let energy = 0;
  for (let i = 0; i < x.length; i++) energy += x[i] * x[i];
  if (!energy) return 0;
  let best = 0,
    lag = 0;
  for (let l = near; l <= far; l++) {
    let both = 0,
      a = 0,
      b = 0;
    for (let i = 0; i + l < x.length; i++) {
      both += x[i] * x[i + l];
      a += x[i] * x[i];
      b += x[i + l] * x[i + l];
    }
    const r = a && b ? both / Math.sqrt(a * b) : 0;
    if (r > best) [best, lag] = [r, l];
  }
  return best > 0.6 && lag ? rate / lag : 0;
}
// The tone colour of each voiced 10 ms step, and the pitches found. `samples`
// holds 16-bit PCM numbers at `rate`. Null when there's too little voice.
function frames(samples, rate) {
  const size = Math.round(rate * 0.025);
  const hop = Math.round(rate * 0.01);
  let n = 1;
  while (n < size) n *= 2;
  const { bank, dct } = filters(n, rate);
  const window = new Float64Array(size);
  for (let i = 0; i < size; i++)
    window[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (size - 1));
  const frames = [];
  let loudest = 0;
  for (let start = 0; start + size <= samples.length; start += hop) {
    const frame = new Float64Array(n);
    let e = 0;
    for (let i = 0; i < size; i++) {
      // Pre-emphasis lifts the upper bands, where voices differ most.
      const s =
        samples[start + i] - 0.97 * (start + i ? samples[start + i - 1] : 0);
      frame[i] = s * window[i];
      e += s * s;
    }
    e /= size;
    loudest = Math.max(loudest, e);
    frames.push({ frame, e, start });
  }
  // Keep the voice: within 30 dB of the loudest part and above the hiss of
  // a quiet room.
  const voiced = frames.filter((f) => f.e > loudest / 1000 && f.e > 2500);
  if (voiced.length < 40) return null;
  const ceps = [];
  const pitches = [];
  const pitchWindow = Math.round(rate * 0.04);
  for (const { frame, start } of voiced) {
    const spectrum = power(frame);
    const logs = bank.map((weights) => {
      let sum = 1e-3;
      for (const [k, w] of weights) sum += spectrum[k] * w;
      return Math.log(sum);
    });
    ceps.push(
      dct.map((row) => {
        let s = 0;
        for (let b = 0; b < BANDS; b++) s += row[b] * logs[b];
        return s;
      }),
    );
    if (start + pitchWindow <= samples.length) {
      const f = framePitch(samples.subarray(start, start + pitchWindow), rate);
      if (f) pitches.push(Math.log(f));
    }
  }
  return { ceps, pitches };
}
// Returns null when there's too little voice in it to judge.
function embed(samples, rate) {
  const found = frames(samples, rate);
  if (!found) return null;
  const { ceps, pitches } = found;
  const mean = new Array(CEPS).fill(0);
  for (const c of ceps) for (let i = 0; i < CEPS; i++) mean[i] += c[i];
  for (let i = 0; i < CEPS; i++) mean[i] /= ceps.length;
  pitches.sort((a, b) => a - b);
  const median = pitches.length >= 10 ? pitches[pitches.length >> 1] : 0;
  return [...mean, median];
}
const PITCH = CEPS;
// Each number's own scale, so no single one decides. These are the typical
// spread between different adults' clips; the person's own spread, when
// larger, takes over.
const SCALE = [...new Array(CEPS).fill(0).map((_, i) => 6 / (1 + i / 4)), 0.12];
// How far a clip is from what was taught. 0 is the same.
function distance(profile, vector) {
  let sum = 0,
    count = 0;
  for (let i = 0; i < vector.length; i++) {
    if (i === PITCH && !(vector[i] && profile.center[i])) continue;
    const scale = Math.max(SCALE[i] * 0.6, profile.spread[i] || 0);
    sum += ((vector[i] - profile.center[i]) / scale) ** 2;
    count++;
  }
  return Math.sqrt(sum / count);
}
// Teach from several clips, one sentence each. Returns null if the clips
// hold too little voice.
function teach(clips, { strictness = "balanced" } = {}) {
  const vectors = clips.map(({ samples, rate }) => embed(samples, rate));
  const good = vectors.filter(Boolean);
  if (good.length < 3) return null;
  const size = good[0].length;
  const center = new Array(size).fill(0);
  for (let i = 0; i < size; i++) {
    const values = good.map((v) => v[i]).filter((v) => i !== PITCH || v);
    center[i] = values.length
      ? values.reduce((a, b) => a + b, 0) / values.length
      : 0;
  }
  const spread = new Array(size).fill(0);
  for (let i = 0; i < size; i++) {
    const values = good.map((v) => v[i]).filter((v) => i !== PITCH || v);
    if (values.length > 1)
      spread[i] = Math.sqrt(
        values.reduce((a, v) => a + (v - center[i]) ** 2, 0) /
          (values.length - 1),
      );
  }
  // The limit was set on recordings of six people (scripts/voiceprint-eval.js).
  // Their own clips reached up to about 1.4 there, other people's from 1.2.
  const limit = LIMITS[strictness] ?? LIMITS.balanced;
  return { version: 1, center, spread, limit };
}
const LIMITS = { relaxed: 1.7, balanced: 1.5, strict: 1.35 };
// Whether this clip is the taught voice. Too little voice to judge counts as
// a match, so a short "stop" or "yes" always gets through.
function matches(profile, samples, rate, strictness) {
  if (!valid(profile)) return { match: true, score: null };
  const vector = embed(samples, rate);
  if (!vector) return { match: true, score: null, short: true };
  const score = distance(profile, vector);
  const limit = LIMITS[strictness] ?? profile.limit;
  return { match: score <= limit, score };
}
// A copy of one block as 16-bit numbers, from a Buffer, view or ArrayBuffer.
function pcm(bytes) {
  const u8 =
    bytes instanceof ArrayBuffer
      ? new Uint8Array(bytes)
      : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return new Int16Array(u8.slice().buffer, 0, u8.byteLength >> 1);
}
// Collects the person reading a few sentences aloud, from the 20 ms blocks of
// 16-bit PCM the bar sends while nothing else is listening. A sentence ends
// after 0.7 s of quiet, and counts if it held at least 1.2 s of voice.
class VoiceTeacher {
  constructor({ rate = 16000, sentences = 5, strictness = "relaxed" } = {}) {
    Object.assign(this, { rate, sentences, strictness });
    this.clips = [];
    this.parts = [];
    this.voice = 0;
    this.quiet = 0;
  }
  get done() {
    return this.clips.length >= this.sentences;
  }
  // Returns progress when a sentence was heard, else nothing.
  push(bytes) {
    if (this.done) return;
    const block = pcm(bytes);
    let energy = 0;
    for (const v of block) energy += v * v;
    energy /= block.length || 1;
    const loud = energy > 600 ** 2;
    if (loud) {
      this.voice++;
      this.quiet = 0;
    } else if (this.parts.length) this.quiet++;
    if (loud || this.parts.length) this.parts.push(block);
    if (this.quiet < 35) return;
    const parts = this.parts;
    const enough = this.voice >= 60;
    this.parts = [];
    this.voice = this.quiet = 0;
    if (!enough) return;
    const samples = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      samples.set(p, at);
      at += p.length;
    }
    this.clips.push({ samples, rate: this.rate });
    return { heard: this.clips.length, of: this.sentences };
  }
  result() {
    return teach(this.clips, { strictness: this.strictness });
  }
}
// A WAV data URL from speech.js holds 16-bit mono PCM after a 44-byte header.
function fromWave(url) {
  const bytes = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
  const rate = bytes.readUInt32LE(24);
  const samples = new Int16Array(
    bytes.buffer.slice(bytes.byteOffset + 44, bytes.byteOffset + bytes.length),
  );
  return { samples, rate };
}
function valid(profile) {
  return (
    !!profile &&
    profile.version === 1 &&
    Array.isArray(profile.center) &&
    Array.isArray(profile.spread) &&
    profile.center.length === CEPS + 1 &&
    profile.spread.length === CEPS + 1 &&
    [...profile.center, ...profile.spread].every(Number.isFinite) &&
    Number.isFinite(profile.limit)
  );
}
module.exports = {
  frames,
  embed,
  teach,
  matches,
  distance,
  fromWave,
  valid,
  VoiceTeacher,
  LIMITS,
};
