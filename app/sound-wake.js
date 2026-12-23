// Wake and close Opensky with a sound: a finger snap, a whistle, or a sound
// someone teaches it. Everything here runs on this computer, on the same
// 20 ms blocks of 16-bit audio the microphone already gives. No audio is
// kept. A taught sound is stored only as a few numbers about it.
//
// A snap is short, sudden and mostly high-pitched, with quiet around it, so
// typing (a run of clicks), a door (low and long) and speech or music (loud
// for a while) don't count. A whistle is one clear tone held for 0.4 s that
// wavers a little, the way a person's does, so a beep from an appliance,
// which never wavers, and a voice, which carries overtones, don't count.

const bandEdges = [0, 500, 1000, 2000, 4000, 8000, Infinity];
const blockMs = 20;
const blocks = (ms) => Math.round(ms / blockMs);
// A snap must come after this much quiet and be followed by as much again.
const quietBefore = blocks(400);
const quietAfter = blocks(300);
// A tone must be held this long to count, and between sounds it waits.
const toneBlocks = blocks(400);
const rest = blocks(1000);
const sounds = ["snap", "whistle", "mine"];

const plans = new Map();
function plan(n) {
  if (plans.has(n)) return plans.get(n);
  const window = new Float64Array(n);
  for (let i = 0; i < n; i++)
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = -Math.sin((2 * Math.PI * i) / n);
  }
  const result = { window, cos, sin };
  plans.set(n, result);
  return result;
}
// The power at each frequency of one block.
function spectrum(x) {
  let n = 1;
  while (n < x.length) n *= 2;
  const { window, cos, sin } = plan(n);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < x.length; i++) re[i] = x[i] * window[i];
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
  const power = new Float64Array(n / 2);
  for (let k = 1; k < n / 2; k++) power[k] = re[k] * re[k] + im[k] * im[k];
  return power;
}
function samples(bytes) {
  if (bytes instanceof Int16Array) return bytes;
  const u8 =
    bytes instanceof ArrayBuffer
      ? new Uint8Array(bytes)
      : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (u8.byteOffset % 2 === 0)
    return new Int16Array(u8.buffer, u8.byteOffset, u8.byteLength >> 1);
  return new Int16Array(u8.slice().buffer, 0, u8.byteLength >> 1);
}
// What one block sounds like.
function describe(block, rate) {
  const x = new Float64Array(block.length);
  let energy = 0;
  for (let i = 0; i < block.length; i++) {
    x[i] = block[i] / 32768;
    energy += x[i] * x[i];
  }
  energy /= block.length || 1;
  const power = spectrum(x);
  const hz = rate / (power.length * 2);
  let total = 0;
  let weighted = 0;
  let low = 0;
  const bands = new Array(bandEdges.length - 1).fill(0);
  let peak = 0;
  for (let k = 1; k < power.length; k++) {
    const f = k * hz;
    const p = power[k];
    total += p;
    weighted += f * p;
    if (f < 400) low += p;
    let b = 0;
    while (f >= bandEdges[b + 1]) b++;
    bands[b] += p;
    if (f >= 400 && f <= 5000 && p > (power[peak] ?? 0)) peak = k;
  }
  const near = (k) => {
    let sum = 0;
    for (let i = Math.max(1, k - 2); i <= k + 2 && i < power.length; i++)
      sum += power[i];
    return sum;
  };
  const around = peak ? near(peak) : 0;
  // Where between bins the strongest tone sits.
  let frequency = peak * hz;
  if (peak > 1 && peak < power.length - 1) {
    const [a, b, c] = [power[peak - 1], power[peak], power[peak + 1]].map((p) =>
      Math.log(p + 1e-20),
    );
    const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
    if (Math.abs(shift) <= 1) frequency = (peak + shift) * hz;
  }
  return {
    energy,
    centroid: total ? weighted / total : 0,
    bands: bands.map((b) => (total ? b / total : 0)),
    low: total ? low / total : 0,
    frequency,
    purity: total ? around / total : 0,
    overtone:
      around && 2 * peak + 2 < power.length ? near(2 * peak) / around : 0,
  };
}
const tonal = (d) =>
  d.purity >= 0.5 &&
  d.low <= 0.2 &&
  d.overtone <= 0.12 &&
  d.frequency >= 500 &&
  d.frequency <= 4000;
const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

// Finds short bursts and held tones in a stream of blocks.
class Sounds {
  constructor(rate) {
    this.rate = rate;
    this.floor = 0;
    this.previous = 0;
    this.time = 0;
    this.lastLoud = -Infinity;
    this.burst = null;
    this.waiting = null;
    this.tone = null;
  }
  // Returns the sounds that just finished: a burst once the quiet after it
  // has passed, a tone when it reaches `toneBlocks` (held: true) and again
  // when it ends.
  push(bytes) {
    const d = describe(samples(bytes), this.rate);
    const t = this.time++;
    const out = [];
    const floor = Math.max(this.floor, 1e-7);
    const loud = d.energy >= Math.max(floor * 30, 1e-5);
    if (this.burst) {
      const b = this.burst;
      const held =
        b.parts.length >= 2 && tonal(d) && b.parts.slice(-2).every(tonal);
      if (held) {
        // A sound that starts sharply and then holds one tone is a whistle.
        this.burst = null;
        const parts = [...b.parts.slice(-2), d];
        this.tone = {
          frequencies: parts.map((p) => p.frequency),
          energies: parts.map((p) => p.energy),
          gap: 0,
        };
        this.previous = d.energy;
        this.lastLoud = t;
        return out;
      }
      if (d.energy >= Math.max(b.peak / 100, floor * 10) && b.parts.length < 25)
        b.parts.push(d);
      else {
        this.burst = null;
        this.waiting = {
          ...summary(b.parts),
          quietBefore: b.quietBefore,
          t,
          start: b.start,
        };
      }
    } else if (
      !this.tone &&
      d.energy >= Math.max(floor * 100, 1e-4) &&
      d.energy >= this.previous * 8
    ) {
      // Anything sudden during the wait after a burst means it wasn't alone.
      if (this.waiting) {
        out.push({ ...this.waiting, kind: "burst", alone: false });
        this.waiting = null;
      }
      this.burst = {
        parts: [d],
        start: t,
        peak: d.energy,
        quietBefore: t - this.lastLoud > quietBefore,
      };
    } else if (this.waiting) {
      // The burst's own fading tail doesn't count against it.
      if (loud && d.energy >= this.waiting.peak / 30) {
        out.push({ ...this.waiting, kind: "burst", alone: false });
        this.waiting = null;
      } else if (t - this.waiting.t >= quietAfter) {
        out.push({
          ...this.waiting,
          kind: "burst",
          alone: this.waiting.quietBefore,
        });
        this.waiting = null;
      }
    }
    // Tones are followed apart from bursts. Speech and music, which are loud
    // but not one clear tone, only count as noise around a snap.
    const tone =
      !this.burst && tonal(d) && d.energy >= Math.max(floor * 16, 3e-6);
    if (tone) {
      const last = this.tone?.frequencies.at(-1);
      if (this.tone && last && Math.abs(d.frequency / last - 1) < 0.12) {
        this.tone.frequencies.push(d.frequency);
        this.tone.energies.push(d.energy);
        this.tone.gap = 0;
      } else {
        if (this.tone) out.push(this.endTone());
        this.tone = {
          frequencies: [d.frequency],
          energies: [d.energy],
          gap: 0,
        };
      }
      if (this.tone.frequencies.length === toneBlocks)
        out.push({ ...toneSummary(this.tone), held: true });
    } else if (this.tone && ++this.tone.gap > 1) out.push(this.endTone());
    if (loud && !this.burst) this.lastLoud = t;
    if (this.burst) this.lastLoud = t;
    // The room's level follows quiet blocks: down at once, up slowly.
    if (!loud && !this.burst && !this.tone) {
      if (!this.floor || d.energy < this.floor)
        this.floor = this.floor ? this.floor * 0.7 + d.energy * 0.3 : d.energy;
      else this.floor += (d.energy - this.floor) * 0.002;
    }
    this.previous = d.energy;
    return out;
  }
  endTone() {
    const tone = { ...toneSummary(this.tone), ended: true };
    this.tone = null;
    return tone;
  }
}
function summary(parts) {
  const total = parts.reduce((n, p) => n + p.energy, 0) || 1;
  const mean = (key) =>
    parts.reduce((n, p) => n + p[key] * p.energy, 0) / total;
  return {
    blocks: parts.length,
    peak: Math.max(...parts.map((p) => p.energy)),
    centroid: mean("centroid"),
    low: mean("low"),
    bands: parts[0].bands.map(
      (_, i) => parts.reduce((n, p) => n + p.bands[i] * p.energy, 0) / total,
    ),
  };
}
function toneSummary({ frequencies, energies }) {
  const frequency = median(frequencies);
  const steady = frequencies.slice(2);
  const mean = steady.reduce((a, b) => a + b, 0) / (steady.length || 1);
  const spread = Math.sqrt(
    steady.reduce((n, f) => n + (f - mean) ** 2, 0) / (steady.length || 1),
  );
  return {
    kind: "tone",
    blocks: frequencies.length,
    frequency,
    // How much the pitch wavers, as a share of the pitch.
    waver: mean ? spread / mean : 0,
    peak: Math.max(...energies),
  };
}

const snap = (e) =>
  e.kind === "burst" &&
  e.alone &&
  e.blocks <= 5 &&
  e.centroid >= 1800 &&
  e.bands[3] + e.bands[4] + e.bands[5] >= 0.5 &&
  e.low <= 0.2 &&
  e.peak >= 4e-4;
const whistle = (e) =>
  e.kind === "tone" &&
  e.held &&
  e.frequency >= 500 &&
  e.frequency <= 4000 &&
  e.waver >= 0.003;
function matches(e, template) {
  if (!template || e.kind !== template.kind) return false;
  if (e.kind === "tone")
    return (
      e.held &&
      Math.abs(e.frequency / template.frequency - 1) <=
        Math.max(0.18, template.frequencySpread * 2)
    );
  if (!e.alone || e.peak < 1e-4) return false;
  const distance = e.bands.reduce(
    (n, b, i) => n + Math.abs(b - template.bands[i]),
    0,
  );
  return (
    Math.abs(e.blocks - template.blocks) <= Math.max(2, template.blocks / 2) &&
    Math.abs(e.centroid / template.centroid - 1) <=
      Math.max(0.3, template.centroidSpread * 2) &&
    distance <= Math.max(0.4, template.bandSpread * 2)
  );
}

// A key or mouse button pressed when the sound started made that sound. The
// computer's own record of input says how long ago that was; audio reaches
// here a little later than it happened, so allow for that.
const pressBefore = 350;
const pressAfter = 120;
function fromInput(heardAgo, pressedAgo) {
  if (typeof pressedAgo !== "number" || !(pressedAgo >= 0)) return false;
  return (
    pressedAgo >= heardAgo - pressAfter && pressedAgo <= heardAgo + pressBefore
  );
}

// Says when the chosen sound is heard.
class SoundWake {
  constructor({ rate, sound, template, wait = 0, pressedAgo }) {
    // How many milliseconds ago a key or mouse button was last pressed, or
    // null where the computer doesn't say.
    this.pressedAgo = pressedAgo;
    if (!sounds.includes(sound)) throw Error("Unknown sound.");
    if (sound === "mine" && !template) throw Error("No sound was taught.");
    this.sounds = new Sounds(rate);
    this.heard =
      sound === "snap"
        ? snap
        : sound === "whistle"
          ? whistle
          : (e) => matches(e, template);
    this.resting = blocks(wait);
  }
  push(bytes) {
    const found = this.sounds.push(bytes);
    if (this.resting > 0) {
      this.resting--;
      return false;
    }
    const heard = found.find(this.heard);
    if (!heard) return false;
    if (heard.kind === "burst" && this.pressedAgo) {
      const heardAgo = (this.sounds.time - heard.start) * blockMs;
      if (fromInput(heardAgo, this.pressedAgo())) return false;
    }
    this.resting = rest;
    return true;
  }
}

// Learns someone's own sound from three tries. Returns what was heard so far.
class SoundTeacher {
  constructor({ rate, tries = 3 }) {
    this.sounds = new Sounds(rate);
    this.tries = tries;
    this.examples = [];
  }
  push(bytes) {
    if (this.examples.length >= this.tries) return null;
    for (const e of this.sounds.push(bytes)) {
      const usable =
        (e.kind === "burst" && e.blocks <= 12 && e.peak >= 1e-4) ||
        (e.kind === "tone" && e.ended && e.blocks >= blocks(300));
      if (!usable) continue;
      this.examples.push(e);
      return { heard: this.examples.length, of: this.tries };
    }
    return null;
  }
  get done() {
    return this.examples.length >= this.tries;
  }
  // A few numbers about the sound, or an error if the tries don't agree.
  result() {
    const list = this.examples;
    if (list.length < this.tries) throw Error("Not enough tries.");
    const kind = list[0].kind;
    if (list.some((e) => e.kind !== kind))
      throw Error("The tries didn’t sound alike. Try again.");
    const mean = (f) => list.reduce((n, e) => n + f(e), 0) / list.length;
    const spread = (f) => {
      const m = mean(f);
      return Math.sqrt(mean((e) => (f(e) - m) ** 2)) / (Math.abs(m) || 1);
    };
    if (kind === "tone") {
      const template = {
        kind,
        frequency: mean((e) => e.frequency),
        frequencySpread: spread((e) => e.frequency),
      };
      if (template.frequencySpread > 0.2)
        throw Error("The tries didn’t sound alike. Try again.");
      return template;
    }
    const bands = list[0].bands.map((_, i) => mean((e) => e.bands[i]));
    const template = {
      kind,
      blocks: Math.round(mean((e) => e.blocks)),
      centroid: mean((e) => e.centroid),
      centroidSpread: spread((e) => e.centroid),
      bands,
      bandSpread: mean((e) =>
        e.bands.reduce((n, b, i) => n + Math.abs(b - bands[i]), 0),
      ),
    };
    if (template.centroidSpread > 0.35 || template.bandSpread > 0.4)
      throw Error("The tries didn’t sound alike. Try again.");
    return template;
  }
}
// What a saved template may hold. Anything else is dropped.
function cleanTemplate(value) {
  if (!value || typeof value !== "object") return null;
  const number = (v, max) =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max;
  if (value.kind === "tone")
    return number(value.frequency, 8000) && number(value.frequencySpread, 1)
      ? {
          kind: "tone",
          frequency: value.frequency,
          frequencySpread: value.frequencySpread,
        }
      : null;
  if (
    value.kind === "burst" &&
    number(value.blocks, 25) &&
    number(value.centroid, 24000) &&
    number(value.centroidSpread, 1) &&
    number(value.bandSpread, 2) &&
    Array.isArray(value.bands) &&
    value.bands.length === bandEdges.length - 1 &&
    value.bands.every((b) => number(b, 1))
  )
    return {
      kind: "burst",
      blocks: value.blocks,
      centroid: value.centroid,
      centroidSpread: value.centroidSpread,
      bands: [...value.bands],
      bandSpread: value.bandSpread,
    };
  return null;
}
// Words that set the sound by voice or by typing in the bar.
function soundCommand(text) {
  const words = String(text || "")
    .toLowerCase()
    .replace(/[.!?。！]+$/u, "")
    .trim();
  if (
    /^(?:stop|don['’]?t|do not) (?:waking|wake) (?:up )?(?:to|when i|with|on) (?:a |my )?(?:sounds?|snaps?|snapping|whistles?|whistling)$/.test(
      words,
    ) ||
    /^turn off (?:snap|whistle|sound) to wake$/.test(words)
  )
    return "off";
  const on =
    /^(?:wake(?: up)?|open|answer(?: me)?|come) (?:up )?(?:when|if) i (snap|whistle)(?: my fingers)?$/.exec(
      words,
    ) ||
    /^(?:wake(?: up)?|open) (?:on|to|with) (?:a |my )?(snap|whistle)s?$/.exec(
      words,
    );
  return on ? on[1] : null;
}
module.exports = {
  fromInput,
  SoundWake,
  SoundTeacher,
  Sounds,
  cleanTemplate,
  soundCommand,
  sounds,
};
